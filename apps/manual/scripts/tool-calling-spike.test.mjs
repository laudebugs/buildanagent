// Tests for the runner's timeout and resume logic, for its extra models' entries, for the native bridge's option and
// for the format-by-choice cells.
// No browser runs: a promise that never settles stands in for a stalled page.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  cellsOf,
  defaultChoice,
  evaluateWithin,
  finishedKeys,
  HERMES_MODELS,
  MODELS,
  MORE_MODELS,
  NATIVE_FAMILIES,
  PageStalled,
  RESULTS,
  RESULTS_MORE,
  resolveModelSet,
  smallestFirst,
} from "./tool-calling-spike.mjs";

test("evaluateWithin rejects with PageStalled when the page never answers", async () => {
  const page = { evaluate: () => new Promise(() => {}) };
  await assert.rejects(
    () => evaluateWithin(page, () => 1, undefined, 30),
    (error) => error instanceof PageStalled && /no result after/.test(error.message),
  );
});

test("evaluateWithin returns the page's answer when it comes in time", async () => {
  const page = { evaluate: async (_fn, arg) => arg * 2 };
  assert.equal(await evaluateWithin(page, () => 0, 21, 1000), 42);
});

test("evaluateWithin passes on a page's own rejection", async () => {
  const page = { evaluate: () => Promise.reject(new Error("Target closed")) };
  await assert.rejects(() => evaluateWithin(page, () => 0, undefined, 1000), /Target closed/);
});

test("finishedKeys leaves out runs recorded as unmeasured and keeps the rest", () => {
  const dir = mkdtempSync(join(tmpdir(), "spike-test-"));
  try {
    const file = join(dir, "results.jsonl");
    const rows = [
      { key: "a|01|0", outcome: "finished" },
      { key: "a|01|1", outcome: "runtime-error", detail: "Target page, context or browser has been closed" },
      { key: "a|01|2", outcome: "runtime-error", detail: "the page closed under the run", unmeasured: true },
      { key: "a|01|3", outcome: "runtime-error", detail: "page crashed" },
      { key: "a|01|4", outcome: "finished" },
      { key: "a|01|4", outcome: "runtime-error", detail: "x", unmeasured: true },
    ];
    writeFileSync(file, `${rows.map((row) => JSON.stringify(row)).join("\n")}\nnot json\n`);
    assert.deepEqual([...finishedKeys(file)].sort(), ["a|01|0", "a|01|3"]);
    assert.deepEqual([...finishedKeys(join(dir, "missing.jsonl"))], []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the extra models match WebLLM 0.2.89's prebuilt entries and run smallest first", async () => {
  const { prebuiltAppConfig } = await import("@mlc-ai/web-llm");
  const keys = Object.keys(MORE_MODELS);
  assert.equal(keys.length, 6);
  for (const key of keys) {
    const { vramMB, webllm } = MORE_MODELS[key];
    const entry = prebuiltAppConfig.model_list.find((record) => record.model_id === webllm.id);
    assert.ok(entry, `${webllm.id} is in the prebuilt list`);
    assert.equal(entry.vram_required_MB, vramMB, `${key}'s VRAM`);
    assert.equal(entry.model.replace(/\/+$/, ""), `https://huggingface.co/mlc-ai/${webllm.id}`);
    assert.equal(
      entry.model_lib,
      `https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/${webllm.library}`,
    );
    assert.match(webllm.revision, /^[0-9a-f]{40}$/);
    assert.equal(typeof webllm.thinkingSwitch, "boolean");
  }
  const vrams = keys.map((key) => MORE_MODELS[key].vramMB);
  assert.deepEqual(
    vrams,
    [...vrams].sort((a, b) => a - b),
    "MORE_MODELS is listed smallest first",
  );
  assert.deepEqual(smallestFirst(["ministral3-3b", "4b", "lfm2.5-1.2b"]), ["4b", "lfm2.5-1.2b", "ministral3-3b"]);
});

test("WebLLM's tools parameter refuses every extra model, which is why they run on the manual bridge", async () => {
  const { functionCallingModelIds } = await import("@mlc-ai/web-llm");
  for (const { webllm } of [...Object.values(MORE_MODELS), ...Object.values(HERMES_MODELS)]) {
    assert.ok(!functionCallingModelIds.includes(webllm.id), `${webllm.id} is not in functionCallingModelIds`);
  }
});

test("resolveModelSet keeps the Qwen3 defaults, sends the extra models to the manual bridge and their own file", () => {
  assert.deepEqual(resolveModelSet(["0.6b", "1.7b", "4b"], undefined, undefined), {
    bridges: "tools,manual,transformers",
    out: RESULTS,
  });
  assert.deepEqual(resolveModelSet(["lfm2.5-1.2b", "qwen3.5-2b"], undefined, undefined), {
    bridges: "manual",
    out: RESULTS_MORE,
  });
  assert.notEqual(RESULTS, RESULTS_MORE);
  assert.throws(() => resolveModelSet(["1.7b", "lfm2.5-1.2b"], "manual", undefined), /pass --out/);
  assert.equal(resolveModelSet(["1.7b", "lfm2.5-1.2b"], "manual", "/tmp/x.jsonl").out, "/tmp/x.jsonl");
  assert.throws(() => resolveModelSet(["lfm2.5-1.2b"], "transformers", undefined), /no transformers build/);
  assert.throws(() => resolveModelSet(["ministral3-3b"], "tools", undefined), /refuses ministral3-3b/);
});

test("resolveModelSet takes --bridges native only for the checked models, and only with --out", () => {
  assert.deepEqual(Object.keys(NATIVE_FAMILIES).sort(), ["0.6b", "minicpm5-2b", "qwen3.5-2b", "smollm3-3b"]);
  for (const key of Object.keys(NATIVE_FAMILIES)) {
    assert.ok(key in MORE_MODELS || key in HERMES_MODELS || key in MODELS, `${key} is a model the runner knows`);
  }
  assert.deepEqual(resolveModelSet(["minicpm5-2b", "qwen3.5-2b"], "native", "/tmp/native.jsonl"), {
    bridges: "native",
    out: "/tmp/native.jsonl",
  });
  assert.equal(resolveModelSet(["qwen3.5-2b"], "manual,native", "/tmp/x.jsonl").bridges, "manual,native");
  assert.throws(
    () => resolveModelSet(["qwen3.5-2b", "lfm2.5-1.2b"], "native", "/tmp/x.jsonl"),
    /--bridges native speaks only qwen3\.5-2b, minicpm5-2b, smollm3-3b, 0\.6b.*not lfm2\.5-1\.2b/,
  );
  assert.throws(() => resolveModelSet(["1.7b"], "native", "/tmp/x.jsonl"), /not 1\.7b/);
  assert.throws(() => resolveModelSet(["qwen3.5-2b"], "native", undefined), /--bridges native: pass --out/);
});

test("resolveModelSet runs SmolLM3 3B on the manual and native bridges, and keeps T81a's defaults", () => {
  assert.deepEqual(resolveModelSet(["smollm3-3b", "0.6b"], "native", "/tmp/hermes.jsonl"), {
    bridges: "native",
    out: "/tmp/hermes.jsonl",
  });
  assert.deepEqual(resolveModelSet(["0.6b"], undefined, undefined), {
    bridges: "tools,manual,transformers",
    out: RESULTS,
  });
  assert.throws(() => resolveModelSet(["0.6b"], "native", undefined), /--bridges native: pass --out/);
  assert.throws(() => resolveModelSet(["smollm3-3b"], undefined, "/tmp/x.jsonl"), /pass --bridges and --out/);
  assert.throws(() => resolveModelSet(["smollm3-3b"], "manual", undefined), /pass --bridges and --out/);
  assert.throws(() => resolveModelSet(["smollm3-3b"], "tools", "/tmp/x.jsonl"), /refuses smollm3-3b/);
  assert.equal(resolveModelSet(["smollm3-3b"], "manual,native", "/tmp/x.jsonl").bridges, "manual,native");
  assert.throws(() => resolveModelSet(["smollm3-3b"], "transformers", "/tmp/x.jsonl"), /no transformers build/);
  assert.ok(!("smollm3-3b" in MORE_MODELS), "--models more stays T81f's six");
});

/** The options cellsOf() reads, as options() gives them. */
const cellOptions = (models, bridges, choice) => ({ models, bridges, choice, maxTokens: 1024, thinking: false });

test("cellsOf keeps each bridge's own cells, names and specs when --choice names none", () => {
  const cells = cellsOf(cellOptions(["qwen3.5-2b", "smollm3-3b"], ["manual", "native"], undefined));
  assert.deepEqual(
    cells.map((cell) => cell.name),
    [
      "webllm-manual/Qwen3.5-2B-q4f16_1-MLC",
      "webllm-native/Qwen3.5-2B-q4f16_1-MLC",
      "webllm-manual/SmolLM3-3B-q4f16_1-MLC",
      "webllm-native/SmolLM3-3B-q4f16_1-MLC",
    ],
  );
  assert.deepEqual(
    cells.map((cell) => [cell.format, cell.choice]),
    [
      ["envelope", "forced"],
      ["native", "lazy"],
      ["envelope", "forced"],
      ["native", "forced"],
    ],
  );
  for (const cell of cells) assert.ok(!("choice" in cell.spec), `${cell.name} sends no choice`);
  // Only SmolLM3's envelope is framed: its build's system template names a fixed reasoning mode.
  assert.deepEqual(
    cells.filter((cell) => "framing" in cell.spec).map((cell) => cell.name),
    ["webllm-manual/SmolLM3-3B-q4f16_1-MLC"],
  );
  const [tools, transformers] = cellsOf(cellOptions(["1.7b"], ["tools", "transformers"], undefined));
  assert.equal(tools.name, "webllm-tools/Qwen3-1.7B-q4f16_1-MLC");
  assert.equal(transformers.name, "transformers-tools/onnx-community/Qwen3-1.7B-ONNX");
  for (const cell of [tools, transformers]) {
    assert.ok(!("format" in cell) && !("choice" in cell), `${cell.name} has no format or choice`);
    assert.ok(!("choice" in cell.spec), `${cell.name}'s spec has no choice`);
  }
});

test("cellsOf gives each of the twelve model-cell pairs its own name, with its format and choice", () => {
  const pairs = ["forced", "lazy"].flatMap((choice) =>
    cellsOf(cellOptions(["qwen3.5-2b", "minicpm5-2b", "smollm3-3b"], ["manual", "native"], choice)),
  );
  assert.equal(new Set(pairs.map((cell) => cell.name)).size, 12);
  for (const cell of pairs) {
    const own = defaultChoice(cell.spec.bridge, cell.size);
    assert.equal(cell.format, cell.spec.bridge === "manual" ? "envelope" : "native");
    assert.equal(cell.spec.choice, cell.choice === own ? undefined : cell.choice, cell.name);
    assert.equal(cell.name.includes(`-${cell.choice}/`), cell.choice !== own, cell.name);
  }
  assert.deepEqual(
    pairs.filter((cell) => cell.choice !== defaultChoice(cell.spec.bridge, cell.size)).map((cell) => cell.name),
    [
      "webllm-native-forced/Qwen3.5-2B-q4f16_1-MLC",
      "webllm-native-forced/MiniCPM5-2B-q4f16_1-MLC",
      "webllm-manual-lazy/Qwen3.5-2B-q4f16_1-MLC",
      "webllm-manual-lazy/MiniCPM5-2B-q4f16_1-MLC",
      "webllm-manual-lazy/SmolLM3-3B-q4f16_1-MLC",
      "webllm-native-lazy/SmolLM3-3B-q4f16_1-MLC",
    ],
  );
});

test("cellsOf refuses --choice for a bridge that has no choice", () => {
  assert.throws(() => cellsOf(cellOptions(["1.7b"], ["tools"], "lazy")), /manual and native bridges only, not tools/);
});
