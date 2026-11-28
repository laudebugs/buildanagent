// The opt-in live run of the Cloudflare sandbox backend on the owner's own account. It deploys worker.ts with its
// container image under a name of its own, runs every case against a real container, writes the records, and deletes
// the Worker, the container application and the image however the run ends. It never runs in CI.
//
// Wrangler runs with a temp HOME, so it can't read a login or a config of the shell's, with a DOCKER_CONFIG that holds
// only the Docker context the image build needs, and with a CLOUDFLARE_API_TOKEN scoped to Workers and Containers on
// one account. The run's key and the canary credential are random values made for this run, handed to Wrangler on
// standard input. The steps are in the todo's live-run plan.
//
//   HARNESS_CLOUDFLARE_SANDBOX_LIVE=1 CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… \
//     pnpm --filter @buildanagent/harness live:cloudflare-sandbox
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleWorker } from "../miniflare.js";

const RUN = randomBytes(3).toString("hex");
const NAME = `n46b-sandbox-live-${RUN}`;
const CLASS = "HarnessSandboxLive";
const COMPAT_DATE = "2026-11-01";
const HERE = fileURLToPath(new URL(".", import.meta.url));

function refuseUnlessAsked(): void {
  if (process.env.HARNESS_CLOUDFLARE_SANDBOX_LIVE !== "1") {
    console.error("The live run deploys to your Cloudflare account. Set HARNESS_CLOUDFLARE_SANDBOX_LIVE=1 to run it.");
    process.exit(2);
  }
  if (process.env.CI !== undefined) {
    console.error("The live run never runs in CI.");
    process.exit(2);
  }
  for (const name of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"]) {
    if (process.env[name] === undefined || process.env[name] === "") {
      console.error(
        `Set ${name}: a token scoped to Workers Scripts and Containers on the one account the run may use.`,
      );
      process.exit(2);
    }
  }
}

/** A Docker config that holds only the current context and its endpoint, so the build sees no registry login. */
function dockerConfig(into: string): string {
  const dir = join(into, "docker");
  mkdirSync(dir, { recursive: true });
  const source = process.env.DOCKER_CONFIG ?? join(homedir(), ".docker");
  const config = existsSync(join(source, "config.json"))
    ? (JSON.parse(readFileSync(join(source, "config.json"), "utf8")) as { currentContext?: string })
    : {};
  writeFileSync(
    join(dir, "config.json"),
    JSON.stringify(config.currentContext ? { currentContext: config.currentContext } : {}),
  );
  if (existsSync(join(source, "contexts")))
    cpSync(join(source, "contexts"), join(dir, "contexts"), { recursive: true });
  return dir;
}

/** The only variables Wrangler sees. */
function wranglerEnv(home: string): Record<string, string> {
  const passed = ["PATH", "LANG", "TMPDIR", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "DOCKER_HOST"];
  return {
    ...Object.fromEntries(
      passed.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]])),
    ),
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    DOCKER_CONFIG: dockerConfig(home),
    WRANGLER_SEND_METRICS: "false",
  } as Record<string, string>;
}

/** Runs Wrangler in `dir`. Output is shown only on failure, with this run's secrets removed. */
function wrangler(dir: string, env: Record<string, string>, args: string[], hidden: readonly string[], input?: string) {
  const result = spawnSync(process.env.WRANGLER ?? "wrangler", args, { cwd: dir, env, input, encoding: "utf8" });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  const shown = hidden.reduce((text, secret) => text.replaceAll(secret, "[REDACTED]"), output);
  if (result.status !== 0) throw new Error(`wrangler ${args.join(" ")} failed:\n${shown}`);
  return shown;
}

async function deploy(dir: string, env: Record<string, string>, secrets: { key: string; canary: string }) {
  await bundleWorker(join(HERE, "worker.ts"), join(dir, "worker.mjs"));
  cpSync(join(HERE, "container"), join(dir, "container"), { recursive: true });
  const config = {
    name: NAME,
    main: "worker.mjs",
    compatibility_date: COMPAT_DATE,
    compatibility_flags: ["nodejs_compat"],
    workers_dev: true,
    preview_urls: false,
    vars: { RUN_ID: RUN },
    containers: [
      {
        class_name: CLASS,
        name: `${NAME}-sandbox`,
        scheduling_policy: "durable_object",
        instance_type: "lite",
        images: { sandbox: { dockerfile: "./container/Dockerfile" } },
      },
    ],
    durable_objects: { bindings: [{ name: "SANDBOX", class_name: CLASS }] },
    migrations: [{ tag: "v1", new_sqlite_classes: [CLASS] }],
  };
  writeFileSync(join(dir, "wrangler.json"), JSON.stringify(config, null, 2));
  const hidden = [secrets.key, secrets.canary];
  // The Worker refuses every request but /echo until RUN_KEY is set.
  const deployed = wrangler(dir, env, ["deploy"], hidden);
  wrangler(dir, env, ["secret", "put", "RUN_KEY"], hidden, secrets.key);
  wrangler(dir, env, ["secret", "put", "CANARY_TOKEN"], hidden, secrets.canary);
  const url = /https:\/\/\S+\.workers\.dev/.exec(deployed)?.[0];
  assert.ok(url, "wrangler deploy printed no workers.dev address");
  return url;
}

async function call(base: string, key: string, path: string): Promise<unknown> {
  const response = await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${key}` } });
  const body = await response.text();
  assert.equal(response.status, 200, `${path}: ${response.status} ${body.slice(0, 200)}`);
  return JSON.parse(body);
}

/** Waits until a Durable Object answers with this run's code, since a deploy reached N50's objects minutes late. */
async function waitForCode(base: string, key: string): Promise<void> {
  const ends = Date.now() + 10 * 60_000;
  for (;;) {
    if ((await call(base, key, `/version?object=version-${Date.now()}`)) === RUN) return;
    assert.ok(Date.now() < ends, "the Durable Object ran older code for ten minutes");
    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
}

/** Runs every case, each in a Durable Object of its own, and returns the records. */
async function runCases(base: string, key: string): Promise<Record<string, unknown>> {
  const records: Record<string, unknown> = {};
  for (const name of ["egress", "mixed", "credential"]) {
    records[name] = await call(base, key, `/${name}?object=${name}`);
  }
  for (const mode of ["both", "mixed"]) {
    records[`weight-${mode}`] = await call(base, key, `/weight?mode=${mode}&object=weight-${mode}`);
  }
  for (const suite of ["sandbox", "egress"]) {
    const outcomes: unknown[] = [];
    for (let index = 0; ; index += 1) {
      const outcome = (await call(
        base,
        key,
        `/conformance?suite=${suite}&index=${index}&object=${suite}-${index}`,
      )) as {
        name: string;
      };
      if (outcome.name === "") break;
      outcomes.push(outcome);
    }
    records[`conformance-${suite}`] = outcomes;
  }
  return records;
}

/** Deletes the Worker, then each container application and image the deploy made, and lists both to check. */
function teardown(dir: string, env: Record<string, string>, hidden: readonly string[]): string[] {
  const log: string[] = [];
  const attempt = (args: string[]) => {
    try {
      log.push(`$ wrangler ${args.join(" ")}\n${wrangler(dir, env, args, hidden)}`);
    } catch (error) {
      log.push(String(error));
    }
  };
  attempt(["delete", NAME, "--force"]);
  const containers = (() => {
    try {
      return wrangler(dir, env, ["containers", "list", "--json"], hidden);
    } catch {
      return "[]";
    }
  })();
  for (const app of JSON.parse(containers) as { id: string; name: string }[]) {
    if (app.name.startsWith(NAME)) attempt(["containers", "delete", app.id]);
  }
  const images = (() => {
    try {
      return wrangler(dir, env, ["containers", "images", "list", "--json"], hidden);
    } catch {
      return "[]";
    }
  })();
  for (const image of JSON.parse(images) as { name: string; tag: string }[]) {
    if (image.name.startsWith(NAME)) attempt(["containers", "images", "delete", `${image.name}:${image.tag}`]);
  }
  attempt(["deployments", "list", "--name", NAME]);
  attempt(["containers", "list"]);
  attempt(["containers", "images", "list"]);
  return log;
}

async function main(): Promise<void> {
  refuseUnlessAsked();
  const home = mkdtempSync(join(tmpdir(), "n46b-live-home-"));
  const dir = mkdtempSync(join(tmpdir(), "n46b-live-"));
  const env = wranglerEnv(home);
  const secrets = { key: randomBytes(24).toString("hex"), canary: `n46b-canary-${randomBytes(16).toString("hex")}` };
  const hidden = [
    secrets.key,
    secrets.canary,
    process.env.CLOUDFLARE_API_TOKEN ?? "",
    process.env.CLOUDFLARE_ACCOUNT_ID ?? "",
  ];
  const results = join(HERE, "results");
  mkdirSync(results, { recursive: true });
  let records: Record<string, unknown> = {};
  try {
    const base = await deploy(dir, env, secrets);
    await waitForCode(base, secrets.key);
    records = await runCases(base, secrets.key);
  } finally {
    const log = teardown(dir, env, hidden);
    const subdomain = (text: string) => text.replace(/[a-z0-9-]+\.workers\.dev/g, "<subdomain>.workers.dev");
    const scrub = (text: string) =>
      subdomain(hidden.reduce((t, s) => (s === "" ? t : t.replaceAll(s, "[REDACTED]")), text));
    writeFileSync(
      join(results, `${RUN}.json`),
      `${scrub(JSON.stringify({ run: RUN, name: NAME, records }, null, 2))}\n`,
    );
    writeFileSync(join(results, `${RUN}-teardown.log`), `${scrub(log.join("\n"))}\n`);
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
  console.log(`records in ${join(results, `${RUN}.json`)}`);
}

await main();
