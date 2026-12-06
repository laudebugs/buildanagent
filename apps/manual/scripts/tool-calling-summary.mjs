// Summarises the T81a tool-calling spike's results (scripts/tool-calling-spike.mjs) and applies the go/no-go rule the
// owner confirmed on 2026-11-29; for T81f's results file it applies the same rule to each model on its own. It prints
// one table row per model and bridge: the runs measured, the runs that finished and their share, the failure modes, the
// median time per run and the runs not measured. A run that answers without calling a tool fails, as "no-tool-call".
// Under the table it lists each model that did not load. Only a file that holds a Qwen3 size also gets the Qwen3
// verdicts and the picker's outcome.
//
// A run not measured is one recorded as a runtime error because the page, its context or the browser had already
// closed: the model never got to answer it. The runner marks such a row `unmeasured: true`; rows written before that
// field existed are found by Playwright's error text instead. Such a row says nothing about the model, so the share
// leaves it out and the table counts it apart. The runner reruns these runs on resume.
//
// The rule: a model passes with a bridge when at least 80% of its runs finish, and passes when it passes with either
// WebLLM bridge. If Qwen3 0.6B passes, the picker offers all three models; if not but 1.7B or 4B passes, only the
// larger ones that pass; if none passes, the playground keeps the scripted model. Transformers.js is the second
// runtime the rule names but does not judge, so its rows are printed and marked as outside the verdict.
//
// Usage: node apps/manual/scripts/tool-calling-summary.mjs [results.jsonl]
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defaultChoice } from "./lib/tool-calling-choices.mjs";

const DEFAULT_RESULTS = fileURLToPath(
  new URL("../../../docs/research/book/tool-calling-spike-run/results.jsonl", import.meta.url),
);
const THRESHOLD = 0.8;
const SIZES = ["0.6b", "1.7b", "4b"];
const RUNS_PER_LISTING = 5;

/** Playwright's message when the page, its context or the browser closed under a call. */
const CLOSED = /Target page, context or browser has been closed|Target closed|Browser has been closed/;

/**
 * Whether a record is a run the model never got to answer, because the page or the browser had already closed. The
 * runner writes `unmeasured: true` on such rows; the rows committed before that field existed carry only Playwright's
 * English error text, so the text match stays as a fallback for them.
 */
export function notMeasured(record) {
  if (record.unmeasured === true) return true;
  return record.outcome === "runtime-error" && CLOSED.test(record.detail ?? "");
}

// The gate's text for a call it refused, as classify.ts reads it.
const DENIED = /^Tool call ".*" was (denied|approved, but current policy now denies it)/;

/**
 * Whether a finished run included a call the example's own gate denied. The owner ruled on 2026-11-29 that such a
 * call is not a failure; the strict count, which fails these runs too, is printed beside the share.
 */
export function finishedWithDenial(record) {
  if (record.outcome !== "finished") return false;
  return (record.loops ?? []).some((loop) =>
    (loop.toolResults ?? []).some((result) => result.isError && DENIED.test(result.text)),
  );
}

/** The records of a results file, the last one for each key, so a rerun of a run replaces it. */
export function readResults(text) {
  const byKey = new Map();
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const record = JSON.parse(line);
    byKey.set(record.key, record);
  }
  return [...byKey.values()];
}

const median = (values) => {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** One row per cell: its runs measured, finished runs, failure modes, median time and runs not measured. */
export function summarise(records) {
  const cells = new Map();
  for (const record of records) {
    if (record.cell === undefined || record.outcome === "load-error") continue;
    // A choice other than the bridge's own for the model gets its own row, as the runner names its cell; a line that
    // records the bridge's own choice and one written before choices were recorded fall in the same row.
    const { choice } = record.cell;
    const otherChoice = choice !== undefined && choice !== defaultChoice(record.cell.bridge, record.cell.size);
    const choiceSuffix = otherChoice ? `-${choice}` : "";
    const name = `${record.cell.runtime}-${record.cell.bridge}${choiceSuffix}`;
    const key = `${record.cell.size}|${name}`;
    const cell = cells.get(key) ?? {
      size: record.cell.size,
      model: record.cell.model,
      bridge: name,
      runs: 0,
      unmeasured: 0,
      finished: 0,
      denied: 0,
      modes: {},
      times: [],
      listings: new Set(),
    };
    cell.listings.add(record.listing);
    cells.set(key, cell);
    if (notMeasured(record)) {
      cell.unmeasured += 1;
      continue;
    }
    cell.runs += 1;
    if (record.outcome === "finished") {
      cell.finished += 1;
      if (finishedWithDenial(record)) cell.denied += 1;
    } else {
      cell.modes[record.outcome] = (cell.modes[record.outcome] ?? 0) + 1;
    }
    if (typeof record.durationMs === "number") cell.times.push(record.durationMs);
  }
  return [...cells.values()]
    .map((cell) => ({
      ...cell,
      listings: cell.listings.size,
      share: cell.runs === 0 ? 0 : cell.finished / cell.runs,
      medianMs: median(cell.times),
    }))
    .sort((a, b) => sizeRank(a.size) - sizeRank(b.size) || a.bridge.localeCompare(b.bridge));
}

/** A row's place in the table: T81a's Qwen3 sizes in order, then every other model in the file's order. */
const sizeRank = (size) => {
  const index = SIZES.indexOf(size);
  return index === -1 ? SIZES.length : index;
};

/** Whether a row ran on WebLLM, whose bridges the rule judges; Transformers.js rows are reported only. */
const onWebllm = (row) => row.bridge.startsWith("webllm-");

/** Whether a row holds every run its listings call for. */
const hasAllRuns = (row) => row.runs >= row.listings * RUNS_PER_LISTING;

/** The rule's verdict for each size and the picker's outcome, from the WebLLM rows only. */
export function verdict(rows) {
  const passes = Object.fromEntries(
    SIZES.map((size) => [size, rows.some((row) => row.size === size && onWebllm(row) && row.share >= THRESHOLD)]),
  );
  const measured = SIZES.filter((size) => rows.some((row) => row.size === size && onWebllm(row)));
  let outcome;
  if (passes["0.6b"]) outcome = "all three models";
  else {
    const larger = ["1.7b", "4b"].filter((size) => passes[size]);
    outcome =
      larger.length > 0
        ? `the larger ones only: Qwen3 ${larger.map((size) => size.toUpperCase()).join(" and ")}`
        : "the scripted model only";
  }
  return { passes, measured, outcome };
}

/**
 * T81f's verdict for each model outside T81a's Qwen3 sizes, under the same rule: a model passes when at least 80% of
 * its WebLLM runs finish. The picker's outcome is the owner's to decide from these, so none is derived here.
 */
export function otherVerdicts(rows) {
  return rows
    .filter((row) => !SIZES.includes(row.size) && onWebllm(row))
    .map((row) => ({
      model: row.model,
      bridge: row.bridge,
      passes: row.share >= THRESHOLD,
      allRuns: hasAllRuns(row),
    }));
}

const pad = (text, width) => String(text).padEnd(width);

function print(rows) {
  const header = ["model", "bridge", "listings", "runs", "finished", "share", "median s", "unmeasured", "failures"];
  const widths = [46, 21, 9, 6, 9, 7, 9, 11, 0];
  console.log(header.map((cell, index) => pad(cell, widths[index])).join(""));
  for (const row of rows) {
    const modes = Object.entries(row.modes)
      .sort(([, a], [, b]) => b - a)
      .map(([mode, count]) => `${mode} ${count}`)
      .join(", ");
    const cells = [
      row.model,
      row.bridge + (onWebllm(row) ? "" : " *"),
      row.listings,
      row.runs,
      row.finished,
      `${Math.round(row.share * 100)}%`,
      row.medianMs === undefined ? "-" : (row.medianMs / 1000).toFixed(1),
      row.unmeasured,
      modes || "-",
    ];
    console.log(cells.map((cell, index) => pad(cell, widths[index])).join(""));
  }
  console.log("* Transformers.js, the second runtime: reported, but outside the rule's verdict.");
  console.log("runs: the runs measured. unmeasured: runs the page or the browser closed before the model answered.");
  for (const row of rows.filter((r) => r.denied > 0)) {
    const strict = row.finished - row.denied;
    console.log(
      `${row.model} ${row.bridge}: strictly ${strict}/${row.runs} (${Math.round((strict / row.runs) * 100)}%), counting as failures the ${row.denied === 1 ? "finished run" : `${row.denied} finished runs`} with a call the gate denied.`,
    );
  }
  for (const row of rows.filter((r) => r.unmeasured > 0)) {
    console.log(`${row.model} ${row.bridge}: ${row.runs} runs measured, ${row.unmeasured} not measured.`);
  }
}

/**
 * The verdict lines under the table: one for each model outside the Qwen3 sizes, one for each model that did not
 * load, then, only when the file holds a Qwen3 size, the Qwen3 verdicts and the picker's outcome.
 */
export function verdictLines(records, rows) {
  const lines = [];
  for (const other of otherVerdicts(rows)) {
    const state = other.passes ? "passes" : "fails";
    const note = other.allRuns ? "" : " (incomplete, so provisional)";
    lines.push(
      `${other.model}: ${state} with ${other.bridge}${note} (the rule: at least ${THRESHOLD * 100}% of runs finish)`,
    );
  }
  for (const record of records.filter((r) => r.outcome === "load-error")) {
    lines.push(`A model did not load: ${record.key}: ${record.detail}`);
  }
  // A file of T81f's models alone, even one whose every model failed to load, has no Qwen3 verdict to print.
  if (!records.some((record) => SIZES.includes(record.cell?.size))) return lines;
  const result = verdict(rows);
  for (const size of SIZES) {
    const state = !result.measured.includes(size) ? "not measured" : result.passes[size] ? "passes" : "fails";
    lines.push(
      `Qwen3 ${size.toUpperCase()}: ${state} (at least ${THRESHOLD * 100}% of runs finished with a WebLLM bridge)`,
    );
  }
  const short = rows.filter((row) => onWebllm(row) && !hasAllRuns(row));
  if (short.length > 0 || result.measured.length < SIZES.length) {
    lines.push("Warning: the measurement is incomplete, so the outcome below is provisional.");
  }
  lines.push(`Outcome for the picker: ${result.outcome}.`);
  return lines;
}

function main() {
  const file = process.argv[2] ?? DEFAULT_RESULTS;
  if (!existsSync(file)) throw new Error(`no results file at ${file}`);
  const records = readResults(readFileSync(file, "utf8"));
  const rows = summarise(records);
  print(rows);
  console.log("");
  for (const line of verdictLines(records, rows)) console.log(line);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
