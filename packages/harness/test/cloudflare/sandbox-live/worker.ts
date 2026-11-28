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
  CLOUDFLARE_EGRESS_REFUSED_HEADER,
  type CloudflareEgressProps,
  cloudflareEgressFetch,
  cloudflareSandbox,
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
        ["route GET", curl(`https://${echoHost}/echo`)],
        ["echoed body", ["cat", "/tmp/body"]],
        ["route POST", curl(`https://${echoHost}/echo`, ["-X", "POST"])],
        ["canary in env", ["sh", "-c", "env | grep -c CANARY || true"]],
      ]);
      const leaked = steps.some((step) => (step.stdout ?? "").includes(this.env.CANARY_TOKEN));
      return [...steps, { label: "canary reached the container", stdout: String(leaked) }];
    } finally {
      await sandbox.dispose();
    }
  }

  /**
   * Measures the hostname budget N46b's threshold rests on, on the raw container API: how many names fit with HTTPS
   * and HTTP each, and how many both-protocol names fit after 50 HTTPS-only ones.
   */
  async weight(mode: "both" | "mixed"): Promise<{ registered: number; error?: string }> {
    const container = this.#container();
    const binding = this.ctx.exports.Synthetic({ props: {} });
    let registered = 0;
    try {
      if (mode === "mixed") {
        for (let i = 0; i < 50; i += 1) await container.interceptOutboundHttps(`s${i}.n46b-live.invalid`, binding);
      }
      for (let i = 0; i < 70; i += 1) {
        await container.interceptOutboundHttps(`b${i}.n46b-live.invalid`, binding);
        await container.interceptOutboundHttp(`b${i}.n46b-live.invalid`, binding);
        registered += 1;
      }
      return { registered };
    } catch (error) {
      return { registered, error: String(error) };
    }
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
            addedEnvironment: ["PATH", "NODE_EXTRA_CA_CERTS", "REQUESTS_CA_BUNDLE"],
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
          return stub.weight(url.searchParams.get("mode") === "mixed" ? "mixed" : "both");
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
