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
import { aheadOfRelease, comparisonFor, differences } from "./results-worse.mjs";
import { parseBumps } from "./sdk-updates.mjs";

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

// The weekly update job names the versions it raised, such as "ai@7.1.16 openai@7.80.0". A result that records one of
// them, in place of another version of the same package, changed as planned.
const plannedVersions = new Map(
  process.env.BUMPS ? parseBumps(process.env.BUMPS).map(({ name, version }) => [name, version]) : [],
);
// Where a fact-check (`package`) and a transcript (`pin`, `mock`) record a pinned version, as `name@version`.
const VERSION_FIELDS = ["package", "pin", "mock"];

/** The fields of `after` that hold a planned version where `before` holds another version of the same package. */
function plannedChanges(before, after) {
  return VERSION_FIELDS.filter((field) => {
    const [old, now] = [before?.[field], after?.[field]];
    if (typeof old !== "string" || typeof now !== "string" || old === now) return false;
    const name = now.slice(0, now.lastIndexOf("@"));
    return now === `${name}@${plannedVersions.get(name)}` && old.startsWith(`${name}@`);
  });
}

/** Splits `before` from what the plan explains: `before` with the planned versions, and one line for each of them. */
function withPlannedVersions(before, after) {
  const fields = plannedChanges(before, after);
  if (fields.length === 0) return { expected: before, planned: [] };
  const values = Object.fromEntries(fields.map((field) => [field, after[field]]));
  const planned = [...new Set(fields.map((field) => `${before[field]} -> ${after[field]}`))];
  return { expected: { ...before, ...values }, planned };
}

const MAX_LINES = 12;

/** Prints the first differences of `file` with `log`, and how many more there are. */
function show(file, lines, log) {
  for (const line of lines.slice(0, MAX_LINES)) log(`  ${file}: ${line}`);
  if (lines.length > MAX_LINES) log(`  ${file}: … ${lines.length - MAX_LINES} more`);
}

/** Prints changes that don't fail the check. */
function showHarmless(file, lines) {
  if (lines.length === 0) return;
  console.log("changed, but not worse:");
  show(file, lines, console.log);
}

const gitText = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
const git = (...args) =>
  gitText(...args)
    .split("\n")
    .filter(Boolean);
const readCommitted = (file) => JSON.parse(gitText("show", `HEAD:${file}`));
const readCurrent = (file) => JSON.parse(readFileSync(path.join(root, file), "utf8"));

/** The blocks beside `file` that the committed run marks as ahead of the release, or none without such a file. */
function aheadBefore(file) {
  try {
    return aheadOfRelease(readCommitted(path.posix.join(path.posix.dirname(file), "typecheck-docs.json")));
  } catch {
    return new Set();
  }
}
// A git pathspec's "*" also matches "/", so this covers results/transcripts/ too.
// Our own packages keep only transcripts under results/, which the shared runner in
// scripts/transcripts/book-examples.ts writes for each package.
const PACKAGE_TRANSCRIPTS = "packages/*/results/transcripts/*.json";
const changed = git("diff", "--name-only", "--", "verify/*/results/*.json", PACKAGE_TRANSCRIPTS);
const TRANSCRIPT = /^(?:verify|packages)\/[^/]+\/results\/transcripts\/[^/]+\.json$/;

const drifted = [];
// How many files record each planned version change. Every transcript does, so the log gives the number, not the files.
const plannedFiles = new Map();
const countPlanned = (planned) => {
  for (const line of planned) plannedFiles.set(line, (plannedFiles.get(line) ?? 0) + 1);
};
for (const file of changed) {
  if (!existsSync(path.join(root, file))) {
    drifted.push(`${file} (deleted)`);
    continue;
  }
  if (TRANSCRIPT.test(file)) {
    // A transcript holds no machine- or run-specific value, so any change but a planned version is one in behaviour.
    const [committed, current] = [readCommitted(file), readCurrent(file)];
    const { expected, planned } = withPlannedVersions(committed, current);
    countPlanned(planned);
    const diffs = differences(expected, current);
    if (diffs.length === 0 && planned.length > 0) continue;
    drifted.push(file);
    show(file, diffs, console.error);
    if (diffs.length === 0)
      console.error(`  ${file}: same JSON, different bytes; regenerate it with the harness's pnpm test`);
    continue;
  }
  let before;
  try {
    before = readCommitted(file);
  } catch {
    drifted.push(`${file} (new file)`);
    continue;
  }
  const pick = PICKERS[path.basename(file)] ?? ((v) => v);
  const [committed, current] = [norm(pick(before)), norm(pick(readCurrent(file)))];
  const { expected, planned } = withPlannedVersions(committed, current);
  countPlanned(planned);
  const diffs = differences(expected, current);
  if (diffs.length === 0) continue;
  const compare = comparisonFor(file);
  const { worse, changed } = compare ? compare(expected, current, aheadBefore(file)) : { worse: diffs };
  const harmless = changed ?? (worse.length > 0 ? [] : diffs);
  if (worse.length > 0) {
    drifted.push(file);
    show(file, worse, console.error);
  }
  showHarmless(file, harmless);
}

for (const [line, files] of plannedFiles) console.log(`as planned: ${line} in ${files} result file(s)`);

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
