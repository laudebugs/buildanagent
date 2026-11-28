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
   * the whole allowlist and no credential is added, which is the default to keep. A route is an opt-in for a scoped,
   * revocable or short-lived, low-value token only: the handler adds it from the Worker secret the route names, and
   * the Worker sees those requests in plain text. A git route is refused, because the handler can't filter git's refs.
   */
  readonly egress?: EgressPolicy;
  /** The image to start, such as `ctx.container.images.sandbox`. Leaving it out uses the container's default. */
  readonly image?: string;
  /** The instance type, such as `lite`. Leaving it out uses the container's configured one. */
  readonly instance?: CloudflareInstanceType;
}

// The intercepts a container object has had registered, by the policy they came from. Cloudflare offers no call that
// removes an intercept, so a container that holds one policy's intercepts must never be handed another policy.
const REGISTERED = new WeakMap<CloudflareContainerLike, string>();

const unavailable = (reason: string, cause?: unknown) =>
  new SandboxUnavailableError("cloudflare", reason, cause === undefined ? undefined : { cause });

/** Throws `invalid_sandbox_options` unless the options can be used. */
function checkOptions(options: CloudflareSandboxOptions): void {
  const bad = (what: string) => new HarnessError("invalid_sandbox_options", `${what} is not usable`);
  if (typeof options?.container !== "object" || options.container === null) throw bad("container");
  if (typeof options.files !== "object" || options.files === null) throw bad("files");
  if (typeof options.egressHandler !== "function") throw bad("egressHandler");
  for (const [name, value] of [
    ["image", options.image],
    ["instance", options.instance],
  ] as const) {
    if (value !== undefined && (typeof value !== "string" || value === "")) throw bad(name);
  }
}

/** Registers each intercept in order, before the container starts, and resolves with those that registered. */
async function register(options: CloudflareSandboxOptions, plan: CloudflareEgressPlan): Promise<CloudflareIntercept[]> {
  const { container, egressHandler } = options;
  const bindings = new Map<CloudflareEgressProps, CloudflareFetcherLike>();
  const registered: CloudflareIntercept[] = [];
  for (const intercept of plan.intercepts) {
    let binding = bindings.get(intercept.props);
    if (binding === undefined) {
      binding = egressHandler(intercept.props);
      bindings.set(intercept.props, binding);
    }
    try {
      if (intercept.call === "https") await container.interceptOutboundHttps(intercept.target, binding);
      else if (intercept.call === "http") await container.interceptOutboundHttp(intercept.target, binding);
      else await container.interceptAllOutboundHttp(binding);
    } catch (error) {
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

/** Checks the policy, compiles it and claims the container for it, before anything is registered or started. */
function claim(options: CloudflareSandboxOptions, root: string, policy: SandboxPolicy): CloudflareEgressPlan {
  checkLayout(root, policy);
  const plan = compileCloudflareEgress(egressFor(policy, options.egress));
  const { container } = options;
  if (container.running) {
    throw unavailable("the Durable Object's container is already running; dispose of its sandbox first");
  }
  const key = JSON.stringify(plan.intercepts);
  const held = REGISTERED.get(container);
  if (held !== undefined && held !== key) {
    throw unavailable(
      "this container already holds the intercepts of another egress policy, which Cloudflare can't remove; " +
        "provision it from a new Durable Object",
    );
  }
  REGISTERED.set(container, key);
  return plan;
}

/** Provisions one sandbox: registers, starts, trusts, prepares the roots, confirms the policy and writes the files. */
async function provision(
  options: CloudflareSandboxOptions,
  client: SandboxClient,
  manifest: WorkspaceManifest,
  policy: SandboxPolicy,
): Promise<Sandbox> {
  const plan = claim(options, manifest.root, policy);
  const registered = await register(options, plan);
  const trusted = await startContainer(options, plan);
  const { container, files } = options;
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
 * One Durable Object runs one container, so a provision while it runs is refused, and a container object that holds
 * one policy's intercepts is never given another's, because no call removes an intercept. It offers no resume, snapshot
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
