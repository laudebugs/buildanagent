// Summarises the T81a tool-calling spike's results (scripts/tool-calling-spike.mjs) and applies the go/no-go rule the
// owner confirmed on 2026-11-29. It prints one table row per model and bridge: the runs, the runs that finished and
// their share, the failure modes and the median time per run, plus how many finished runs never called a tool, which
// the rule counts as finished.
//
// The rule: a model passes with a bridge when at least 80% of its runs finish, and passes when it passes with either
// WebLLM bridge. If Qwen3 0.6B passes, the picker offers all three models; if not but 1.7B or 4B passes, only the
// larger ones that pass; if none passes, the playground keeps the scripted model. Transformers.js is the second
// runtime the rule names but does not judge, so its rows are printed and marked as outside the verdict.
//
// Usage: node apps/manual/scripts/tool-calling-summary.mjs [results.jsonl]
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DEFAULT_RESULTS =
  "/private/tmp/claude-501/-Users-laudebugs-git-buildanagent-git/cd60819d-5feb-4bd6-a6ab-ea84817b94bb/scratchpad/tool-calling/results.jsonl";
const THRESHOLD = 0.8;
const SIZES = ["0.6b", "1.7b", "4b"];
const RUNS_PER_LISTING = 5;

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

/** One row per cell: its runs, finished runs, failure modes and median time. */
export function summarise(records) {
  const cells = new Map();
  for (const record of records) {
    if (record.cell === undefined || record.outcome === "load-error") continue;
    const name = `${record.cell.runtime}-${record.cell.bridge}`;
    const key = `${record.cell.size}|${name}`;
    const cell = cells.get(key) ?? {
      size: record.cell.size,
      model: record.cell.model,
      bridge: name,
      runs: 0,
      finished: 0,
      finishedWithoutTools: 0,
      modes: {},
      times: [],
      listings: new Set(),
    };
    cell.runs += 1;
    cell.listings.add(record.listing);
    if (record.outcome === "finished") {
      cell.finished += 1;
      if ((record.toolCalls ?? 0) === 0) cell.finishedWithoutTools += 1;
    } else {
      cell.modes[record.outcome] = (cell.modes[record.outcome] ?? 0) + 1;
    }
    if (typeof record.durationMs === "number") cell.times.push(record.durationMs);
    cells.set(key, cell);
  }
  return [...cells.values()]
    .map((cell) => ({
      ...cell,
      listings: cell.listings.size,
      share: cell.runs === 0 ? 0 : cell.finished / cell.runs,
      // The share that finished after calling at least one tool, which the rule does not require.
      shareWithTools: cell.runs === 0 ? 0 : (cell.finished - cell.finishedWithoutTools) / cell.runs,
      medianMs: median(cell.times),
    }))
    .sort((a, b) => SIZES.indexOf(a.size) - SIZES.indexOf(b.size) || a.bridge.localeCompare(b.bridge));
}

/** The rule's verdict for each size and the picker's outcome, from the WebLLM rows only. */
export function verdict(rows) {
  const passes = Object.fromEntries(
    SIZES.map((size) => [
      size,
      rows.some((row) => row.size === size && row.bridge.startsWith("webllm-") && row.share >= THRESHOLD),
    ]),
  );
  const measured = SIZES.filter((size) => rows.some((row) => row.size === size && row.bridge.startsWith("webllm-")));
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

const pad = (text, width) => String(text).padEnd(width);

function print(rows) {
  const header = ["model", "bridge", "listings", "runs", "finished", "share", "no tool call", "with tool", "median s"];
  const widths = [32, 21, 9, 6, 9, 7, 13, 10, 9, 0];
  header.push("failures");
  console.log(header.map((cell, index) => pad(cell, widths[index])).join(""));
  for (const row of rows) {
    const modes = Object.entries(row.modes)
      .sort(([, a], [, b]) => b - a)
      .map(([mode, count]) => `${mode} ${count}`)
      .join(", ");
    const cells = [
      row.model,
      row.bridge + (row.bridge.startsWith("webllm-") ? "" : " *"),
      row.listings,
      row.runs,
      row.finished,
      `${Math.round(row.share * 100)}%`,
      row.finishedWithoutTools,
      `${Math.round(row.shareWithTools * 100)}%`,
      row.medianMs === undefined ? "-" : (row.medianMs / 1000).toFixed(1),
      modes || "-",
    ];
    console.log(cells.map((cell, index) => pad(cell, widths[index])).join(""));
  }
  console.log("* Transformers.js, the second runtime: reported, but outside the rule's verdict.");
  console.log(
    '"no tool call" counts finished runs in which the model answered without calling a tool; "with tool" is the share',
  );
  console.log("of runs that finished after at least one tool call, which the rule as written does not require.");
}

function main() {
  const file = process.argv[2] ?? DEFAULT_RESULTS;
  if (!existsSync(file)) throw new Error(`no results file at ${file}`);
  const records = readResults(readFileSync(file, "utf8"));
  const rows = summarise(records);
  print(rows);
  const result = verdict(rows);
  console.log("");
  for (const size of SIZES) {
    const state = !result.measured.includes(size) ? "not measured" : result.passes[size] ? "passes" : "fails";
    console.log(
      `Qwen3 ${size.toUpperCase()}: ${state} (at least ${THRESHOLD * 100}% of runs finished with a WebLLM bridge)`,
    );
  }
  const short = rows.filter((row) => row.bridge.startsWith("webllm-") && row.runs < row.listings * RUNS_PER_LISTING);
  if (short.length > 0 || result.measured.length < SIZES.length) {
    console.log("Warning: the measurement is incomplete, so the outcome below is provisional.");
  }
  console.log(`Outcome for the picker: ${result.outcome}.`);
  for (const record of records.filter((r) => r.outcome === "load-error")) {
    console.log(`A model did not load: ${record.key}: ${record.detail}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
