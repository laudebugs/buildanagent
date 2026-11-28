/**
 * `@buildanagent/harness/sandbox/cloudflare`: the microVM-tier backend on a Cloudflare Durable Object's container, run
 * from inside the Durable Object. The container starts with internet off, so only traffic that an outbound intercept
 * hands to the Worker's egress handler leaves it, and the backend registers an intercept for exactly the policy's
 * hosts. HTTPS to an allowed host is intercepted, so the Worker terminates its TLS with a per-container CA that the
 * container is made to trust at every start; the handler checks each request's protocol and host before it forwards,
 * and never follows a redirect. By default no credential is added anywhere. As a narrow opt-in, a header route's
 * credential is added by the handler from a Worker secret, outside the container. The module takes the container, its
 * files and the handler bindings by their shape, so it imports neither Node nor Cloudflare's own types.
 *
 * @module @buildanagent/harness/sandbox/cloudflare
 */
import type { EgressPolicy } from "../../credentials/egress-policy.js";
import { HarnessError } from "../../errors.js";
import { SandboxUnavailableError } from "../errors.js";
import { checkLayout, egressFor, finishSandbox } from "../remote-policy.js";
import type { Sandbox, SandboxClient, SandboxPolicy, WorkspaceManifest } from "../types.js";
import type {
  CloudflareContainerLike,
  CloudflareFetcherLike,
  CloudflareFilesLike,
  CloudflareInstanceType,
  CloudflareStorageLike,
} from "./container.js";
import { CLOUDFLARE_TRUST_COMMAND, CloudflareSandbox } from "./handle.js";
import type { CloudflareEgressProps } from "./handler.js";
import { type CloudflareEgressPlan, type CloudflareIntercept, compileCloudflareEgress } from "./intercepts.js";

export type {
  CloudflareContainerLike,
  CloudflareExecOptions,
  CloudflareExecOutput,
  CloudflareFetcherLike,
  CloudflareFilesLike,
  CloudflareInstanceType,
  CloudflareProcessLike,
  CloudflareStartOptions,
  CloudflareStorageLike,
} from "./container.js";
export { CLOUDFLARE_CA_ENV, CLOUDFLARE_CA_PATH, CLOUDFLARE_TRUST_COMMAND } from "./handle.js";
export {
  CLOUDFLARE_EGRESS_REFUSED_HEADER,
  type CloudflareEgressDeps,
  type CloudflareEgressProps,
  type CloudflareEgressRoute,
  cloudflareEgressFetch,
} from "./handler.js";
export {
  CLOUDFLARE_HOSTNAME_TARGETS,
  type CloudflareEgressPlan,
  type CloudflareIntercept,
  compileCloudflareEgress,
} from "./intercepts.js";

/** The options of `cloudflareSandbox()`. */
export interface CloudflareSandboxOptions {
  /** The Durable Object's container, `ctx.container`. The backend runs one sandbox in it at a time. */
  readonly container: CloudflareContainerLike;
  /**
   * The Durable Object's own storage, `ctx.storage`. The backend records there which egress policy's intercepts the
   * container holds, because intercepts outlive a restart of the Durable Object while its memory doesn't.
   */
  readonly storage: CloudflareStorageLike;
  /** The container's file calls, `new Files(ctx.container)` from `@cloudflare/sandbox`. Its image needs the `sandbox-shim`. */
  readonly files: CloudflareFilesLike;
  /**
   * Makes the binding an intercept sends traffic to, from the props that say what it may forward, such as
   * `(props) => ctx.exports.HarnessEgress({ props })` for a `WorkerEntrypoint` whose `fetch()` calls
   * `cloudflareEgressFetch(request, this.ctx.props, …)`.
   */
  readonly egressHandler: (props: CloudflareEgressProps) => CloudflareFetcherLike;
  /**
   * The hosts and credential routes the sandbox may use. Its hosts, those in `allow` and those of its routes, must be
   * exactly the `network.allow` of each policy `provision()` is given. Without it, or with no route, `network.allow` is
   * the whole allowlist and no credential is added; keep that default. A route is an opt-in for a scoped,
   * revocable or short-lived, low-value token only: the handler adds it from the Worker secret the route names, and
   * the Worker sees those requests in plain text. A git route is refused, because the handler can't filter git's refs.
   */
  readonly egress?: EgressPolicy;
  /** The image to start, such as `ctx.container.images.sandbox`. Leaving it out uses the container's default. */
  readonly image?: string;
  /** The instance type, such as `lite`. Leaving it out uses the container's configured one. */
  readonly instance?: CloudflareInstanceType;
}

// The storage key under which the backend records a digest of the policy whose intercepts the container holds. Cloudflare offers
// no call that removes an intercept, and intercepts outlive a restart of the Durable Object, so the record lives in
// the Durable Object's storage, not in memory: a container that may hold one policy's intercepts is never handed
// another policy, however often the Durable Object restarts.
const CLAIM_KEY = "buildanagent:cloudflare-sandbox:egress";
// The containers a provision is under way on, so two provisions in one Durable Object can't both pass the claim.
const PROVISIONING = new WeakSet<CloudflareContainerLike>();

const unavailable = (reason: string, cause?: unknown) =>
  new SandboxUnavailableError("cloudflare", reason, cause === undefined ? undefined : { cause });

/** Throws `invalid_sandbox_options` unless the options can be used. */
function checkOptions(options: CloudflareSandboxOptions): void {
  const bad = (what: string) => new HarnessError("invalid_sandbox_options", `${what} is not usable`);
  if (typeof options?.container !== "object" || options.container === null) throw bad("container");
  if (typeof options.files !== "object" || options.files === null) throw bad("files");
  if (typeof options.storage?.get !== "function" || typeof options.storage.put !== "function") throw bad("storage");
  if (typeof options.egressHandler !== "function") throw bad("egressHandler");
  for (const [name, value] of [
    ["image", options.image],
    ["instance", options.instance],
  ] as const) {
    if (value !== undefined && (typeof value !== "string" || value === "")) throw bad(name);
  }
}

/**
 * Registers each intercept in order, before the container starts, and resolves with those that registered. When one
 * fails, it destroys the container, so no intercept registered before the failure is left to a later caller; the
 * stored claim stays, so the container is still never given another policy.
 */
async function register(options: CloudflareSandboxOptions, plan: CloudflareEgressPlan): Promise<CloudflareIntercept[]> {
  const { container, egressHandler } = options;
  const bindings = new Map<CloudflareEgressProps, CloudflareFetcherLike>();
  const registered: CloudflareIntercept[] = [];
  for (const intercept of plan.intercepts) {
    try {
      let binding = bindings.get(intercept.props);
      if (binding === undefined) {
        binding = egressHandler(intercept.props);
        bindings.set(intercept.props, binding);
      }
      if (intercept.call === "https") await container.interceptOutboundHttps(intercept.target, binding);
      else if (intercept.call === "http") await container.interceptOutboundHttp(intercept.target, binding);
      else await container.interceptAllOutboundHttp(binding);
    } catch (error) {
      await destroyQuietly(container);
      throw unavailable(`the outbound intercept ${registered.length + 1} could not be registered`, error);
    }
    registered.push(intercept);
  }
  return registered;
}

/** Destroys the container, ignoring a failure, for a provisioning step that failed after it started. */
async function destroyQuietly(container: CloudflareContainerLike): Promise<void> {
  await container.destroy().catch(() => undefined);
}

/** Runs the trust step, and destroys the container and throws when it fails, so no sandbox runs without its CA. */
async function trust(container: CloudflareContainerLike): Promise<void> {
  let exitCode: number;
  try {
    const started = await container.exec([...CLOUDFLARE_TRUST_COMMAND], { env: {}, cwd: "/" });
    exitCode = (await started.output()).exitCode;
  } catch (error) {
    await destroyQuietly(container);
    throw unavailable("the container's CA trust step could not run, so the container was destroyed", error);
  }
  if (exitCode !== 0) {
    await destroyQuietly(container);
    throw unavailable(`the container's CA trust step exited with ${exitCode}, so the container was destroyed`);
  }
}

/** Starts the container with internet off, registers its end with the sandbox, and runs the trust step if needed. */
async function startContainer(options: CloudflareSandboxOptions, plan: CloudflareEgressPlan): Promise<boolean> {
  const { container } = options;
  try {
    container.start({
      enableInternet: false,
      ...(options.image === undefined ? {} : { image: options.image }),
      ...(options.instance === undefined ? {} : { instance: options.instance }),
    });
  } catch (error) {
    throw unavailable("the container could not be started", error);
  }
  // Only an HTTPS intercept makes the container's CA, so a policy with none has nothing to trust.
  const trusted = plan.intercepts.some((intercept) => intercept.call === "https");
  if (trusted) await trust(container);
  return trusted;
}

/**
 * What a plan lets the container reach, and which credential goes where, in a canonical form: the HTTPS and HTTP
 * hosts its handlers forward, each route's host, name, header, methods, credential name and whether it tunnels, and
 * whether it used `*` targets. Everything is sorted and de-duplicated, so the order of `allow` can't change it, and
 * nothing of the plan's internal shape is kept, so a later change to that shape keeps the same claim.
 */
function reachOf(plan: CloudflareEgressPlan): string {
  const https = new Set<string>();
  const http = new Set<string>();
  const routes = new Map<string, readonly unknown[]>();
  for (const { call, target, props } of plan.intercepts) {
    const { route } = props;
    if (route !== undefined) {
      const methods = [...new Set(route.methods)].sort();
      routes.set(route.host, [route.host, route.route, route.header, methods, route.credential, route.tunnel]);
      continue;
    }
    const listed = call === "https" ? props.https : props.http;
    for (const host of target === "*" ? listed : [target]) (call === "https" ? https : http).add(host);
  }
  const sorted = (hosts: Set<string>) => [...hosts].sort();
  const byHost = [...routes.keys()].sort().map((host) => routes.get(host));
  return JSON.stringify({ https: sorted(https), http: sorted(http), routes: byHost, wildcard: plan.wildcard });
}

/**
 * The claim a plan stores: a versioned tag and the SHA-256 of `reachOf(plan)`, 93 characters whatever the policy's
 * size. A plan with no intercept registers nothing, so it has no claim. A policy that differs only in `deny` makes the
 * same intercepts and so the same claim. `deny` creates no intercepts, so it has no effect on what the container
 * reaches, and the read-back echoes it from the request.
 */
async function claimOf(plan: CloudflareEgressPlan): Promise<string | undefined> {
  if (plan.intercepts.length === 0) return undefined;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(reachOf(plan)));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `buildanagent-claim-v1:sha256:${hex}`;
}

/**
 * Checks the policy, compiles it and claims the container for it, before anything is registered or started. The claim
 * is stored before the first intercept registers, and a different stored claim refuses the policy. A policy with no
 * intercept stores nothing, but any stored claim still refuses it, because that claim's intercepts may still be held.
 */
async function claim(
  options: CloudflareSandboxOptions,
  root: string,
  policy: SandboxPolicy,
): Promise<CloudflareEgressPlan> {
  checkLayout(root, policy);
  const plan = compileCloudflareEgress(egressFor(policy, options.egress));
  const { container, storage } = options;
  if (container.running) {
    throw unavailable("the Durable Object's container is already running; dispose of its sandbox first");
  }
  const key = await claimOf(plan);
  let held: unknown;
  try {
    held = await storage.get(CLAIM_KEY);
  } catch (error) {
    throw unavailable("the Durable Object's storage could not be read", error);
  }
  if (held !== undefined && held !== key) {
    throw unavailable(
      "this container may hold the intercepts of another egress policy, which Cloudflare can't remove; " +
        "provision it from a new Durable Object",
    );
  }
  if (held === undefined && key !== undefined) {
    try {
      await storage.put(CLAIM_KEY, key);
    } catch (error) {
      throw unavailable("the Durable Object's storage could not be written", error);
    }
  }
  return plan;
}

/** Provisions one sandbox: registers, starts, trusts, prepares the roots, confirms the policy and writes the files. */
async function provision(
  options: CloudflareSandboxOptions,
  client: SandboxClient,
  manifest: WorkspaceManifest,
  policy: SandboxPolicy,
): Promise<Sandbox> {
  const { container } = options;
  if (PROVISIONING.has(container)) {
    throw unavailable("the Durable Object's container is already in use; dispose of its sandbox first");
  }
  PROVISIONING.add(container);
  let started: { registered: CloudflareIntercept[]; trusted: boolean };
  try {
    const plan = await claim(options, manifest.root, policy);
    const registered = await register(options, plan);
    started = { registered, trusted: await startContainer(options, plan) };
  } finally {
    PROVISIONING.delete(container);
  }
  const { registered, trusted } = started;
  const { files } = options;
  const sandbox = new CloudflareSandbox({
    container,
    files,
    root: manifest.root,
    requested: policy,
    registered,
    trusted,
  });
  container.monitor().then(
    () => sandbox.markLost(),
    () => sandbox.markLost(),
  );
  return finishSandbox(sandbox, client, policy, manifest);
}

/**
 * Builds the Cloudflare Sandbox backend: tier `microvm`, claiming `mistakes`, `exfiltration` and `hostile_process`.
 *
 * `provision()` compiles the policy's network with `compileCloudflareEgress()`, registers each intercept before the
 * container starts (credential routes first) and starts the container with internet off. When it registered an HTTPS
 * intercept, it then runs `CLOUDFLARE_TRUST_COMMAND`, and if that fails it destroys the container and throws
 * `SandboxUnavailableError`; every command afterwards gets `CLOUDFLARE_CA_ENV`. It makes the write roots, reads the
 * policy back from the registered intercepts and throws `SandboxPolicyMismatchError` on any difference, and writes the
 * manifest's files. A failure after the container started destroys it. The roots are checked on the file calls and on a
 * command's working directory, against each path resolved inside the container; a command itself can touch the whole
 * container, which holds nothing of the host's.
 *
 * One Durable Object runs one container, so a provision while it runs, or while another provision is under way, is
 * refused. The backend records in `storage` which policy's intercepts the container may hold, before it registers
 * any, and a container is never given another policy's, because no call removes an intercept and a restart of the
 * Durable Object keeps them. A registration that fails destroys the container. It offers no resume, snapshot
 * or pause.
 */
export function cloudflareSandbox(options: CloudflareSandboxOptions): SandboxClient {
  checkOptions(options);
  const client: SandboxClient = {
    tier: "microvm",
    stops: ["mistakes", "exfiltration", "hostile_process"],
    capabilities: [],
    provision: (manifest, policy) => provision(options, client, manifest, policy),
  };
  return client;
}
