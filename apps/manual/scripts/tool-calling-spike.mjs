// The T81a tool-calling spike's runner: it measures whether Qwen3 0.6B, 1.7B and 4B finish the book's tool loops in a
// browser, T81f's six other WebLLM models (MORE_MODELS) through the manual bridge, and the models in NATIVE_FAMILIES,
// SmolLM3 3B (HERMES_MODELS) and Qwen3 0.6B among them, through the native bridge. It builds the harness
// (spikes/tool-calling/build.ts) into the scratch directory, serves it on a loopback port, and drives a headed Chrome
// with WebGPU through Playwright. For each cell, a runtime, a bridge and a model, it loads the model once and runs
// every listing the given number of times, appending one JSON line per run to the results file as soon as the run ends.
// A run already in the file is skipped, so an interrupted measurement resumes where it stopped.
// scripts/tool-calling-summary.mjs reads the file and applies the go/no-go rule.
//
// The models download from Hugging Face into the browser's cache. The Chrome profile is persistent and the port is
// fixed, because the Cache API keeps its entries per origin: a later run on the same port reuses the download. No key
// or secret is passed anywhere: Chrome inherits only an allowlisted environment, and the models are public.
//
// The measurement needs a GPU, so it is run by hand and stays out of CI by design.
//
// Usage: node apps/manual/scripts/tool-calling-spike.mjs [options]
//   --models 0.6b,1.7b,4b         the models to run: T81a's Qwen3 sizes (the default), or T81f's by key
//                                 (lfm2.5-1.2b, minicpm5-2b, ... in MORE_MODELS), or `more` for all of T81f's,
//                                 smallest first, or smollm3-3b (HERMES_MODELS), which needs --bridges manual or
//                                 native and --out; on the manual bridge its prompt is framed as its template frames
//                                 one (`framing` in engines.ts)
//   --bridges tools,manual,transformers
//                                 WebLLM's tools parameter, the manual JSON-mode bridge, and Transformers.js's tools
//                                 (default: all three for the Qwen3 sizes, manual for T81f's models); `native`, the
//                                 bridge that speaks the model's own tool-call format (spikes/tool-calling/
//                                 native-bridge.ts), takes only qwen3.5-2b, minicpm5-2b, smollm3-3b and 0.6b
//                                 (NATIVE_FAMILIES) and needs --out
//   --choice forced|lazy          the reply's choice on the manual and native bridges, for the format-by-choice
//                                 cells (default: each bridge's own, defaultChoice()): forced, calls only or an
//                                 answer that never opens a call; lazy, free text until a call opens, then the call
//   --runs 5                      runs per listing in each cell
//   --listings all                listing names or name prefixes, comma-separated, such as 03,05-order (default: all)
//   --out <file>                  the results file (default: docs/research/book/tool-calling-spike-run/results.jsonl
//                                 for the Qwen3 sizes, results-more-models.jsonl beside it for T81f's models)
//   --timeout 300                 seconds a run may take before it counts as a timeout
//   --playwright <path>           a playwright-core folder, when the workspace has no Playwright (or PLAYWRIGHT_CORE)
//   --max-tokens 1024             the most output tokens one model answer may use
//   --thinking off                Qwen3's thinking mode where a bridge leaves it to the model (on or off)
//   --profile <dir>               the persistent Chrome profile (default: ~/Library/Caches/buildanagent-tool-calling/chrome-profile)
//   --port 47181                  the loopback port the harness is served on
//   --headless                    run Chrome headless; WebGPU may then have no adapter
//   --dry-run                     build the harness and print each cell's pinned model and pending runs, then stop:
//                                 no Chrome starts and no model downloads
//   --min-free-gb 3               stop before a run when macOS has less memory than this free to give
//   --max-swap-gb 1               stop before a run when swap has grown by more than this since the start
//
// The memory guard. The first full run, on 2026-11-29, ran a 16 GB M1 Pro out of memory: the kernel's watchdog
// restarted the machine, with swap and the memory compressor full and Chrome among the busiest tasks. Each cell
// now gets a fresh Chrome, closed when the cell ends so its GPU and WebAssembly memory goes back to macOS, and
// before every model load and every run the runner reads macOS's free memory (memory_pressure) and the swap in use.
// When free memory falls below --min-free-gb, or swap grows past --max-swap-gb, it stops cleanly; the results file
// keeps every run so far, and the same command resumes from there.
//
// The Node-side timeout. The page's own timer cannot fire while the page or its GPU is stalled, and one run on
// 2026-11-29 stalled for 20 minutes that way. So the runner also gives each run --timeout plus a minute: when no result
// has come back by then, it closes this Chrome, records the run as a `timeout` that says the page stopped responding,
// and opens a fresh Chrome with the model for the next run. A run whose page or browser closed under it for any other
// reason is recorded with `unmeasured: true`, which the summary counts apart: the runner reopens Chrome and goes on,
// and a later resume runs it again. A page that crashed under a run is a failure of that run: it is recorded as a
// `runtime-error` that says the page crashed, and the runner reopens Chrome.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { browserEnv, loadPlaywright, nearestBin, serveDir } from "./lib/browser-check.mjs";
import { notMeasured } from "./tool-calling-summary.mjs";

const MANUAL = fileURLToPath(new URL("..", import.meta.url));
const REPO = fileURLToPath(new URL("../../..", import.meta.url));
/** Where the harness page is built: a throwaway folder, rebuilt on every run. */
const SCRATCH = process.env.TOOL_SPIKE_SCRATCH ?? join(tmpdir(), "buildanagent-tool-calling");
/** The results the report reads, kept in the repository so that a restart cannot wipe them. */
export const RESULTS = fileURLToPath(
  new URL("../../../docs/research/book/tool-calling-spike-run/results.jsonl", import.meta.url),
);
/**
 * The Chrome profile, which caches about 8 GB of model weights, kept where a restart leaves it (a first run on
 * 2026-11-29 kept it under /tmp, and the restart after the crash below wiped it).
 */
const PROFILE = join(homedir(), "Library", "Caches", "buildanagent-tool-calling", "chrome-profile");

/**
 * The models, with the Hugging Face commit each loads from, read from the Hugging Face API on 2026-11-29. WebLLM's
 * prebuilt entries name `resolve/main`; the spike pins the commit so every run reads the same weights.
 */
export const MODELS = {
  "0.6b": {
    webllm: { id: "Qwen3-0.6B-q4f16_1-MLC", revision: "8c14ce481d4c692769976ad52afea453a102df19" },
    transformers: { id: "onnx-community/Qwen3-0.6B-ONNX", revision: "79346d370dfae34801d26993fda9ae2372900fd0" },
  },
  "1.7b": {
    webllm: { id: "Qwen3-1.7B-q4f16_1-MLC", revision: "80b3abcec6c3b3f5355dc0cc99cc4fb578f192bc" },
    transformers: { id: "onnx-community/Qwen3-1.7B-ONNX", revision: "3231b522c6e703b2f9b3cd8ea27426a1289a02f2" },
  },
  "4b": {
    webllm: { id: "Qwen3-4B-q4f16_1-MLC", revision: "a5c9fab855e3ccbdfed2e7e69683d75f30332161" },
    transformers: { id: "onnx-community/Qwen3-4B-ONNX", revision: "ca652ef636e8b121ff4a1607c37ab578cb866987" },
  },
};

/**
 * The commit of mlc-ai/binary-mlc-llm-libs that T81f's models load their compiled libraries from: "[WASM] Add
 * MiniCPM5, SmolLM3 and LFM2.5 variants for WebLLM (#167)", main as of 2026-11-29. The playground's LIBRARY_COMMIT,
 * 146ed9cd, predates the MiniCPM5 and LFM2.5 libraries, so it cannot serve every model here.
 */
export const MORE_LIBRARY_COMMIT = "5b7251f3bdce957be2a7bf73a6f6c560d9874df4";

/**
 * T81f's models, in the order they run: by `vram_required_MB` in WebLLM 0.2.89's prebuilt entry, smallest first. Each
 * pins its mlc-ai repository's commit, read from the Hugging Face API on 2026-11-29, and its library's path under
 * MORE_LIBRARY_COMMIT. `thinkingSwitch` says whether the model's chat template has Qwen3's `enable_thinking` switch,
 * read from its tokenizer_config.json or chat_template.jinja. The manual bridge turns thinking off only for those, as
 * it does for Qwen3 (manual-bridge.ts). None has a Transformers.js entry, and none is in web-llm 0.2.89's
 * `functionCallingModelIds`, so WebLLM's `tools` parameter refuses them all. They run only through the manual bridge.
 */
export const MORE_MODELS = {
  "lfm2.5-1.2b": {
    vramMB: 1001.09,
    webllm: {
      id: "LFM2.5-1.2B-Instruct-q4f16_1-MLC",
      revision: "5ee9872852480fda71940dbc384ef11bd48347d1",
      library: "v0_2_87/base/LFM2.5-1.2B-Instruct-q4f16_1_cs1k-webgpu.wasm",
      thinkingSwitch: false,
    },
  },
  "minicpm5-2b": {
    vramMB: 1586.33,
    webllm: {
      id: "MiniCPM5-2B-q4f16_1-MLC",
      revision: "dde85332796a9d8c050290f0b3aae524159a3bb4",
      library: "v0_2_87/base/MiniCPM5-2B-q4f16_1_cs1k-webgpu.wasm",
      thinkingSwitch: true,
    },
  },
  "qwen3.5-0.8b": {
    vramMB: 1629.49,
    webllm: {
      id: "Qwen3.5-0.8B-q4f16_1-MLC",
      revision: "0ec138972555613c1d7812a821778ad0398c8790",
      library: "v0_2_87/base/Qwen3.5-0.8B-q4f16_1_cs1k-webgpu.wasm",
      thinkingSwitch: true,
    },
  },
  "smollm2-1.7b": {
    vramMB: 1774.19,
    webllm: {
      id: "SmolLM2-1.7B-Instruct-q4f16_1-MLC",
      revision: "84f57f8580a9d8d623266b600ad4273bb9fd84c1",
      library: "v0_2_87/base/SmolLM2-1.7B-Instruct-q4f16_1_cs1k-webgpu.wasm",
      thinkingSwitch: false,
    },
  },
  "qwen3.5-2b": {
    vramMB: 2245.44,
    webllm: {
      id: "Qwen3.5-2B-q4f16_1-MLC",
      revision: "dd74e9c8a20c4546df85c844103bff87b6dcacad",
      library: "v0_2_87/base/Qwen3.5-2B-q4f16_1_cs1k-webgpu.wasm",
      thinkingSwitch: true,
    },
  },
  "ministral3-3b": {
    vramMB: 2863.69,
    webllm: {
      id: "Ministral-3-3B-Instruct-2512-BF16-q4f16_1-MLC",
      revision: "eebad8da4ac64947d8dc9507007fc0279bf52454",
      library: "v0_2_87/base/Ministral-3-3B-Instruct-2512-BF16-q4f16_1_cs1k-webgpu.wasm",
      thinkingSwitch: false,
    },
  },
};

/**
 * SmolLM3 3B, T81i's model for the native bridge's Hermes format, beside T81a's Qwen3 0.6B. Its entry has MORE_MODELS'
 * shape and was pinned on 2026-11-29: `vramMB` is WebLLM 0.2.89's `vram_required_MB`, and its library is at
 * MORE_LIBRARY_COMMIT. Its chat template reads `enable_thinking`. It stays out of MORE_MODELS, so `--models more`
 * stays T81f's six; it has no Transformers.js entry and is not in `functionCallingModelIds`.
 */
export const HERMES_MODELS = {
  "smollm3-3b": {
    vramMB: 2053.32,
    webllm: {
      id: "SmolLM3-3B-q4f16_1-MLC",
      revision: "f7d3b5969099d8b4ed0f8c9fc5fb2fc71ad00df0",
      library: "v0_2_87/base/SmolLM3-3B-q4f16_1_cs1k-webgpu.wasm",
      thinkingSwitch: true,
    },
  },
};

/**
 * The models the native bridge speaks to, with their tool-call family: the ones whose official chat templates
 * test/native-formats.test.ts renders and compares with the bridge's prompt, at the revisions in
 * spikes/tool-calling/native-formats/pins.json. The runner runs under plain Node and cannot import native-cases.ts's
 * NATIVE_MODELS, so test/native-formats.test.ts checks that NATIVE_FAMILIES and NATIVE_MODELS agree.
 */
export const NATIVE_FAMILIES = {
  "qwen3.5-2b": "qwen3.5",
  "minicpm5-2b": "minicpm5",
  "smollm3-3b": "smollm3",
  "0.6b": "qwen3",
};

/**
 * The choice each native family's reply is held to when --choice names none, as native-bridge.ts's nativeChoice() gives
 * it; test/native-formats.test.ts checks that the two agree.
 */
export const NATIVE_CHOICES = { "qwen3.5": "lazy", minicpm5: "lazy", qwen3: "forced", smollm3: "forced" };

/** The formats the manual and native bridges speak, as a results line names them. */
const FORMATS = { manual: "envelope", native: "native" };

/** The choice a bridge holds a model's reply to by default: the manual bridge forces it, the native one by family. */
export function defaultChoice(bridge, size) {
  return bridge === "native" ? NATIVE_CHOICES[NATIVE_FAMILIES[size]] : "forced";
}

/** The models that are not T81a's Qwen3 sizes, with their libraries pinned. */
const PINNED_MODELS = { ...MORE_MODELS, ...HERMES_MODELS };

/** Every model the runner knows: T81a's Qwen3 sizes, then T81f's and T81i's. */
const ALL_MODELS = {
  ...MODELS,
  ...Object.fromEntries(
    Object.entries(PINNED_MODELS).map(([key, model]) => [
      key,
      { webllm: { ...model.webllm, libraryCommit: MORE_LIBRARY_COMMIT } },
    ]),
  ),
};

/** T81f's results file, kept apart from T81a's, which stays as that measurement left it. */
export const RESULTS_MORE = fileURLToPath(
  new URL("../../../docs/research/book/tool-calling-spike-run/results-more-models.jsonl", import.meta.url),
);

/**
 * Roughly what each size takes in memory once loaded at q4f16, weights and a 4,096-token cache together, from the
 * builds' own sizes. Before loading a model the runner wants this much free plus --min-free-gb, so that loading the
 * model cannot itself push the machine into swap.
 */
const LOADED_GB = {
  "0.6b": 1,
  "1.7b": 2,
  "4b": 4,
  // T81f's and T81i's models: WebLLM's own vram_required_MB, which counts the weights and the 4,096-token cache,
  // rounded up.
  ...Object.fromEntries(Object.entries(PINNED_MODELS).map(([key, model]) => [key, Math.ceil(model.vramMB / 1024)])),
};

/** Each bridge name the runner takes, as the runtime and bridge the harness loads. */
const BRIDGES = {
  tools: { runtime: "webllm", bridge: "tools" },
  manual: { runtime: "webllm", bridge: "manual" },
  native: { runtime: "webllm", bridge: "native" },
  transformers: { runtime: "transformers", bridge: "tools" },
};

/** How long past --timeout the runner waits for a run's result before it decides the page stopped responding. */
const GRACE_MS = 60_000;

/**
 * The only variables Chrome and the build inherit: no provider key or other secret passes through, and HOME is a
 * fresh temporary folder. The Chrome profile, which holds the model cache, is passed to Chrome explicitly.
 */
let childHome;
const childEnv = () => {
  childHome ??= mkdtempSync(join(tmpdir(), "tool-spike-home-"));
  return { ...browserEnv, HOME: childHome, TMPDIR: tmpdir() };
};

/** The models in run order: T81a's in the order given, then T81f's by their WebLLM VRAM, smallest first. */
export function smallestFirst(models) {
  const more = models.filter((key) => key in MORE_MODELS);
  more.sort((a, b) => MORE_MODELS[a].vramMB - MORE_MODELS[b].vramMB);
  return [...models.filter((key) => !(key in MORE_MODELS)), ...more];
}

/**
 * The default bridges and results file for a set of models. T81a's Qwen3 sizes default to every bridge and to T81a's
 * file; T81f's models default to the manual bridge, the only one they can run, and to T81f's file. A set that mixes
 * the two needs --out, so neither measurement's file takes the other's runs by accident, and a bridge a model has no
 * runtime for is refused. The native bridge takes only the models in NATIVE_FAMILIES, and it needs --out, so its runs
 * never land in T81a's or T81f's file. T81i's HERMES_MODELS have no default bridge or file, so a set holding one
 * needs --bridges and --out.
 */
export function resolveModelSet(models, bridges, out) {
  const hermes = models.filter((key) => key in HERMES_MODELS);
  if (hermes.length > 0 && (bridges === undefined || out === undefined)) {
    throw new Error(`--models ${hermes.join(", ")} has no default bridge or file: pass --bridges and --out`);
  }
  const more = models.filter((key) => key in MORE_MODELS);
  if (more.length > 0 && more.length < models.length && out === undefined) {
    throw new Error("--models mixes T81a's Qwen3 sizes with T81f's models: pass --out to name the results file");
  }
  const onlyMore = more.length === models.length;
  const chosen = bridges ?? (onlyMore ? "manual" : "tools,manual,transformers");
  for (const name of chosen.split(",").map((item) => item.trim().toLowerCase())) {
    const runtime = BRIDGES[name]?.runtime;
    const missing = models.filter((key) => runtime !== undefined && ALL_MODELS[key][runtime] === undefined);
    if (missing.length > 0) throw new Error(`--bridges ${name} has no ${runtime} build for ${missing.join(", ")}`);
    if (name === "native") {
      const other = models.filter((key) => !(key in NATIVE_FAMILIES));
      if (other.length > 0) {
        throw new Error(
          `--bridges native speaks only ${Object.keys(NATIVE_FAMILIES).join(", ")}, whose templates the offline ` +
            `test checks; not ${other.join(", ")}`,
        );
      }
      if (out === undefined) throw new Error("--bridges native: pass --out to name the results file");
    }
    const refused = [...more, ...hermes];
    if (name === "tools" && refused.length > 0) {
      throw new Error(
        `--bridges tools: web-llm 0.2.89 refuses ${refused.join(", ")}, which are not Hermes 2 Pro or 3 8B`,
      );
    }
  }
  return { bridges: chosen, out: out ?? (onlyMore ? RESULTS_MORE : RESULTS) };
}

function options() {
  const { values } = parseArgs({
    options: {
      models: { type: "string", default: "0.6b,1.7b,4b" },
      bridges: { type: "string" },
      choice: { type: "string" },
      runs: { type: "string", default: "5" },
      listings: { type: "string", default: "all" },
      out: { type: "string" },
      timeout: { type: "string", default: "300" },
      "max-tokens": { type: "string", default: "1024" },
      thinking: { type: "string", default: "off" },
      profile: { type: "string", default: PROFILE },
      "min-free-gb": { type: "string", default: "3" },
      "max-swap-gb": { type: "string", default: "1" },
      port: { type: "string", default: "47181" },
      playwright: { type: "string", default: process.env.PLAYWRIGHT_CORE },
      headless: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const list = (text, known) =>
    text.split(",").map((item) => {
      const name = item.trim().toLowerCase();
      if (!(name in known)) throw new Error(`unknown value ${JSON.stringify(item)}; expected ${Object.keys(known)}`);
      return name;
    });
  if (!["on", "off"].includes(values.thinking)) throw new Error("--thinking takes on or off");
  // T81f's models always run smallest first, whatever order --models names them in.
  const models = smallestFirst(
    values.models.trim().toLowerCase() === "more" ? Object.keys(MORE_MODELS) : list(values.models, ALL_MODELS),
  );
  const { bridges, out } = resolveModelSet(models, values.bridges, values.out);
  if (values.choice !== undefined && !["forced", "lazy"].includes(values.choice)) {
    throw new Error("--choice takes forced or lazy");
  }
  return {
    models,
    bridges: list(bridges, BRIDGES),
    choice: values.choice,
    runs: Number(values.runs),
    listings: values.listings,
    out: resolve(out),
    timeoutMs: Number(values.timeout) * 1000,
    maxTokens: Number(values["max-tokens"]),
    thinking: values.thinking === "on",
    profile: resolve(values.profile),
    port: Number(values.port),
    headless: values.headless,
    dryRun: values["dry-run"],
    playwright: values.playwright === undefined ? undefined : resolve(values.playwright),
    minFreeBytes: Number(values["min-free-gb"]) * 2 ** 30,
    maxSwapGrowth: Number(values["max-swap-gb"]) * 2 ** 30,
  };
}

const UNITS = { K: 2 ** 10, M: 2 ** 20, G: 2 ** 30 };

/**
 * The memory macOS could give a process now, and swap in use. "Free" is the kernel's own figure, the system-wide free
 * percentage that `memory_pressure` reports, which counts the file cache and other pages it can reclaim; counting
 * vm_stat's free and inactive pages alone missed about half of that on 2026-11-29. A figure that does not parse throws,
 * because reading it as 0 would turn the memory guard off or stop every run.
 */
export function memoryState() {
  const pressure = execFileSync("memory_pressure", ["-Q"], { encoding: "utf8" });
  const percent = /free percentage: (\d+)%/.exec(pressure);
  if (percent === null) throw new Error(`memory_pressure -Q gave no free percentage: ${pressure.trim()}`);
  const total = Number(execFileSync("sysctl", ["-n", "hw.memsize"], { encoding: "utf8" }).trim());
  const swap = execFileSync("sysctl", ["-n", "vm.swapusage"], { encoding: "utf8" });
  const used = /used = ([\d.]+)([KMG])/.exec(swap);
  if (used === null) throw new Error(`sysctl vm.swapusage gave no swap in use: ${swap.trim()}`);
  return { free: (Number(percent[1]) / 100) * total, swapUsed: Number(used[1]) * UNITS[used[2]] };
}

/** Why the run must stop now to keep the machine safe, or undefined while memory is fine. */
function memoryProblem(opts, swapAtStart) {
  const { free, swapUsed } = memoryState();
  const gb = (bytes) => `${(bytes / 2 ** 30).toFixed(1)} GB`;
  if (free < opts.minFreeBytes) return `only ${gb(free)} of memory is free, under the ${gb(opts.minFreeBytes)} floor`;
  if (swapUsed - swapAtStart > opts.maxSwapGrowth) {
    return `swap grew by ${gb(swapUsed - swapAtStart)}, over the ${gb(opts.maxSwapGrowth)} limit`;
  }
  return undefined;
}

function buildHarness(outdir) {
  const result = spawnSync(nearestBin("tsx"), [join(MANUAL, "spikes/tool-calling/build.ts"), outdir], {
    cwd: MANUAL,
    env: childEnv(),
    stdio: "inherit",
  });
  if (result.status !== 0) throw new Error("the spike's build failed");
  return JSON.parse(readFileSync(join(outdir, "build.json"), "utf8"));
}

/**
 * The keys of the runs the results file already holds. A run recorded while its page or browser had already closed
 * never reached the model, so it is left out and runs again.
 */
export function finishedKeys(out) {
  if (!existsSync(out)) return new Set();
  const keys = new Set();
  for (const line of readFileSync(out, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      const record = JSON.parse(line);
      if (notMeasured(record)) keys.delete(record.key);
      else keys.add(record.key);
    } catch {}
  }
  return keys;
}

/** The listings `filter` selects: all, or those whose name starts with one of its comma-separated prefixes. */
function selectListings(all, filter) {
  if (filter === "all") return all;
  const prefixes = filter.split(",").map((prefix) => prefix.trim());
  const chosen = all.filter((listing) => prefixes.some((prefix) => listing.name.startsWith(prefix)));
  if (chosen.length === 0) throw new Error(`--listings ${filter} selects none of ${all.map((l) => l.name)}`);
  return chosen;
}

/**
 * The cells to run: every chosen bridge for every chosen model, WebLLM's first. The verdict rests on WebLLM, and the
 * Transformers.js pass grew swap fastest on 2026-11-29, so it runs last, after every cell the verdict needs. A manual
 * or native cell has a format and a choice; one whose choice is not its bridge's own carries it in its name and spec,
 * so a cell with the bridge's own choice keeps the name and spec it always had, and its runs' keys.
 */
export function cellsOf(opts) {
  const all = opts.models.flatMap((size) =>
    opts.bridges.map((name) => {
      const { runtime, bridge } = BRIDGES[name];
      const model = ALL_MODELS[size][runtime];
      const format = FORMATS[name];
      if (format === undefined && opts.choice !== undefined) {
        throw new Error(`--choice applies to the manual and native bridges only, not ${name}`);
      }
      // A cell without a format has no choice, so its name and spec carry none.
      const own = format === undefined ? undefined : defaultChoice(name, size);
      const choice = format === undefined ? undefined : (opts.choice ?? own);
      const ownChoice = choice === own;
      return {
        name: `${runtime}-${bridge}${ownChoice ? "" : `-${choice}`}/${model.id}`,
        size,
        ...(format === undefined ? {} : { format, choice }),
        spec: {
          runtime,
          bridge,
          model: model.id,
          revision: model.revision,
          maxTokens: opts.maxTokens,
          thinking: opts.thinking,
          ...(model.thinkingSwitch === undefined ? {} : { thinkingSwitch: model.thinkingSwitch }),
          ...(model.libraryCommit === undefined ? {} : { libraryCommit: model.libraryCommit }),
          // A native cell pins the library too, T81a's Qwen3 sizes included, which T81a loaded from main.
          ...(bridge === "native"
            ? { nativeFamily: NATIVE_FAMILIES[size], libraryCommit: model.libraryCommit ?? MORE_LIBRARY_COMMIT }
            : {}),
          ...(ownChoice ? {} : { choice }),
          // SmolLM3's build names a fixed reasoning mode in its system template, so its envelope is framed.
          ...(name === "manual" && NATIVE_FAMILIES[size] === "smollm3" ? { framing: "smollm3" } : {}),
        },
      };
    }),
  );
  return [
    ...all.filter((cell) => cell.spec.runtime === "webllm"),
    ...all.filter((cell) => cell.spec.runtime !== "webllm"),
  ];
}

/** What a results line says about its cell: the runtime, bridge, model and size, and the format and choice. */
const cellRecord = (cell) => ({
  runtime: cell.spec.runtime,
  bridge: cell.spec.bridge,
  model: cell.spec.model,
  size: cell.size,
  ...(cell.format === undefined ? {} : { format: cell.format, choice: cell.choice }),
});

async function launch(playwright, opts) {
  mkdirSync(opts.profile, { recursive: true });
  // Chrome on macOS ships WebGPU on, and a headed window gets a real adapter; the flag covers a build that gates it.
  return playwright.chromium.launchPersistentContext(opts.profile, {
    channel: "chrome",
    headless: opts.headless,
    env: childEnv(),
    args: ["--enable-unsafe-webgpu", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"],
    viewport: { width: 900, height: 600 },
  });
}

/**
 * A fresh page with the harness loaded; the context's other pages close, so a page that failed leaves nothing behind.
 * Every page gets the same listeners, and `session.crashed` records a crash of the page.
 */
async function openHarness(context, origin, session) {
  const old = context.pages();
  const page = await context.newPage();
  for (const other of old) await other.close().catch(() => {});
  page.on("crash", () => {
    session.crashed = true;
  });
  page.on("console", (message) => {
    if (message.text().startsWith("[spike]")) process.stdout.write(`    ${message.text()}\n`);
  });
  page.on("pageerror", (error) => process.stdout.write(`    page error: ${error.message}\n`));
  await page.goto(`${origin}/index.html`);
  await page.waitForFunction(() => "toolSpike" in globalThis);
  return page;
}

/** Thrown when a page's call returns nothing within `ms`: the page stopped responding. */
export class PageStalled extends Error {}

/** Thrown when Chrome has no WebGPU adapter, which no cell can run without, so the whole run stops. */
class NoWebGPU extends Error {}

/** `page.evaluate(fn, arg)`, raced against `ms`; a call still pending then rejects with `PageStalled`. */
export async function evaluateWithin(page, fn, arg, ms) {
  let timer;
  const call = page.evaluate(fn, arg);
  // The call rejects once the context closes; that rejection is handled here when the timer has already won.
  call.catch(() => {});
  try {
    return await Promise.race([
      call,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new PageStalled(`no result after ${Math.round(ms / 1000)} s`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** A Chrome for one cell with the harness open and the cell's model loaded, and whether it has closed since. */
async function openSession(playwright, opts, origin, cell) {
  // A fresh Chrome for each session: closing it returns the model's GPU and WebAssembly memory to macOS.
  const context = await launch(playwright, opts);
  const session = { context, closed: false, crashed: false };
  // Only the context or the browser closing sets `closed`; a page crash is a failed run, not a closed browser.
  context.on("close", () => {
    session.closed = true;
  });
  context.browser()?.on("disconnected", () => {
    session.closed = true;
  });
  try {
    session.browserVersion = context.browser()?.version() ?? "unknown";
    session.page = await openHarness(context, origin, session);
    session.gpu = await session.page.evaluate(() => globalThis.toolSpike.gpuInfo());
    if (!session.gpu.available) {
      throw new NoWebGPU("WebGPU has no adapter in this Chrome; run it headed (without --headless)");
    }
    session.modelInfo = await session.page.evaluate((spec) => globalThis.toolSpike.load(spec), cell.spec);
    return session;
  } catch (error) {
    await context.close().catch(() => {});
    throw error;
  }
}

/** Records that a cell's model was not loaded, and why. */
function recordLoadError(opts, cell, detail) {
  console.log(`${cell.name}: ${detail}`);
  const record = {
    key: `${cell.name}|load`,
    cell: { ...cell.spec, ...cellRecord(cell) },
    size: cell.size,
    outcome: "load-error",
    detail,
  };
  appendFileSync(opts.out, `${JSON.stringify({ ...record, startedAt: new Date().toISOString() })}\n`);
}

async function main() {
  const opts = options();
  // The try opens before anything is made, so a throw in the build, the server or Playwright still cleans up.
  let server;
  try {
    const outdir = join(SCRATCH, "build");
    const built = buildHarness(outdir);
    const listings = selectListings(built.listings, opts.listings);
    const cells = cellsOf(opts);
    const shown = relative(REPO, opts.out);
    mkdirSync(dirname(opts.out), { recursive: true });
    const done = finishedKeys(opts.out);
    if (opts.dryRun) {
      for (const cell of cells) {
        const keys = listings.flatMap((l) =>
          Array.from({ length: opts.runs }, (_, run) => `${cell.name}|${l.name}|${run}`),
        );
        const left = keys.filter((key) => !done.has(key)).length;
        const load = `${LOADED_GB[cell.size]} GB to load`;
        console.log(`${cell.name}: ${left} of ${keys.length} runs pending, ${load}, ${JSON.stringify(cell.spec)}`);
      }
      console.log(`dry run: ${cells.length} cells, ${listings.length} listings, results in ${shown}; nothing launched`);
      return;
    }
    const served = await serveDir(outdir, { port: opts.port, noStore: true });
    server = served.server;
    const { origin } = served;
    const playwright = loadPlaywright(opts.playwright);
    const { swapUsed: swapAtStart } = memoryState();
    const stop = (why) => {
      console.log(`stopped by the memory guard: ${why}. Every run so far is in ${shown}; rerun to resume.`);
      process.exitCode = 3;
    };
    for (const cell of cells) {
      const keyOf = (listing, run) => `${cell.name}|${listing.name}|${run}`;
      const pending = listings.flatMap((listing) =>
        Array.from({ length: opts.runs }, (_, run) => ({ listing, run })).filter(
          ({ listing: l, run }) => !done.has(keyOf(l, run)),
        ),
      );
      if (pending.length === 0) {
        console.log(`${cell.name}: every run is recorded`);
        continue;
      }
      const before = memoryProblem(opts, swapAtStart);
      if (before !== undefined) return stop(before);
      // A model that cannot fit with room to spare is recorded as unmeasured on this machine, not loaded.
      const need = LOADED_GB[cell.size] * 2 ** 30 + opts.minFreeBytes;
      const { free } = memoryState();
      if (free < need) {
        const gb = (bytes) => (bytes / 2 ** 30).toFixed(1);
        recordLoadError(
          opts,
          cell,
          `not loaded: ${gb(free)} GB free, under the ${gb(need)} GB this model needs with the margin`,
        );
        continue;
      }
      console.log(`${cell.name}: loading the model, then ${pending.length} runs`);
      let session;
      try {
        session = await openSession(playwright, opts, origin, cell);
      } catch (error) {
        if (error instanceof NoWebGPU) throw error;
        recordLoadError(opts, cell, `the model did not load: ${error.message}`);
        continue;
      }
      console.log(`  Chrome ${session.browserVersion}, loaded in ${session.modelInfo.loadMs} ms`);
      try {
        for (const { listing, run } of pending) {
          const during = memoryProblem(opts, swapAtStart);
          if (during !== undefined) return stop(during);
          if (session === undefined) {
            // The last run closed Chrome; a fresh one, with the model loaded again, takes the next run.
            try {
              session = await openSession(playwright, opts, origin, cell);
            } catch (error) {
              if (error instanceof NoWebGPU) throw error;
              console.log(`${cell.name}: stopped, because Chrome could not be reopened: ${error.message}`);
              process.exitCode = 1;
              break;
            }
          }
          const { context, page, modelInfo, browserVersion, gpu } = session;
          const startedAt = new Date().toISOString();
          let result;
          session.crashed = false;
          // The watchdog: a stuck run pushed swap from 0.9 GB to 6 GB in eight minutes on 2026-11-29, with no check
          // between runs to stop it. While a run is in progress, memory is read every 5 seconds, and a breach closes
          // this Chrome at once, which ends the run and frees its memory.
          let breach;
          const watchdog = setInterval(() => {
            breach ??= memoryProblem(opts, swapAtStart);
            if (breach !== undefined) void context.close().catch(() => {});
          }, 5000);
          try {
            result = await evaluateWithin(
              page,
              (spec) => globalThis.toolSpike.runListing(spec),
              {
                listing: listing.name,
                bundle: listing.bundle,
                id: `${listing.name}-${run}-${Date.now()}`,
                timeoutMs: opts.timeoutMs,
              },
              opts.timeoutMs + GRACE_MS,
            );
          } catch (error) {
            clearInterval(watchdog);
            if (breach !== undefined) return stop(`${breach}, during ${listing.name} #${run}`);
            if (error instanceof PageStalled) {
              // The page's own timer never fired, so the page or its GPU is stuck: close this Chrome and start afresh.
              result = {
                outcome: "timeout",
                modes: ["timeout"],
                detail: `the page stopped responding: ${error.message}, past the run's ${opts.timeoutMs / 1000} s timeout`,
              };
              await context.close().catch(() => {});
              session = undefined;
            } else if (session.crashed) {
              // The page crashed under the run: the run failed, so record it, then open a fresh Chrome.
              result = { outcome: "runtime-error", modes: ["runtime-error"], detail: "page crashed" };
              await context.close().catch(() => {});
              session = undefined;
            } else if (session.closed || notMeasured({ outcome: "runtime-error", detail: error.message })) {
              // The page or the browser closed under the run, so the model never answered it: record the run as
              // unmeasured, which a resume runs again, and open a fresh Chrome.
              result = {
                outcome: "runtime-error",
                modes: ["runtime-error"],
                detail: `the page closed under the run: ${error.message}`,
                unmeasured: true,
              };
              await context.close().catch(() => {});
              session = undefined;
            } else {
              // The page itself failed, such as a lost GPU device: record the run, then reload the page and the model.
              result = {
                outcome: "runtime-error",
                modes: ["runtime-error"],
                detail: `the page failed: ${error.message}`,
              };
              try {
                session.page = await openHarness(context, origin, session);
                await session.page.evaluate((spec) => globalThis.toolSpike.load(spec), cell.spec);
              } catch {
                // The page cannot be recovered: close this Chrome so the next run opens a fresh one.
                await context.close().catch(() => {});
                session = undefined;
              }
            }
          }
          clearInterval(watchdog);
          const record = {
            key: keyOf(listing, run),
            cell: cellRecord(cell),
            listing: listing.path,
            run,
            ...result,
            model: modelInfo,
            versions: { ...built.versions, chrome: browserVersion },
            gpu,
            settings: { maxTokens: opts.maxTokens, thinking: opts.thinking, timeoutMs: opts.timeoutMs },
            startedAt,
          };
          appendFileSync(opts.out, `${JSON.stringify(record)}\n`);
          console.log(
            `  ${listing.name} #${run}: ${result.outcome} in ${result.durationMs ?? "?"} ms ${result.detail ?? ""}`,
          );
        }
      } finally {
        await session?.context.close().catch(() => {});
      }
    }
    console.log(`results: ${shown}`);
  } finally {
    server?.close();
    if (childHome !== undefined) rmSync(childHome, { recursive: true, force: true });
  }
}

// Run only when started as a script, so a test or a check can import memoryState() without starting a run.
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
