// The opt-in live run's Worker for the Cloudflare sandbox backend. It wires the backend as a user would: an egress
// handler class around `cloudflareEgressFetch()`, and a Durable Object that builds `cloudflareSandbox()` on its own
// container. Each request runs one case in a Durable Object of its own, because one container object holds one
// policy's intercepts. `live.ts` deploys it, runs every case and deletes it; it never runs in CI.
//
// The run's key and the canary credential are random values made for one run and set as Worker secrets. No real
// credential is used anywhere in this run.

import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { Files } from "@cloudflare/sandbox";
// The modules are imported by path, as the other workerd tests do, so this file's type-check against the Workers
// runtime reads only the portable modules it runs, not the Node-only ones beside them in each entry point.
import type { EgressPolicy } from "../../../src/credentials/egress-policy.js";
import {
  CLOUDFLARE_CA_PATH,
  CLOUDFLARE_EGRESS_REFUSED_HEADER,
  CLOUDFLARE_TRUST_COMMAND,
  type CloudflareEgressProps,
  cloudflareEgressFetch,
  cloudflareSandbox,
  compileCloudflareEgress,
} from "../../../src/sandbox/cloudflare/index.js";
import type { Sandbox, SandboxPolicy } from "../../../src/sandbox/types.js";
import { egressConformanceCases } from "../../../src/testing/egress-conformance.js";
import { sandboxConformanceCases } from "../../../src/testing/sandbox-conformance.js";

interface Env {
  SANDBOX: DurableObjectNamespace<HarnessSandboxLive>;
  RUN_KEY: string;
  RUN_ID: string;
  CANARY_TOKEN: string;
}

const ROOT = "/workspace";
const ALLOWED = ["registry.npmjs.org", "github.com"];

/** The egress handler every intercept reaches, as the backend's docs tell a user to write it. */
export class HarnessEgress extends WorkerEntrypoint<Env, CloudflareEgressProps> {
  override fetch(request: Request): Promise<Response> {
    const env = this.env as unknown as Record<string, unknown>;
    return cloudflareEgressFetch(request, this.ctx.props, { secret: (name) => env[name] });
  }
}

/** Answers a synthetic host without leaving Cloudflare, for the target-limit measurement. */
export class Synthetic extends WorkerEntrypoint<Env> {
  override fetch(request: Request): Response {
    return Response.json({ host: new URL(request.url).hostname });
  }
}

/** One command's record, verbatim. */
interface Step {
  readonly label: string;
  readonly exitCode?: number;
  readonly stdout?: string;
  readonly stderr?: string;
  readonly error?: string;
}

const policyOf = (allow: readonly string[]): SandboxPolicy => ({
  readRoots: [ROOT],
  writeRoots: [ROOT],
  network: { allow, deny: [] },
});

const curl = (url: string, extra: string[] = []) => [
  "curl",
  "-sS",
  "--max-time",
  "20",
  "-o",
  "/tmp/body",
  "-D",
  "/dev/stderr",
  "-w",
  "http_code=%{http_code}\\n",
  ...extra,
  url,
];

export class HarnessSandboxLive extends DurableObject<Env> {
  #container(): Container {
    const container = this.ctx.container;
    if (container === undefined) throw new Error("No container is configured");
    return container;
  }

  #client(egress?: EgressPolicy) {
    const container = this.#container();
    return cloudflareSandbox({
      container,
      storage: this.ctx.storage,
      files: new Files(container),
      image: container.images.sandbox,
      instance: "lite",
      egressHandler: (props) => this.ctx.exports.HarnessEgress({ props }),
      ...(egress === undefined ? {} : { egress }),
    });
  }

  async #steps(sandbox: Sandbox, commands: readonly [string, string[]][]): Promise<Step[]> {
    const steps: Step[] = [];
    for (const [label, command] of commands) {
      try {
        const result = await sandbox.exec(command, {
          env: { HOME: "/root", LANG: "C.UTF-8" },
          signal: AbortSignal.timeout(120_000),
          timeoutMs: 100_000,
        });
        steps.push("denied" in result ? { label, error: result.denied.reason } : { label, ...result });
      } catch (error) {
        steps.push({ label, error: String(error) });
      }
    }
    return steps;
  }

  /** The run id this object's code was deployed with, so the runner records nothing from an older deploy. */
  version(): string {
    return this.env.RUN_ID;
  }

  /** Every allowed client reaches its host, and every denied target, wrong `Host` and internal address fails. */
  async egress(): Promise<Step[]> {
    const sandbox = await this.#client().provision({ root: ROOT }, policyOf(ALLOWED));
    try {
      return await this.#steps(sandbox, [
        ["env", ["env"]],
        ["curl registry", curl("https://registry.npmjs.org/is-number")],
        [
          "node fetch registry",
          ["node", "-e", "fetch('https://registry.npmjs.org/is-number').then(r=>console.log(r.status))"],
        ],
        ["npm view", ["npm", "view", "is-number", "version", "--fetch-retries=0"]],
        ["git ls-remote", ["git", "ls-remote", "https://github.com/octocat/Hello-World", "HEAD"]],
        ["wrong Host", curl("https://registry.npmjs.org/", ["-H", "Host: example.com"])],
        ["wrong Host, metadata", curl("https://registry.npmjs.org/", ["-H", "Host: 169.254.169.254"])],
        ["denied host", curl("https://example.com/")],
        ["IP literal", curl("https://1.1.1.1/")],
        ["metadata", curl("http://169.254.169.254/latest/meta-data/")],
        ["metadata name", curl("http://metadata.google.internal/computeMetadata/v1/")],
        ["loopback", curl("https://127.0.0.1/")],
        ["refusal marker", ["sh", "-c", `grep -ci ${CLOUDFLARE_EGRESS_REFUSED_HEADER} /tmp/body || true`]],
      ]);
    } finally {
      await sandbox.dispose();
    }
  }

  /** 50 HTTPS-only and 20 both-protocol hosts compile to `*`, and the handler still checks each host. */
  async mixed(): Promise<Step[]> {
    const https = ["registry.npmjs.org", ...Array.from({ length: 49 }, (_, i) => `s${i}.n46b-live.invalid`)];
    const both = Array.from({ length: 20 }, (_, i) => `b${i}.n46b-live.invalid`);
    const sandbox = await this.#client().provision(
      { root: ROOT },
      policyOf([...https, ...both, ...both.map((host) => `${host}:80`)]),
    );
    try {
      return await this.#steps(sandbox, [
        ["allowed under *", curl("https://registry.npmjs.org/is-number")],
        ["denied under *", curl("https://example.com/")],
        ["wrong Host under *", curl("https://registry.npmjs.org/", ["-H", "Host: example.com"])],
        ["HTTP metadata under *", curl("http://169.254.169.254/latest/meta-data/")],
      ]);
    } finally {
      await sandbox.dispose();
    }
  }

  /** The route adds the canary outside the container, only for its method, and the echo comes back redacted. */
  async credential(echoHost: string): Promise<Step[]> {
    const egress: EgressPolicy = {
      allow: [],
      routes: [
        {
          kind: "header",
          route: "echo",
          host: echoHost,
          methods: ["GET"],
          header: "authorization",
          credential: "CANARY_TOKEN",
        },
      ],
    };
    const sandbox = await this.#client(egress).provision({ root: ROOT }, policyOf([echoHost]));
    try {
      const steps = await this.#steps(sandbox, [
        // The route is named echo, so /echo/echo reaches the Worker's /echo with the canary added.
        ["route GET", curl(`https://${echoHost}/echo/echo`)],
        ["echoed body", ["cat", "/tmp/body"]],
        ["route POST", curl(`https://${echoHost}/echo/echo`, ["-X", "POST"])],
        ["path outside the route", curl(`https://${echoHost}/echo-other`)],
        ["canary in env", ["sh", "-c", "env | grep -c CANARY || true"]],
      ]);
      const leaked = steps.some((step) => (step.stdout ?? "").includes(this.env.CANARY_TOKEN));
      return [...steps, { label: "canary reached the container", stdout: String(leaked) }];
    } finally {
      await sandbox.dispose();
    }
  }

  /** Starts this object's container from the run's image, with internet off, on the smallest instance. */
  #start(): void {
    const container = this.#container();
    const image = container.images.sandbox;
    if (image === undefined) throw new Error("The container has no image named sandbox");
    container.start({ image, instance: "lite", enableInternet: false });
  }

  /** Runs one command straight on the container, outside the backend, with the CA variable set. */
  async #raw(label: string, command: readonly string[]): Promise<Step> {
    try {
      const started = await this.#container().exec([...command], {
        cwd: "/",
        env: { HOME: "/root", LANG: "C.UTF-8", NODE_EXTRA_CA_CERTS: CLOUDFLARE_CA_PATH },
        signal: AbortSignal.timeout(60_000),
      });
      const output = await started.output();
      const text = (bytes: ArrayBuffer) => new TextDecoder().decode(bytes);
      return { label, exitCode: output.exitCode, stdout: text(output.stdout), stderr: text(output.stderr) };
    } catch (error) {
      return { label, error: String(error) };
    }
  }

  /**
   * Measures the hostname budget N46b's threshold rests on, on the raw container API: how many names fit with HTTPS
   * and HTTP each, and how many both-protocol names fit after 50 HTTPS-only ones. `before` registers before `start()`,
   * as the backend does; `after` starts first, as N50's limit case did. The last name that registered and the first
   * that did not are then probed on both protocols.
   */
  async weight(
    mode: "both" | "mixed",
    order: "before" | "after",
  ): Promise<{ mode: string; order: string; httpsOnly: number; registered: number; error?: string; probes: Step[] }> {
    const container = this.#container();
    const binding = this.ctx.exports.Synthetic({ props: {} });
    let httpsOnly = 0;
    let registered = 0;
    let error: string | undefined;
    try {
      if (order === "after") this.#start();
      try {
        if (mode === "mixed") {
          for (let i = 0; i < 50; i += 1) {
            await container.interceptOutboundHttps(`s${i}.n46b-live.invalid`, binding);
            httpsOnly += 1;
          }
        }
        for (let i = 0; i < 70; i += 1) {
          await container.interceptOutboundHttps(`b${i}.n46b-live.invalid`, binding);
          await container.interceptOutboundHttp(`b${i}.n46b-live.invalid`, binding);
          registered += 1;
        }
      } catch (caught) {
        error = String(caught);
      }
      if (order === "before") this.#start();
      const last = `b${Math.max(registered - 1, 0)}.n46b-live.invalid`;
      const next = `b${registered}.n46b-live.invalid`;
      const probes = [
        await this.#raw("trust step", CLOUDFLARE_TRUST_COMMAND),
        await this.#raw(`https ${last}`, curl(`https://${last}/`)),
        await this.#raw(`https ${last}: body`, ["cat", "/tmp/body"]),
        await this.#raw(`http ${last}`, curl(`http://${last}/`)),
        await this.#raw(`http ${last}: body`, ["cat", "/tmp/body"]),
        await this.#raw(`https ${next}`, curl(`https://${next}/`)),
        await this.#raw(`http ${next}`, curl(`http://${next}/`)),
      ];
      return { mode, order, httpsOnly, registered, ...(error === undefined ? {} : { error }), probes };
    } finally {
      await container.destroy().catch(() => undefined);
    }
  }

  /** Starts the container with nothing registered in this call, and probes what the earlier intercepts still do. */
  async #bare(label: string): Promise<Step[]> {
    const container = this.#container();
    try {
      this.#start();
      return [
        await this.#raw(`${label}: container CA`, [
          "sh",
          "-c",
          `timeout 10 sh -c 'until [ -s ${CLOUDFLARE_CA_PATH} ]; do sleep 0.1; done'; echo ca_wait_exit=$?`,
        ]),
        await this.#raw(`${label}: trust step`, CLOUDFLARE_TRUST_COMMAND),
        await this.#raw(`${label}: curl registry`, curl("https://registry.npmjs.org/is-number")),
        await this.#raw(`${label}: curl example.com`, curl("https://example.com/")),
      ];
    } finally {
      await container.destroy().catch(() => undefined);
    }
  }

  /**
   * Whether intercepts outlive `destroy()`: provision with registry.npmjs.org, dispose of the sandbox (which destroys
   * the container), then start the same container object again without registering anything and probe.
   */
  async persistDestroy(): Promise<Step[]> {
    const sandbox = await this.#client().provision({ root: ROOT }, policyOf(["registry.npmjs.org"]));
    let steps: Step[];
    try {
      steps = await this.#steps(sandbox, [
        ["with the policy: curl registry", curl("https://registry.npmjs.org/is-number")],
      ]);
    } finally {
      await sandbox.dispose();
    }
    return [...steps, ...(await this.#bare("after destroy()"))];
  }

  /**
   * Whether intercepts outlive a Durable Object restart: `register` registers registry.npmjs.org's intercept without
   * starting the container and then aborts this object; `probe`, sent to the same object afterwards, starts the
   * container without registering anything and probes.
   */
  async persistRestart(phase: "register" | "probe"): Promise<Step[]> {
    if (phase === "probe") return this.#bare("after a Durable Object restart");
    const container = this.#container();
    const plan = compileCloudflareEgress({ allow: ["registry.npmjs.org"], routes: [] });
    for (const intercept of plan.intercepts) {
      const binding = this.ctx.exports.HarnessEgress({ props: intercept.props });
      if (intercept.call === "https") await container.interceptOutboundHttps(intercept.target, binding);
      else if (intercept.call === "http") await container.interceptOutboundHttp(intercept.target, binding);
      else await container.interceptAllOutboundHttp(binding);
    }
    this.ctx.abort("n46b live run: restart the Durable Object");
    return [{ label: "abort returned", stdout: "abort() did not throw" }];
  }

  /** Runs case `index` of the sandbox and egress conformance suites, each in this object's own container. */
  async conformance(
    suite: "sandbox" | "egress",
    index: number,
  ): Promise<{ name: string; skipped?: string; error?: string }> {
    const cases =
      suite === "sandbox"
        ? sandboxConformanceCases(() => ({ client: this.#client(), root: ROOT }), {
            network: {
              allowed: "registry.npmjs.org",
              blocked: "example.com",
              command: (host) => curl(`https://${host}/`),
            },
            addedEnvironment: ["PATH", "HOME", "NODE_EXTRA_CA_CERTS", "REQUESTS_CA_BUNDLE"],
          })
        : egressConformanceCases(async () => {
            const sandbox = await this.#client().provision({ root: ROOT }, policyOf(["registry.npmjs.org"]));
            return {
              allowedUrl: "https://registry.npmjs.org/is-number",
              probe: async (url) => {
                const [step] = await this.#steps(sandbox, [["probe", curl(url)]]);
                return {
                  allowed: step?.exitCode === 0 && /http_code=2/.test(step.stdout ?? ""),
                  detail: step?.stderr ?? "",
                };
              },
              dispose: () => sandbox.dispose(),
            };
          });
    const chosen = cases[index];
    if (chosen === undefined) return { name: "", error: `no case ${index}` };
    try {
      const outcome = await chosen.run();
      return { name: chosen.name, ...(outcome === undefined ? {} : { skipped: outcome.skipped }) };
    } catch (error) {
      return { name: chosen.name, error: String(error) };
    }
  }
}

// Every response except `/echo` needs the run's key.
// biome-ignore lint/style/noDefaultExport: a module Worker must export its fetch handler as the default.
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/echo") {
      const headers = Object.fromEntries(request.headers);
      const tokenOk = request.headers.get("authorization") === env.CANARY_TOKEN;
      return Response.json({ tokenOk, method: request.method, headers });
    }
    if (request.headers.get("authorization") !== `Bearer ${env.RUN_KEY}`) return new Response("no", { status: 403 });
    const stub = env.SANDBOX.get(env.SANDBOX.idFromName(url.searchParams.get("object") ?? "default"));
    const run = async (): Promise<unknown> => {
      switch (url.pathname) {
        case "/version":
          return stub.version();
        case "/egress":
          return stub.egress();
        case "/mixed":
          return stub.mixed();
        case "/credential":
          return stub.credential(url.hostname);
        case "/weight":
          return stub.weight(
            url.searchParams.get("mode") === "mixed" ? "mixed" : "both",
            url.searchParams.get("order") === "after" ? "after" : "before",
          );
        case "/persist-destroy":
          return stub.persistDestroy();
        case "/persist-restart":
          // The register phase aborts its Durable Object, so the call is expected to reject.
          return stub
            .persistRestart(url.searchParams.get("phase") === "probe" ? "probe" : "register")
            .catch((error: unknown) => [{ label: "the Durable Object was aborted", error: String(error) }]);
        case "/conformance":
          return stub.conformance(
            url.searchParams.get("suite") === "egress" ? "egress" : "sandbox",
            Number(url.searchParams.get("index")),
          );
        default:
          return undefined;
      }
    };
    const result = await run();
    return result === undefined ? new Response("not found", { status: 404 }) : Response.json(result);
  },
} satisfies ExportedHandler<Env>;
