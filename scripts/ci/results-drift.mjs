// Compares each committed verify/*/results/*.json with the working copy after a run, ignoring what
// legitimately varies between runs: timings ("ms", "checkedAt"), raw stdout ("tail"), the checkout path
// and temp dirs. For our own examples (run-examples.json) it compares only each example's verdict. Some files also hold what
// a run read from the internet; results-worse.mjs decides whether a change to one of those is worse. If it isn't, the
// change is printed and passes.
// Transcripts (results/transcripts/*.json, in verify/* and in our own packages/*) are written normalised, so they
// are compared byte for byte; a transcript a run wrote that is not committed, a committed one the run deleted, and a
// committed one whose example no longer exists also count as drift.
// Exits 1 and lists the files that drifted, so a scheduled verify flags them.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { comparisonFor } from "./results-worse.mjs";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
// "tail" is a run's raw stdout (process ids, interleaved logs), so it is diagnostic, not a result.
const VOLATILE = new Set(["ms", "checkedAt", "tail"]);
// Our own examples assert their claims themselves, so for run-examples.json only the verdict counts;
// counters such as modelRequests vary with runtime retries and are not compared.
const VERDICT = ["file", "outcome", "exit"];
const verdicts = (v) =>
  Array.isArray(v) ? v.map((e) => Object.fromEntries(VERDICT.filter((k) => k in e).map((k) => [k, e[k]]))) : v;
// latest-releases.json also records an upstream main branch: its head commit ("main") and, for ADK, the names main
// exports that the pinned release lacks. Both move whenever upstream pushes, so they aren't worth a line in the log.
// The export list's key names the pinned release (`exportsOnMainNotIn250` for ADK 2.5.0), so it is matched by prefix.
const upstreamMain = (key) => key === "main" || key.startsWith("exportsOnMainNotIn");
const releases = (v) =>
  v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).filter(([k]) => !upstreamMain(k)))
    : v;
// Maps a file name to the part of its content that counts as the result. Files not listed here are compared whole.
const PICKERS = { "run-examples.json": verdicts, "latest-releases.json": releases };

function normString(s) {
  return (
    s
      .split(`${root}/`)
      .join("<repo>/")
      .replace(/\/home\/[^/\s"']+\/[^/\s"']+\//g, "<repo>/")
      .replace(/\/(?:tmp|var\/folders)\/[^\s"']+/g, "<tmp>")
      .replace(/\b\d+(?:\.\d+)?\s?ms\b/g, "<n>ms")
      // Stack frames of bundled code: line and column move with the bundle, not with the result.
      .replace(/(\.m?[jt]s):\d+:\d+/g, "$1:<l>:<c>")
  );
}

function norm(v) {
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === "object") {
    const out = {};
    for (const [k, x] of Object.entries(v)) if (!VOLATILE.has(k)) out[k] = norm(x);
    return out;
  }
  return typeof v === "string" ? normString(v) : v;
}

// Collects "path: before -> after" for each differing leaf, so a CI log shows what changed.
function diff(a, b, at, out) {
  if (JSON.stringify(a) === JSON.stringify(b)) return;
  if (a && b && typeof a === "object" && typeof b === "object") {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], `${at}/${k}`, out);
    return;
  }
  const show = (v) => (v === undefined ? "(absent)" : JSON.stringify(v).slice(0, 160));
  out.push(`${at || "/"}: ${show(a)} -> ${show(b)}`);
}

const MAX_LINES = 12;

/** Prints the first differences of `file` with `log`, and how many more there are. */
function show(file, lines, log) {
  for (const line of lines.slice(0, MAX_LINES)) log(`  ${file}: ${line}`);
  if (lines.length > MAX_LINES) log(`  ${file}: … ${lines.length - MAX_LINES} more`);
}

const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })
    .split("\n")
    .filter(Boolean);
// A git pathspec's "*" also matches "/", so this covers results/transcripts/ too.
// Our own packages keep only transcripts under results/, which the shared runner in
// scripts/transcripts/book-examples.ts writes for each package.
const PACKAGE_TRANSCRIPTS = "packages/*/results/transcripts/*.json";
const changed = git("diff", "--name-only", "--", "verify/*/results/*.json", PACKAGE_TRANSCRIPTS);
const TRANSCRIPT = /^(?:verify|packages)\/[^/]+\/results\/transcripts\/[^/]+\.json$/;

const drifted = [];
for (const file of changed) {
  if (!existsSync(path.join(root, file))) {
    drifted.push(`${file} (deleted)`);
    continue;
  }
  if (TRANSCRIPT.test(file)) {
    // A transcript holds no machine- or run-specific value, so any change is a change in behaviour.
    drifted.push(file);
    const diffs = [];
    diff(
      JSON.parse(execFileSync("git", ["show", `HEAD:${file}`], { cwd: root, encoding: "utf8" })),
      JSON.parse(readFileSync(path.join(root, file), "utf8")),
      "",
      diffs,
    );
    show(file, diffs, console.error);
    if (diffs.length === 0)
      console.error(`  ${file}: same JSON, different bytes; regenerate it with the harness's pnpm test`);
    continue;
  }
  let before;
  try {
    before = JSON.parse(
      execFileSync("git", ["show", `HEAD:${file}`], { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }),
    );
  } catch {
    drifted.push(`${file} (new file)`);
    continue;
  }
  const after = JSON.parse(readFileSync(path.join(root, file), "utf8"));
  const pick = PICKERS[path.basename(file)] ?? ((v) => v);
  const [committed, current] = [norm(pick(before)), norm(pick(after))];
  const diffs = [];
  diff(committed, current, "", diffs);
  if (diffs.length === 0) continue;
  const compare = comparisonFor(file);
  const { worse, changed } = compare ? compare(committed, current) : { worse: diffs };
  const harmless = changed ?? (worse.length > 0 ? [] : diffs);
  if (worse.length > 0) {
    drifted.push(file);
    show(file, worse, console.error);
  }
  if (harmless.length > 0) {
    console.log("changed, but not worse:");
    show(file, harmless, console.log);
  }
}

const untracked = git("ls-files", "--others", "--exclude-standard", "--", "verify/*/results/*", PACKAGE_TRANSCRIPTS);
drifted.push(...untracked.map((f) => `${f} (untracked)`));

// A transcript stays committed after its example is renamed or deleted unless someone removes it.
for (const file of git("ls-files", "--", "verify/*/results/transcripts/*.json", PACKAGE_TRANSCRIPTS)) {
  const [, harness, name] = /^((?:verify|packages)\/[^/]+)\/results\/transcripts\/(.+)\.json$/.exec(file) ?? [];
  if (harness === undefined) continue;
  const examples = path.join(root, harness, "examples");
  const found = [".ts", ".mts", ".tsx"].some((ext) => existsSync(path.join(examples, `${name}${ext}`)));
  if (!found) drifted.push(`${file} (no example ${harness}/examples/${name}.ts)`);
}

if (drifted.length) {
  console.error("results drifted from the committed run:");
  for (const f of drifted) console.error(`  ${f}`);
  console.error("Review the diff, decide whether the docs, the SDK or the harness changed, then commit or fix.");
  process.exit(1);
}
console.log(`results-drift: ${changed.length} result file(s) touched, none drifted`);
