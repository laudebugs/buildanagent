// Decides, for results-drift.mjs, whether a result file that changed got worse. What a run reads from the internet
// changes on its own: new releases, the upstream main branches and the live Claude docs. So for the files those reach,
// a change counts as drift only when a doc block has a problem it didn't have, or the docs and the pinned package
// disagree on something new.
import path from "node:path";

// The harness whose docs are fetched on every run, because their licence keeps the mirror out of the repository. Its
// blocks are numbered in page order, so one new block renames all that follow it on the page.
const LIVE_DOCS_HARNESS = "claude-agent-sdk";

// How good a block's result is, best first. Any status or outcome not listed is a failure.
const BEST = 0;
const WEAKER = 1;
const FAILED = 2;
const RANKS = {
  pass: BEST,
  "ahead-of-release": WEAKER, // fails only on names that upstream's main branch already has
  ran: BEST,
  "ran-no-model": WEAKER,
  "ran-no-model-call": WEAKER,
  loaded: WEAKER,
  "ran-throws-as-documented": WEAKER,
};

// Results of a block that say nothing against the pinned package, so a live page may gain any number of them: the block
// works, is a fragment or an elided snippet that was never meant to compile alone, documents a removed API on a page that
// says so, needs a service the offline run lacks, or ends cleanly without calling the model.
const HARMLESS_IN_LIVE_DOCS = new Set([
  "pass",
  "fragment",
  "signature",
  "syntax",
  "documented-removed",
  "ran",
  "exited-no-model-call",
  "skipped",
]);

const resultOf = (block) => block.status ?? block.outcome;
const rankOf = (block) => RANKS[resultOf(block)] ?? FAILED;

/** A block's result with its reasons, such as `api-mismatch: TS2339 Property 'x' does not exist`. */
function describe(block) {
  const reasons = (block.errors ?? []).map((error) => `TS${error.code} ${error.message}`);
  if (block.reason) reasons.push(block.reason);
  return reasons.length === 0 ? resultOf(block) : `${resultOf(block)}: ${reasons.join("; ")}`;
}

/** Compares the blocks of docs the repository holds, where a block keeps its id as long as nobody edits the mirror. */
function compareCommittedDocs(before, after) {
  const now = new Map(after.map((block) => [block.id, block]));
  const known = new Set(before.map((block) => block.id));
  const worse = [];
  const changed = [];
  for (const old of before) {
    const block = now.get(old.id);
    const from = describe(old);
    const to = block ? describe(block) : "(no longer checked)";
    if (from === to) continue;
    const line = `${old.id}: ${from} -> ${to}`;
    const better = block !== undefined && rankOf(block) < rankOf(old);
    if (better) changed.push(line);
    else worse.push(line);
  }
  for (const block of after) {
    if (known.has(block.id)) continue;
    const line = `${block.id}: not in the committed run: ${describe(block)}`;
    if (rankOf(block) === FAILED) worse.push(line);
    else changed.push(line);
  }
  return { worse, changed };
}

/** How many blocks of each page have each problem, by a text that names both. */
function countProblems(blocks) {
  const counts = new Map();
  for (const block of blocks) {
    if (HARMLESS_IN_LIVE_DOCS.has(resultOf(block))) continue;
    const problem = `${block.page}: new ${describe(block)}`;
    counts.set(problem, (counts.get(problem) ?? 0) + 1);
  }
  return counts;
}

/**
 * Compares the blocks of the live docs page by page, by what is wrong with them rather than by id or line. A page got
 * worse when it has a problem more often than the committed run says.
 */
function compareLiveDocs(before, after) {
  if (after.length === 0) return { worse: ["no doc block was checked"], changed: [] };
  const known = countProblems(before);
  const worse = [];
  for (const [problem, count] of countProblems(after)) {
    const more = count - (known.get(problem) ?? 0);
    if (more > 0) worse.push(more === 1 ? problem : `${problem} (${more} blocks)`);
  }
  return { worse, changed: [`${before.length} doc blocks -> ${after.length}`] };
}

const newItems = (before, after) => after.filter((item) => !before.includes(item));

/** Compares factcheck-api.json for the live docs: a longer list of disagreements, or another package, is worse. */
function compareLiveFactcheck(before, after) {
  const worse = [];
  if (before.package !== after.package) worse.push(`package: ${before.package} -> ${after.package}`);
  for (const name of new Set([...Object.keys(before.checks), ...Object.keys(after.checks)])) {
    const [old, now] = [before.checks[name], after.checks[name]];
    if (!old || !now) {
      worse.push(`${name}: the check was ${old ? "removed" : "added"}`);
      continue;
    }
    if (old.actual !== now.actual) worse.push(`${name}: actual: ${old.actual} -> ${now.actual}`);
    for (const list of ["undocumented", "notInPackage"]) {
      const added = newItems(old[list], now[list]);
      if (added.length > 0) worse.push(`${name}: ${list}: new ${added.join(", ")}`);
    }
  }
  return { worse };
}

/** Compares mismatch-causes.json, which sorts the failing blocks by cause: a cause that covers more is worse. */
function compareCauses(before, after) {
  const worse = [];
  for (const [cause, now] of Object.entries(after)) {
    const old = before[cause] ?? { errors: 0, files: [] };
    const added = newItems(old.files, now.files);
    if (added.length > 0) worse.push(`${cause}: new ${added.join(", ")}`);
    else if (now.errors > old.errors) worse.push(`${cause}: ${old.errors} errors -> ${now.errors}`);
  }
  return { worse };
}

// The upstream packages' newest releases, which say nothing about the pinned ones.
const compareReleases = () => ({ worse: [] });

/**
 * Returns the comparison for `file`, such as `verify/pi/results/run-docs.json`, or undefined when any change to it is
 * drift. The comparison takes the committed content and the run's, and returns `worse`, the lines that fail the check,
 * and, where a plain list of differences would mislead, `changed`, lines on the changes that don't.
 */
export function comparisonFor(file) {
  const live = file.startsWith(`verify/${LIVE_DOCS_HARNESS}/`);
  switch (path.posix.basename(file)) {
    case "typecheck-docs.json":
    case "run-docs.json":
      return live ? compareLiveDocs : compareCommittedDocs;
    case "factcheck-api.json":
      return live ? compareLiveFactcheck : undefined;
    case "mismatch-causes.json":
      return compareCauses;
    case "latest-releases.json":
      return compareReleases;
    default:
      return undefined;
  }
}
