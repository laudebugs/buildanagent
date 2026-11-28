// The opt-in live run of the Cloudflare sandbox backend on the owner's own account. It deploys worker.ts with its
// container image under a name of its own, runs every case against a real container, writes the records, and deletes
// the Worker, the container application and the image however the run ends. It never runs in CI.
//
// Wrangler gets an allowlisted environment, WRANGLER_SEND_METRICS=false and a DOCKER_CONFIG that holds only the
// Docker context and the buildx plugin the image build needs, so the build sees no registry login. It authenticates
// one of two ways:
//
// - With CLOUDFLARE_API_TOKEN set (a token scoped to Workers Scripts and Containers on one account), Wrangler runs
//   with a temp HOME, so it can't read a login or a config of the shell's.
// - Without it, Wrangler uses the shell's own OAuth login, which lives under the real HOME, so it gets the real HOME.
//   That is an exception to AGENTS.md's temp-HOME rule, and it needs the owner's approval for the run (N46b's run had
//   it: "46b can use my wrangler login", 2026-11-28).
//
// The run's key and the canary credential are random values made for this run, handed to Wrangler on standard input.
// Every record and log is written with the account id, the workers.dev subdomain, home paths, e-mail addresses and
// this run's secrets taken out. The real workers.dev address goes only to HARNESS_CLOUDFLARE_SANDBOX_URL_FILE, a file
// that must sit outside the repository.
//
//   HARNESS_CLOUDFLARE_SANDBOX_LIVE=1 CLOUDFLARE_ACCOUNT_ID=… [CLOUDFLARE_API_TOKEN=…] \
//     HARNESS_CLOUDFLARE_SANDBOX_URL_FILE=/outside/the/repo/n46b-live.env WRANGLER=/path/to/wrangler \
//     pnpm --filter @buildanagent/harness live:cloudflare-sandbox
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleWorker } from "../miniflare.js";

const RUN = randomBytes(3).toString("hex");
const NAME = `n46b-sandbox-live-${RUN}`;
// A Durable Object class name can't hold hyphens, so the class is this run's name in that spelling.
const CLASS = `N46bSandboxLive_${RUN}`;
const COMPAT_DATE = "2026-11-01";
const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO = resolve(HERE, "../../../../..");

type Auth = "token" | "oauth";

function refuseUnlessAsked(): { auth: Auth; urlFile: string } {
  const fail = (message: string): never => {
    console.error(message);
    process.exit(2);
  };
  if (process.env.HARNESS_CLOUDFLARE_SANDBOX_LIVE !== "1") {
    fail("The live run deploys to your Cloudflare account. Set HARNESS_CLOUDFLARE_SANDBOX_LIVE=1 to run it.");
  }
  if (process.env.CI !== undefined) fail("The live run never runs in CI.");
  if (!/^[0-9a-f]{32}$/.test(process.env.CLOUDFLARE_ACCOUNT_ID ?? "")) {
    fail("Set CLOUDFLARE_ACCOUNT_ID to the one account the run may use.");
  }
  const urlFile = resolve(process.env.HARNESS_CLOUDFLARE_SANDBOX_URL_FILE ?? "");
  if (!process.env.HARNESS_CLOUDFLARE_SANDBOX_URL_FILE || !relative(REPO, urlFile).startsWith("..")) {
    fail("Set HARNESS_CLOUDFLARE_SANDBOX_URL_FILE to a file outside the repository, for the real workers.dev address.");
  }
  if (process.env.CLOUDFLARE_API_TOKEN) return { auth: "token", urlFile };
  console.error(
    "No CLOUDFLARE_API_TOKEN: Wrangler uses the shell's OAuth login and the real HOME, which needs the owner's approval.",
  );
  return { auth: "oauth", urlFile };
}

/** A Docker config that holds only the current context, its endpoint and the buildx plugin, with no registry login. */
function dockerConfig(into: string): string {
  const dir = join(into, "docker");
  mkdirSync(join(dir, "cli-plugins"), { recursive: true });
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
  // Wrangler builds with `docker build --load`, which needs buildx.
  const buildx = join(source, "cli-plugins", "docker-buildx");
  if (existsSync(buildx)) symlinkSync(realpathSync(buildx), join(dir, "cli-plugins", "docker-buildx"));
  return dir;
}

/** The only variables Wrangler sees. */
function wranglerEnv(auth: Auth, scratch: string): Record<string, string> {
  const passed = ["PATH", "LANG", "TMPDIR", "CLOUDFLARE_ACCOUNT_ID", "DOCKER_HOST"];
  if (auth === "token") passed.push("CLOUDFLARE_API_TOKEN");
  const home = auth === "token" ? join(scratch, "home") : homedir();
  if (auth === "token") mkdirSync(home, { recursive: true });
  return {
    ...Object.fromEntries(
      passed.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]])),
    ),
    HOME: home,
    ...(auth === "token" ? { XDG_CONFIG_HOME: join(home, ".config") } : {}),
    DOCKER_CONFIG: dockerConfig(scratch),
    WRANGLER_SEND_METRICS: "false",
  } as Record<string, string>;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Takes the account's identifiers and this run's secrets out of a record or log: the secrets, the account id and
 * `/accounts/<id>/` paths, the workers.dev subdomain (whole, cut short by a truncation, or JSON-escaped, whatever
 * follows it), home paths and e-mail addresses.
 */
function scrubber(hidden: readonly string[], label: () => string | undefined): (text: string) => string {
  return (text) => {
    let out = hidden.reduce((t, s) => (s === "" ? t : t.replaceAll(s, "[REDACTED]")), text);
    out = out
      .replace(/registry\.cloudflare\.com\/[0-9a-f]{32}\//g, "registry.cloudflare.com/<account-id>/")
      .replace(/\/accounts\/[0-9a-f]{32}\//g, "/accounts/<account-id>/")
      .replace(/(cf-worker\\?"\s*:\s*\\?")[^"\\]*/g, "$1<subdomain>")
      .replace(new RegExp(`${escapeRegExp(NAME)}\\.(?!<)[a-z0-9-]*`, "gi"), `${NAME}.<subdomain>`)
      .replace(/[a-z0-9-]+\.workers\.dev/gi, "<subdomain>.workers.dev")
      .replace(/\/Users\/[^/\s"'\\]+/g, "<home>")
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>");
    const sub = label();
    if (sub) {
      out = out.replace(new RegExp(escapeRegExp(sub), "gi"), "<subdomain>");
      for (let n = sub.length - 1; n >= 4; n -= 1) {
        out = out.replace(new RegExp(`${escapeRegExp(sub.slice(0, n))}(?=\\\\|"|'|\\s|$)`, "gim"), "<subdomain>");
      }
    }
    return out;
  };
}

/** Runs Wrangler in `dir`. It throws with the output on failure; the caller scrubs whatever it keeps. */
function wrangler(dir: string, env: Record<string, string>, args: string[], input?: string): string {
  const result = spawnSync(process.env.WRANGLER ?? "wrangler", args, {
    cwd: dir,
    env,
    input,
    encoding: "utf8",
    timeout: 20 * 60_000,
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (result.status !== 0) throw new Error(`wrangler ${args.join(" ")} exited with ${result.status}:\n${output}`);
  return output;
}

/** The JSON array a `--json` listing printed, whatever Wrangler printed around it. */
function jsonList<T>(output: string): T[] {
  const start = output.indexOf("[");
  return start === -1 ? [] : (JSON.parse(output.slice(start, output.lastIndexOf("]") + 1)) as T[]);
}

interface Listing {
  readonly apps: { id: string; name: string }[];
  readonly images: { name: string; tags: string[] }[];
  readonly others: { apps: number; images: number };
}

/** This run's container applications and images, and how many other ones the account has (by count, not name). */
function listOwn(dir: string, env: Record<string, string>): Listing {
  const apps = jsonList<{ id: string; name: string }>(wrangler(dir, env, ["containers", "list", "--json"]));
  const images = jsonList<{ name: string; tags: string[] }>(
    wrangler(dir, env, ["containers", "images", "list", "--json"]),
  );
  const own = <T extends { name: string }>(items: T[]) => items.filter((item) => item.name.startsWith(NAME));
  return {
    apps: own(apps),
    images: own(images),
    others: { apps: apps.length - own(apps).length, images: images.length - own(images).length },
  };
}

/** Checks that nothing of this name exists before the deploy. */
function confirmFree(dir: string, env: Record<string, string>, log: string[]): void {
  try {
    const shown = wrangler(dir, env, ["deployments", "list", "--name", NAME]);
    throw new Error(`a Worker named ${NAME} already exists:\n${shown}`);
  } catch (error) {
    const text = String(error);
    if (!text.includes("10007")) throw error;
    log.push(`$ wrangler deployments list --name ${NAME}\n${text}`);
  }
  const listing = listOwn(dir, env);
  log.push(`$ wrangler containers list --json; wrangler containers images list --json\n${JSON.stringify(listing)}`);
  assert.equal(listing.apps.length + listing.images.length, 0, `${NAME} already has a container or an image`);
}

async function deploy(dir: string, env: Record<string, string>, secrets: { key: string; canary: string }) {
  await bundleWorker(join(HERE, "worker.ts"), join(dir, "worker.mjs"));
  // The entry re-exports the Durable Object under this run's class name.
  writeFileSync(
    join(dir, "entry.mjs"),
    `export * from "./worker.mjs";\nexport { default, HarnessSandboxLive as ${CLASS} } from "./worker.mjs";\n`,
  );
  cpSync(join(HERE, "container"), join(dir, "container"), { recursive: true });
  // The durable_object scheduling policy takes no max_instances (Cloudflare's "Scheduling policy" page), so the
  // runner keeps one container running at a time: the cases run one after another, and each destroys its container.
  const config = {
    name: NAME,
    main: "entry.mjs",
    compatibility_date: COMPAT_DATE,
    compatibility_flags: ["nodejs_compat"],
    workers_dev: true,
    preview_urls: false,
    vars: { RUN_ID: RUN },
    containers: [
      {
        class_name: CLASS,
        name: NAME,
        scheduling_policy: "durable_object",
        images: { sandbox: { dockerfile: "./container/Dockerfile" } },
      },
    ],
    durable_objects: { bindings: [{ name: "SANDBOX", class_name: CLASS }] },
    migrations: [{ tag: "v1", new_sqlite_classes: [CLASS] }],
  };
  writeFileSync(join(dir, "wrangler.json"), JSON.stringify(config, null, 2));
  // The Worker refuses every request but /echo until RUN_KEY is set.
  const deployed = wrangler(dir, env, ["deploy"]);
  wrangler(dir, env, ["secret", "put", "RUN_KEY"], secrets.key);
  wrangler(dir, env, ["secret", "put", "CANARY_TOKEN"], secrets.canary);
  const url = /https:\/\/\S+\.workers\.dev/.exec(deployed)?.[0];
  assert.ok(url, "wrangler deploy printed no workers.dev address");
  return { url, deployed };
}

async function call(base: string, key: string, path: string, ok = true): Promise<unknown> {
  const response = await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${key}` } });
  const body = await response.text();
  if (ok) assert.equal(response.status, 200, `${path}: ${response.status} ${body.slice(0, 200)}`);
  return response.status === 200 ? JSON.parse(body) : { status: response.status, body: body.slice(0, 500) };
}

/** Waits until a Durable Object answers with this run's code, since a deploy reached N50's objects minutes late. */
async function waitForCode(base: string, key: string): Promise<number> {
  const started = Date.now();
  for (;;) {
    const answer = await call(base, key, `/version?object=version-${Date.now()}`, false).catch(() => undefined);
    if (answer === RUN) return Date.now() - started;
    assert.ok(Date.now() - started < 10 * 60_000, "the Durable Object ran older code for ten minutes");
    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
}

/** Runs every case, each in a Durable Object of its own, and returns the records as they come. */
async function runCases(base: string, key: string, records: Record<string, unknown>): Promise<void> {
  const timed = async (name: string, path: string, ok = true) => {
    const started = Date.now();
    records[name] = await call(base, key, path, ok);
    console.error(`${name}: ${Date.now() - started} ms`);
  };
  for (const name of ["egress", "mixed", "credential"]) await timed(name, `/${name}?object=${name}`);
  for (const mode of ["both", "mixed"]) {
    for (const order of ["before", "after"]) {
      const name = `weight-${mode}${order === "after" ? "-started" : ""}`;
      await timed(name, `/weight?mode=${mode}&order=${order}&object=${name}`);
    }
  }
  await timed("persist-destroy", "/persist-destroy?object=persist-destroy");
  await timed("persist-restart-register", "/persist-restart?phase=register&object=persist-restart");
  await timed("persist-restart-probe", "/persist-restart?phase=probe&object=persist-restart");
  for (const suite of ["sandbox", "egress"]) {
    const outcomes: unknown[] = [];
    for (let index = 0; ; index += 1) {
      const outcome = (await call(
        base,
        key,
        `/conformance?suite=${suite}&index=${index}&object=${suite}-${index}`,
      )) as { name: string };
      if (outcome.name === "") break;
      outcomes.push(outcome);
    }
    records[`conformance-${suite}`] = outcomes;
  }
}

/** Deletes the Worker, then each container application and image of this run, and lists all three to check. */
async function teardown(dir: string, env: Record<string, string>, url: string | undefined) {
  const log: string[] = [];
  const attempt = (args: string[]) => {
    try {
      log.push(`$ wrangler ${args.join(" ")}\n${wrangler(dir, env, args)}`);
    } catch (error) {
      log.push(`$ wrangler ${args.join(" ")}\n${String(error)}`);
    }
  };
  attempt(["delete", NAME, "--force"]);
  let listing: Listing | undefined;
  try {
    listing = listOwn(dir, env);
  } catch (error) {
    log.push(`listing failed: ${String(error)}`);
  }
  for (const app of listing?.apps ?? []) attempt(["containers", "delete", app.id]);
  for (const image of listing?.images ?? []) {
    for (const tag of image.tags) attempt(["containers", "images", "delete", `${image.name}:${tag}`, "-y"]);
  }
  // The checks: the Worker is gone, and the listings hold nothing of this run's name.
  attempt(["deployments", "list", "--name", NAME]);
  let left: Listing | undefined;
  try {
    left = listOwn(dir, env);
    log.push(`$ wrangler containers list --json; wrangler containers images list --json\n${JSON.stringify(left)}`);
  } catch (error) {
    log.push(`listing failed: ${String(error)}`);
  }
  if (url !== undefined) {
    const status = await fetch(`${url}/echo`)
      .then((response) => response.status)
      .catch((error: unknown) => String(error));
    log.push(`$ curl ${url}/echo\nstatus=${status}`);
  }
  const gone = left !== undefined && left.apps.length === 0 && left.images.length === 0;
  return { log, gone };
}

async function main(): Promise<void> {
  const { auth, urlFile } = refuseUnlessAsked();
  const scratch = mkdtempSync(join(tmpdir(), "n46b-live-"));
  const dir = join(scratch, "worker");
  mkdirSync(dir);
  const env = wranglerEnv(auth, scratch);
  const secrets = { key: randomBytes(24).toString("hex"), canary: `n46b-canary-${randomBytes(16).toString("hex")}` };
  let url: string | undefined;
  const scrub = scrubber(
    [secrets.key, secrets.canary, process.env.CLOUDFLARE_API_TOKEN ?? "", process.env.CLOUDFLARE_ACCOUNT_ID ?? ""],
    () => (url === undefined ? undefined : /^https:\/\/[^.]+\.([a-z0-9-]+)\.workers\.dev/.exec(url)?.[1]),
  );
  const results = join(HERE, "results");
  mkdirSync(results, { recursive: true });
  const deployLog: string[] = [`# N46b live run ${RUN}, ${new Date().toISOString()}, auth: ${auth}`];
  const records: Record<string, unknown> = {};
  let failure: unknown;
  let gone = false;
  try {
    confirmFree(dir, env, deployLog);
    const deployed = await deploy(dir, env, secrets);
    url = deployed.url;
    writeFileSync(urlFile, `N46B_LIVE_URL=${url}\n`, { mode: 0o600 });
    deployLog.push(`$ wrangler deploy\n${deployed.deployed}`, "$ wrangler secret put RUN_KEY, CANARY_TOKEN (stdin)");
    const waited = await waitForCode(url, secrets.key);
    deployLog.push(`the Durable Object reported run ${RUN} after ${waited} ms`);
    await runCases(url, secrets.key, records);
  } catch (error) {
    failure = error;
  } finally {
    const down = await teardown(dir, env, url);
    gone = down.gone;
    const meta = { run: RUN, name: NAME, class: CLASS, auth, finishedAt: new Date().toISOString() };
    const failed = failure === undefined ? {} : { failure: String(failure) };
    writeFileSync(join(results, `${RUN}.json`), `${scrub(JSON.stringify({ ...meta, ...failed, records }, null, 2))}\n`);
    writeFileSync(join(results, `${RUN}-deploy.log`), `${scrub(deployLog.join("\n"))}\n`);
    writeFileSync(join(results, `${RUN}-teardown.log`), `${scrub(down.log.join("\n"))}\n`);
    rmSync(scratch, { recursive: true, force: true });
  }
  console.log(`records in ${join(results, `${RUN}.json`)}; teardown ${gone ? "complete" : "INCOMPLETE"}`);
  if (failure !== undefined) console.error(scrub(String(failure)));
  if (failure !== undefined || !gone) process.exit(1);
}

await main();
