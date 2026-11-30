// Runs every route of the exercise tray end to end, with the commands src/exercises/routes.ts prints, so a command the
// book shows is one that has worked. It takes one example from each verification harness and from each package with
// book examples, and for each it runs:
//
// - "I have a clone": the run command in this checkout, which must already be installed. Its restore command runs in
//   the sparse clone below, on a copy of the file this check has edited, so it never touches this checkout's files.
// - "Clone only this": every step in a temporary directory, against a local clone of this checkout's HEAD. The clone
//   URL is the only change: the GitHub URL becomes a file:// URL whose last segment is also `buildanagent.git`, so the
//   printed `cd buildanagent` still holds.
// - "Download zip" (harnesses only): the starter zip copied into a temporary directory, then every printed step.
//
// Each command runs in `sh` with an allowlisted environment (PATH, a temporary HOME, TMPDIR and LANG), never this
// process's own, plus pnpm's store directory so an install reuses the packages already downloaded. No API key is set,
// and the harness runners give the examples their own allowlisted environment and a mock model; installs reach only
// the package registry. Each command has a time limit.
//
// It prints one line per route and exits 1 when a route fails that src/exercises/routes-omitted.json does not record as
// left out. A route recorded there is still run, and its line says whether it now passes, so the record can shrink.
//
// Usage: node scripts/exercise-routes-check.mjs [--only <dir>[,<dir>]] [--starters <dir>] [--keep]
// --only limits the run to directories such as verify/pi or packages/sdk; --starters names a folder of built starter
// zips (default: a fresh build into a temporary folder); --keep leaves the temporary folders for inspection.
import { execFileSync, spawn } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { OMITTED_ROUTES, REPOSITORY_URL, routesFor, targetOf } from "../src/exercises/routes.ts";

const APP_DIR = fileURLToPath(new URL("../", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const INSTALL_MS = 10 * 60_000;
const RUN_MS = 3 * 60_000;

const { values } = parseArgs({
  options: { only: { type: "string" }, starters: { type: "string" }, keep: { type: "boolean", default: false } },
});
const only = values.only?.split(",").map((dir) => dir.replace(/\/$/, ""));
const work = mkdtempSync(join(tmpdir(), "exercise-routes-"));

/** The example each directory is checked with: its first runnable file, as a book exercise would name it. */
function representatives() {
  const targets = [];
  for (const name of readdirSync(join(REPO_ROOT, "verify")).sort()) {
    const dir = `verify/${name}`;
    const files = readdirSync(join(REPO_ROOT, dir, "examples"))
      .filter((file) => file.endsWith(".ts"))
      .sort();
    if (files[0]) targets.push(targetOf(`${dir}/examples/${files[0]}`));
  }
  for (const name of readdirSync(join(REPO_ROOT, "packages")).sort()) {
    const dir = `packages/${name}`;
    if (!existsSync(join(REPO_ROOT, dir, "test/book-examples.test.ts"))) continue;
    const files = readdirSync(join(REPO_ROOT, dir, "examples")).filter((file) => /^\d{2}-[a-z0-9-]+\.ts$/.test(file));
    if (files.length > 0) targets.push(targetOf(`${dir}/examples/${files.sort()[0]}`));
  }
  return targets.filter((target) => target !== undefined && (only === undefined || only.includes(target.dir)));
}

const pnpmStore = execFileSync("pnpm", ["store", "path"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();

/** The allowlisted environment every command gets, with a home of its own. */
function envFor(home) {
  mkdirSync(home, { recursive: true });
  return {
    PATH: process.env.PATH ?? "",
    HOME: home,
    TMPDIR: tmpdir(),
    LANG: "C.UTF-8",
    npm_config_store_dir: pnpmStore,
    // pnpm prints an update notice that needs the network and says nothing about the run.
    npm_config_update_notifier: "false",
  };
}

/** Runs one shell command, resolving with its exit code and output; a command past `ms` is killed. */
function sh(command, cwd, env, ms) {
  return new Promise((done) => {
    const child = spawn("sh", ["-c", command], { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    const timer = setTimeout(() => {
      out += `\nkilled after ${ms} ms`;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
    }, ms);
    child.on("close", (exit) => {
      clearTimeout(timer);
      done({ exit, out });
    });
  });
}

/** Whether a run command's output shows the example ran and its checks passed. */
function ranExample(target, { exit, out }) {
  if (exit !== 0) return false;
  if (target.kind === "verify") return new RegExp(`^ran\\s+${target.id}$`, "m").test(out);
  return /Tests\s+.*1 passed/.test(stripVTControlCharacters(out));
}

/**
 * Runs a route's steps in order from `cwd`. A command that starts with `cd` moves the working directory for the steps
 * after it, as it does in the reader's terminal. The last command is the run, and its output must show the example
 * ran. `rewrite` adapts a command to this machine: the clone URL.
 */
async function runSteps(target, steps, cwd, env, rewrite = (command) => command) {
  let at = cwd;
  const commands = steps.flatMap((step) => (step.command === undefined ? [] : [step.command]));
  for (const [i, printed] of commands.entries()) {
    const last = i === commands.length - 1;
    const command = rewrite(printed);
    const result = await sh(command, at, env, /install/.test(command) ? INSTALL_MS : RUN_MS);
    if (result.exit !== 0 || (last && !ranExample(target, result))) {
      return { ok: false, reason: `\`${printed}\` failed (exit ${result.exit}): ${tail(result.out)}` };
    }
    const cd = /(?:^|&&\s*)cd\s+(\S+)\s*$/.exec(command);
    if (cd) at = resolve(at, cd[1]);
  }
  return { ok: true, at };
}

const tail = (out) => stripVTControlCharacters(out).trim().split("\n").slice(-4).join(" | ").slice(-400);

/** A file:// URL for this checkout whose last segment is `buildanagent.git`, so the clone's folder name matches. */
function localRepositoryUrl() {
  const dir = join(work, "origin");
  mkdirSync(dir, { recursive: true });
  const link = join(dir, basename(new URL(REPOSITORY_URL).pathname));
  if (!existsSync(link)) symlinkSync(REPO_ROOT, link);
  return `file://${link}`;
}

async function checkClone(target, route) {
  const env = envFor(join(work, "home-clone"));
  const run = route.steps[0]?.command;
  const result = await sh(run, REPO_ROOT, env, RUN_MS);
  return ranExample(target, result) ? { ok: true } : { ok: false, reason: `\`${run}\` failed: ${tail(result.out)}` };
}

/** Runs the sparse route, and the clone route's restore command inside that sparse clone. */
async function checkSparse(target, route, cloneRoute) {
  const dir = join(work, `sparse-${target.dir.replace("/", "-")}`);
  mkdirSync(dir, { recursive: true });
  const env = envFor(join(dir, ".home"));
  const url = localRepositoryUrl();
  const result = await runSteps(target, route.steps, dir, env, (command) => command.replace(REPOSITORY_URL, url));
  if (!result.ok) return { sparse: result };
  const restore = cloneRoute?.steps.find((step) => step.command?.startsWith("git checkout"))?.command;
  if (restore === undefined) return { sparse: result };
  const file = join(result.at, target.path);
  const original = readFileSync(file, "utf8");
  writeFileSync(file, `${original}\n// an edit the restore command must undo\n`);
  const restored = await sh(restore, result.at, env, RUN_MS);
  const same = readFileSync(file, "utf8") === original;
  return {
    sparse: result,
    restore: same && restored.exit === 0 ? { ok: true } : { ok: false, reason: `\`${restore}\` left the edit` },
  };
}

async function checkZip(target, route, startersDir) {
  const dir = join(work, `zip-${target.dir.replace("/", "-")}`);
  mkdirSync(dir, { recursive: true });
  const download = route.steps.find((step) => step.href !== undefined)?.href;
  const zipFile = join(startersDir, basename(download ?? ""));
  if (download === undefined || !existsSync(zipFile)) return { ok: false, reason: `no starter at ${download}` };
  copyFileSync(zipFile, join(dir, basename(download)));
  return runSteps(target, route.steps, dir, envFor(join(dir, ".home")));
}

function buildStarters() {
  if (values.starters !== undefined) return resolve(values.starters);
  const out = join(work, "dist");
  execFileSync(process.execPath, ["--import", import.meta.resolve("tsx"), "scripts/starters-build.ts", out], {
    cwd: APP_DIR,
    stdio: "inherit",
  });
  return join(out, "starters");
}

const startersDir = buildStarters();
let failed = 0;
// The restore command belongs to the clone route, so an omission of "clone" covers its line too.
const report = (target, id, result, label = id) => {
  const omitted = OMITTED_ROUTES[target.dir]?.[id];
  const status = result.ok ? "ok  " : omitted ? "omit" : "FAIL";
  if (!result.ok && !omitted) failed++;
  const note = result.ok ? (omitted ? ` (passes now; recorded as omitted: ${omitted})` : "") : `: ${result.reason}`;
  console.log(`${status} ${target.dir.padEnd(26)} ${label.padEnd(8)} ${target.id}${note}`);
};

try {
  for (const target of representatives()) {
    const routes = routesFor(target, { omitted: {} });
    const byId = Object.fromEntries(routes.map((route) => [route.id, route]));
    report(target, "clone", await checkClone(target, byId.clone));
    const { sparse, restore } = await checkSparse(target, byId.sparse, byId.clone);
    report(target, "sparse", sparse);
    if (restore) report(target, "clone", restore, "restore");
    if (byId.zip) report(target, "zip", await checkZip(target, byId.zip, startersDir));
  }
} finally {
  if (values.keep) console.log(`kept ${work}`);
  else rmSync(work, { recursive: true, force: true });
}
if (failed > 0) {
  console.error(`${failed} route(s) failed that routes-omitted.json does not leave out`);
  process.exitCode = 1;
}
