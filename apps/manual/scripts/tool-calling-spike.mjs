// The T81a tool-calling spike's runner: it measures whether Qwen3 0.6B, 1.7B and 4B finish the book's tool loops in a
// browser. It builds the harness (spikes/tool-calling/build.ts) into the scratch directory, serves it on a loopback
// port, and drives a headed Chrome with WebGPU through Playwright. For each cell, a runtime, a bridge and a model, it
// loads the model once and runs every listing the given number of times, appending one JSON line per run to the
// results file as soon as the run ends. A run already in the file is skipped, so an interrupted measurement resumes
// where it stopped. scripts/tool-calling-summary.mjs reads the file and applies the go/no-go rule.
//
// The models download from Hugging Face into the browser's cache. The Chrome profile is persistent and the port is
// fixed, because the Cache API keeps its entries per origin: a later run on the same port reuses the download. No key
// or secret is passed anywhere: Chrome inherits only an allowlisted environment, and the models are public.
//
// The measurement needs a GPU, so it is run by hand and stays out of CI by design.
//
// Usage: node apps/manual/scripts/tool-calling-spike.mjs [options]
//   --models 0.6b,1.7b,4b         the Qwen3 sizes to run (default: all three)
//   --bridges tools,manual,transformers
//                                 WebLLM's tools parameter, the manual JSON-mode bridge, and Transformers.js's tools
//                                 (default: all three)
//   --runs 5                      runs per listing in each cell
//   --listings all                listing names or name prefixes, comma-separated, such as 03,05-order (default: all)
//   --out <file>                  the results file (default: <scratch>/tool-calling/results.jsonl)
//   --timeout 300                 seconds a run may take before it counts as a timeout
//   --max-tokens 1024             the most output tokens one model answer may use
//   --thinking off                Qwen3's thinking mode where a bridge leaves it to the model (on or off)
//   --profile <dir>               the persistent Chrome profile (default: <scratch>/tool-calling/chrome-profile)
//   --port 47181                  the loopback port the harness is served on
//   --headless                    run Chrome headless; WebGPU may then have no adapter
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const MANUAL = fileURLToPath(new URL("..", import.meta.url));
const SCRATCH =
  process.env.TOOL_SPIKE_SCRATCH ??
  "/private/tmp/claude-501/-Users-laudebugs-git-buildanagent-git/cd60819d-5feb-4bd6-a6ab-ea84817b94bb/scratchpad";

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

/** Each bridge name the runner takes, as the runtime and bridge the harness loads. */
const BRIDGES = {
  tools: { runtime: "webllm", bridge: "tools" },
  manual: { runtime: "webllm", bridge: "manual" },
  transformers: { runtime: "transformers", bridge: "tools" },
};

/** The only variables Chrome and the build inherit: no provider key or other secret passes through. */
const childEnv = () => ({ PATH: process.env.PATH ?? "", HOME: homedir(), TMPDIR: tmpdir(), LANG: "C.UTF-8" });

function options() {
  const { values } = parseArgs({
    options: {
      models: { type: "string", default: "0.6b,1.7b,4b" },
      bridges: { type: "string", default: "tools,manual,transformers" },
      runs: { type: "string", default: "5" },
      listings: { type: "string", default: "all" },
      out: { type: "string", default: join(SCRATCH, "tool-calling", "results.jsonl") },
      timeout: { type: "string", default: "300" },
      "max-tokens": { type: "string", default: "1024" },
      thinking: { type: "string", default: "off" },
      profile: { type: "string", default: join(SCRATCH, "tool-calling", "chrome-profile") },
      port: { type: "string", default: "47181" },
      headless: { type: "boolean", default: false },
    },
  });
  const list = (text, known) =>
    text.split(",").map((item) => {
      const name = item.trim().toLowerCase();
      if (!(name in known)) throw new Error(`unknown value ${JSON.stringify(item)}; expected ${Object.keys(known)}`);
      return name;
    });
  if (!["on", "off"].includes(values.thinking)) throw new Error("--thinking takes on or off");
  return {
    models: list(values.models, MODELS),
    bridges: list(values.bridges, BRIDGES),
    runs: Number(values.runs),
    listings: values.listings,
    out: resolve(values.out),
    timeoutMs: Number(values.timeout) * 1000,
    maxTokens: Number(values["max-tokens"]),
    thinking: values.thinking === "on",
    profile: resolve(values.profile),
    port: Number(values.port),
    headless: values.headless,
  };
}

/** tsx, from the nearest node_modules/.bin above this script. */
function tsxBin() {
  let dir = MANUAL;
  while (dir !== dirname(dir)) {
    const bin = join(dir, "node_modules", ".bin", "tsx");
    if (existsSync(bin)) return bin;
    dir = dirname(dir);
  }
  throw new Error("tsx is not installed; run pnpm install");
}

function buildHarness(outdir) {
  const result = spawnSync(tsxBin(), [join(MANUAL, "spikes/tool-calling/build.ts"), outdir], {
    cwd: MANUAL,
    env: childEnv(),
    stdio: "inherit",
  });
  if (result.status !== 0) throw new Error("the spike's build failed");
  return JSON.parse(readFileSync(join(outdir, "build.json"), "utf8"));
}

const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".wasm": "application/wasm",
};

/** Serves `root` on the fixed loopback port. */
async function serve(root, port) {
  const server = createServer((request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname));
    let file = join(root, path);
    if (file.endsWith("/")) file = join(file, "index.html");
    if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) {
      response.statusCode = 404;
      response.end("not found");
      return;
    }
    response.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
    response.setHeader("cache-control", "no-store");
    createReadStream(file).pipe(response);
  });
  await new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(port, "127.0.0.1", done);
  });
  return { server, origin: `http://127.0.0.1:${port}` };
}

const PLAYWRIGHT_FALLBACK = join(
  homedir(),
  ".nvm/versions/node/v24.11.1/lib/node_modules/@playwright/mcp/node_modules/playwright-core",
);

/** Playwright from the workspace, npm's global folder, or the Playwright MCP server's own playwright-core. */
function loadPlaywright() {
  const require = createRequire(import.meta.url);
  for (const name of ["playwright", "playwright-core"]) {
    try {
      return require(name);
    } catch {}
  }
  try {
    const global = execFileSync("npm", ["root", "-g"], { encoding: "utf8", env: childEnv() }).trim();
    return createRequire(join(global, "x.js"))("playwright");
  } catch {}
  return createRequire(join(PLAYWRIGHT_FALLBACK, "x.js"))(PLAYWRIGHT_FALLBACK);
}

/** The keys of the runs the results file already holds. */
function finishedKeys(out) {
  if (!existsSync(out)) return new Set();
  const keys = new Set();
  for (const line of readFileSync(out, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      keys.add(JSON.parse(line).key);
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

/** The cells to run: every chosen bridge for every chosen model. */
function cellsOf(opts) {
  return opts.models.flatMap((size) =>
    opts.bridges.map((name) => {
      const { runtime, bridge } = BRIDGES[name];
      const model = MODELS[size][runtime];
      return {
        name: `${runtime}-${bridge}/${model.id}`,
        size,
        spec: {
          runtime,
          bridge,
          model: model.id,
          revision: model.revision,
          maxTokens: opts.maxTokens,
          thinking: opts.thinking,
        },
      };
    }),
  );
}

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

async function openHarness(context, origin) {
  const page = context.pages()[0] ?? (await context.newPage());
  page.on("console", (message) => {
    if (message.text().startsWith("[spike]")) process.stdout.write(`    ${message.text()}\n`);
  });
  page.on("pageerror", (error) => process.stdout.write(`    page error: ${error.message}\n`));
  await page.goto(`${origin}/index.html`);
  await page.waitForFunction(() => "toolSpike" in globalThis);
  return page;
}

async function main() {
  const opts = options();
  const outdir = join(SCRATCH, "tool-calling", "build");
  const built = buildHarness(outdir);
  const listings = selectListings(built.listings, opts.listings);
  const cells = cellsOf(opts);
  mkdirSync(dirname(opts.out), { recursive: true });
  const done = finishedKeys(opts.out);
  const { server, origin } = await serve(outdir, opts.port);
  const playwright = loadPlaywright();
  const context = await launch(playwright, opts);
  const browserVersion = context.browser()?.version() ?? "unknown";
  let page = await openHarness(context, origin);
  const gpu = await page.evaluate(() => globalThis.toolSpike.gpuInfo());
  console.log(`Chrome ${browserVersion}, WebGPU: ${JSON.stringify(gpu)}`);
  if (!gpu.available) throw new Error("WebGPU has no adapter in this Chrome; run it headed (without --headless)");

  try {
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
      console.log(`${cell.name}: loading the model, then ${pending.length} runs`);
      let modelInfo;
      try {
        await page.reload();
        await page.waitForFunction(() => "toolSpike" in globalThis);
        modelInfo = await page.evaluate((spec) => globalThis.toolSpike.load(spec), cell.spec);
      } catch (error) {
        console.log(`${cell.name}: the model did not load: ${error.message}`);
        appendFileSync(
          opts.out,
          `${JSON.stringify({ key: `${cell.name}|load`, cell: cell.spec, size: cell.size, outcome: "load-error", detail: error.message, startedAt: new Date().toISOString() })}\n`,
        );
        continue;
      }
      console.log(`  loaded in ${modelInfo.loadMs} ms`);
      for (const { listing, run } of pending) {
        const startedAt = new Date().toISOString();
        let result;
        try {
          result = await page.evaluate((spec) => globalThis.toolSpike.runListing(spec), {
            listing: listing.name,
            bundle: listing.bundle,
            id: `${listing.name}-${run}-${Date.now()}`,
            timeoutMs: opts.timeoutMs,
          });
        } catch (error) {
          // The page itself failed, such as a lost GPU device: record the run, then reload the page and the model.
          result = { outcome: "runtime-error", modes: ["runtime-error"], detail: `the page failed: ${error.message}` };
          page = await openHarness(context, origin).catch(() => page);
          await page.evaluate((spec) => globalThis.toolSpike.load(spec), cell.spec).catch(() => {});
        }
        const record = {
          key: keyOf(listing, run),
          cell: { runtime: cell.spec.runtime, bridge: cell.spec.bridge, model: cell.spec.model, size: cell.size },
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
    }
  } finally {
    await context.close();
    server.close();
  }
  console.log(`results: ${opts.out}`);
}

await main();
