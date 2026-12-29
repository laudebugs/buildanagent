// Decides, for results-drift.mjs, whether a result file that changed got worse. What a run reads from the internet
// changes on its own: new releases, the upstream main branches and the live Claude docs. So for the files those reach,
// a change fails the check only when it is worse, such as a new problem in a doc block, a lost result or a new
// disagreement between the docs and the pinned package.
import path from "node:path";

// The harness whose docs are fetched on every run, because their licence keeps the mirror out of the repository. Its
// blocks are numbered in page order, so one new block renames all that follow it on the page.
const LIVE_DOCS_HARNESS = "claude-agent-sdk";

// How good a block's result is, best first. Any status or outcome not listed is a failure. That includes
// "ahead-of-release", an api-mismatch whose names upstream's main branch already has: whether it has them can change any
// day, so the two count the same.
const BEST = 0;
const WEAKER = 1;
const FAILED = 2;
const RANKS = {
  pass: BEST,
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

// The live docs may lose this share of their blocks, or of those that pass, run or use a tool, before it counts as worse.
// Fourteen nightly runs in December 2026 lost none and gained about 1% (docs/plans/ci.md §3j).
const MAX_LOST_PERCENT = 10;

/** Lists `path: before -> after` for each value that differs, so a CI log shows what changed. `at` is the path so far. */
export function differences(before, after, at = "") {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  if (before && after && typeof before === "object" && typeof after === "object") {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    return [...keys].flatMap((key) => differences(before[key], after[key], `${at}/${key}`));
  }
  const show = (value) => (value === undefined ? "(absent)" : JSON.stringify(value).slice(0, 160));
  return [`${at || "/"}: ${show(before)} -> ${show(after)}`];
}

/** A comparison's result for a file whose differences say enough: all of them, unless `worse` names what matters. */
const withDifferences = (worse, before, after) => ({
  worse,
  changed: worse.length > 0 ? [] : differences(before, after),
});

/** The comparison for a file where any change is worse. */
const anyChangeIsWorse = (before, after) => ({ worse: differences(before, after), changed: [] });

const resultOf = (block) => block.status ?? block.outcome;
const rankOf = (block) => RANKS[resultOf(block)] ?? FAILED;

/** What is wrong with a block, one text each, such as `TS2339 Property 'x' does not exist`. */
function problemsOf(block) {
  const problems = (block.errors ?? []).map((error) => `TS${error.code} ${error.message}`);
  if (block.reason) problems.push(block.reason);
  if (block.error) problems.push(String(block.error));
  problems.push(...(block.failures ?? []));
  return problems;
}

/** A block's result with its problems, such as `api-mismatch: TS2339 Property 'x' does not exist`. */
function describe(block) {
  const problems = problemsOf(block);
  return problems.length === 0 ? resultOf(block) : `${resultOf(block)}: ${problems.join("; ")}`;
}

/** Whether `after` holds nothing that `before` lacks, counting repeats. */
function isSubset(after, before) {
  const left = [...before];
  return after.every((item) => {
    const at = left.indexOf(item);
    if (at === -1) return false;
    left.splice(at, 1);
    return true;
  });
}

/** Whether a block's result got no worse: a result as good or better, without a problem it didn't have. */
function noWorse(before, after) {
  if (rankOf(after) < rankOf(before)) return true;
  if (rankOf(after) > rankOf(before)) return false;
  if (!isSubset(problemsOf(after), problemsOf(before))) return false;
  // Two results of the same rank are the same result only by name, unless errors tell what is wrong.
  return resultOf(after) === resultOf(before) || problemsOf(after).length > 0;
}

/** What the Workers of a Cloudflare doc block answered, by a name for each answer, and whether that answer is good. */
function answersOf(block) {
  const answers = new Map();
  const add = (name, value, good) => {
    if (value !== undefined && value !== null) answers.set(name, { value, good });
  };
  const goodStatus = (status) => typeof status === "number" && status < 400;
  // Only Cloudflare's harness writes a list here.
  for (const worker of Array.isArray(block.report) ? block.report : []) {
    add(`${worker.name} status`, worker.status, goodStatus(worker.status));
    add(`${worker.name} chatStatus`, worker.chatStatus, worker.chatStatus === "completed");
    add(`${worker.name} mcpInitialized`, worker.mcpInitialized, worker.mcpInitialized === true);
  }
  add("default fetch status", block.defaultFetch?.status, goodStatus(block.defaultFetch?.status));
  return answers;
}

/** The answers of a block's Workers that changed, as lines, split into those that got worse and the rest. */
function compareAnswers(before, after) {
  const now = answersOf(after);
  const worse = [];
  const changed = [];
  for (const [name, old] of answersOf(before)) {
    const answer = now.get(name);
    if (answer?.value === old.value) continue;
    const line = `${name}: ${old.value} -> ${answer ? answer.value : "(no answer)"}`;
    (answer?.good && !old.good ? changed : worse).push(line);
  }
  return { worse, changed };
}

/**
 * A line if a block called tools before and now calls none; otherwise no line. A block that calls fewer or others still
 * calls tools.
 */
function lostToolCalls(before, after) {
  if (!before.toolCalls?.length || after.toolCalls?.length) return [];
  return [`tool calls: ${before.toolCalls.join(", ")} -> none`];
}

/** Compares the blocks of docs the repository holds, where a block keeps its id as long as nobody edits the mirror. */
function compareCommittedDocs(before, after) {
  const now = new Map(after.map((block) => [block.id, block]));
  const known = new Set(before.map((block) => block.id));
  const worse = [];
  const changed = [];
  for (const old of before) {
    const block = now.get(old.id);
    if (!block) {
      worse.push(`${old.id}: ${describe(old)} -> (no longer checked)`);
      continue;
    }
    const [from, to] = [describe(old), describe(block)];
    if (from !== to) (noWorse(old, block) ? changed : worse).push(`${old.id}: ${from} -> ${to}`);
    const answers = compareAnswers(old, block);
    const lost = [...answers.worse, ...lostToolCalls(old, block)];
    worse.push(...lost.map((line) => `${old.id}: ${line}`));
    changed.push(...answers.changed.map((line) => `${old.id}: ${line}`));
    const explained = from !== to || lost.length > 0 || answers.changed.length > 0;
    if (!explained) changed.push(...differences(old, block, old.id));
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

/** How many items of `list` have each value of `keyOf(item)`. */
function countBy(list, keyOf) {
  const counts = new Map();
  for (const item of list) counts.set(keyOf(item), (counts.get(keyOf(item)) ?? 0) + 1);
  return counts;
}

/** The counts that a loss of doc blocks shows in: all of them, and those with a result worth having. */
const liveCounts = (blocks) => ({
  "doc blocks": blocks.length,
  pass: blocks.filter((block) => resultOf(block) === "pass").length,
  ran: blocks.filter((block) => resultOf(block) === "ran").length,
  "used a tool": blocks.filter((block) => block.toolResults > 0).length,
});

/** The pages where fewer blocks ran and more ended without calling the model than the committed run says. */
function pagesThatStoppedCalling(before, after) {
  const pagesWith = (blocks, result) =>
    countBy(
      blocks.filter((block) => resultOf(block) === result),
      (block) => block.page,
    );
  const [ranBefore, ranNow] = [pagesWith(before, "ran"), pagesWith(after, "ran")];
  const [quietBefore, quietNow] = [pagesWith(before, "exited-no-model-call"), pagesWith(after, "exited-no-model-call")];
  const lines = [];
  for (const [page, ran] of ranBefore) {
    const fewerRan = ran - (ranNow.get(page) ?? 0);
    const moreQuiet = (quietNow.get(page) ?? 0) - (quietBefore.get(page) ?? 0);
    const stopped = Math.min(fewerRan, moreQuiet);
    if (stopped === 1) lines.push(`${page}: 1 block no longer calls the model`);
    else if (stopped > 1) lines.push(`${page}: ${stopped} blocks no longer call the model`);
  }
  return lines;
}

/**
 * Compares the blocks of the live docs page by page, by what is wrong with them rather than by id or line. A page got
 * worse when it has a problem more often than the committed run says, or when its blocks no longer call the model. A
 * page that left is worse too if the file `coversEveryBlock` of the docs, and so is the loss of more than
 * MAX_LOST_PERCENT of the blocks.
 */
function compareLiveDocs(before, after, { coversEveryBlock }) {
  if (after.length === 0) return { worse: ["no doc block was checked"], changed: [] };
  const worse = [];
  const known = countProblems(before);
  for (const [problem, count] of countProblems(after)) {
    const more = count - (known.get(problem) ?? 0);
    if (more > 0) worse.push(more === 1 ? problem : `${problem} (${more} blocks)`);
  }
  worse.push(...pagesThatStoppedCalling(before, after));

  const changed = [];
  const pagesNow = new Set(after.map((block) => block.page));
  for (const [page, count] of countBy(before, (block) => block.page)) {
    if (pagesNow.has(page)) continue;
    const line = `${page}: no doc block left (${count} before)`;
    (coversEveryBlock ? worse : changed).push(line);
  }

  const now = liveCounts(after);
  for (const [what, old] of Object.entries(liveCounts(before))) {
    const lost = old - now[what];
    if (lost * 100 > old * MAX_LOST_PERCENT) {
      worse.push(`${what}: ${old} -> ${now[what]}, more than ${MAX_LOST_PERCENT}% fewer`);
    }
  }
  const [resultsBefore, resultsNow] = [countBy(before, resultOf), countBy(after, resultOf)];
  const counts = [...new Set([...resultsBefore.keys(), ...resultsNow.keys()])].map(
    (result) => `${result}: ${resultsBefore.get(result) ?? 0} -> ${resultsNow.get(result) ?? 0}`,
  );
  changed.push(`doc blocks: ${before.length} -> ${after.length}; ${counts.join("; ")}`);
  return { worse, changed };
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
  return withDifferences(worse, before, after);
}

/**
 * Compares mismatch-causes.json, which sorts the failing blocks by cause: a cause that covers more is worse. A block in
 * `aheadBefore`, which the committed run marks as ahead of the release, was left out of the causes. It joins them when
 * upstream's main branch drops the name again, and says nothing new.
 */
function compareCauses(before, after, aheadBefore) {
  const worse = [];
  for (const [cause, now] of Object.entries(after)) {
    const old = before[cause] ?? { errors: 0, files: [] };
    const joined = newItems(old.files, now.files);
    const added = joined.filter((file) => !aheadBefore.has(file));
    if (added.length > 0) worse.push(`${cause}: new ${added.join(", ")}`);
    else if (joined.length === 0 && now.errors > old.errors) {
      worse.push(`${cause}: ${old.errors} errors -> ${now.errors}`);
    }
  }
  return withDifferences(worse, before, after);
}

/**
 * Compares latest-releases.json. A newer release says nothing about the pinned one, but a package without a release
 * means that the registry's answer was unusable.
 */
function compareReleases(before, after) {
  const worse = [];
  for (const [name, version] of Object.entries(before.latest ?? {})) {
    if (!after.latest?.[name]) worse.push(`${name}: no release found (${version} before)`);
  }
  return withDifferences(worse, before, after);
}

/** The ids of the blocks that a committed typecheck-docs.json marks as ahead of the pinned release. */
export const aheadOfRelease = (blocks) =>
  new Set(blocks.filter((block) => block.status === "ahead-of-release").map((block) => block.id));

/**
 * Returns the comparison for `file`, such as `verify/pi/results/run-docs.json`. The comparison takes the committed
 * content, the run's, and the ids from `aheadOfRelease()`. It returns `worse`, the lines that fail the check, and
 * `changed`, the lines on changes that don't.
 */
export function comparisonFor(file) {
  const live = file.startsWith(`verify/${LIVE_DOCS_HARNESS}/`);
  switch (path.posix.basename(file)) {
    case "typecheck-docs.json":
      return live
        ? (before, after) => compareLiveDocs(before, after, { coversEveryBlock: true })
        : compareCommittedDocs;
    case "run-docs.json":
      // A run covers only complete blocks, and an edit can turn a page's last complete one into a fragment.
      return live
        ? (before, after) => compareLiveDocs(before, after, { coversEveryBlock: false })
        : compareCommittedDocs;
    case "factcheck-api.json":
      return live ? compareLiveFactcheck : anyChangeIsWorse;
    case "mismatch-causes.json":
      return compareCauses;
    case "latest-releases.json":
      return compareReleases;
    default:
      return anyChangeIsWorse;
  }
}
