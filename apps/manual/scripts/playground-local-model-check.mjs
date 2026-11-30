// Drives the playground's local model on a built chapter in Chrome, with a stub engine in place of WebLLM (book plan
// BK25). It serves the built book with public/_headers' rules, opens the chapters that list our SDK's
// 03-tool-loop.ts, the AI SDK's 02-tool-loop.ts, OpenAI Agents' 02-function-tool.ts, LangChain's 08-streaming.ts and
// Google ADK's 04-sessions-state.ts with the override `?local-model=1.7b`, and runs those listings through the panel,
// confirming the setup dialog that asks before the first download (check:playground-picker covers the picker and the
// dialog themselves). The engine worker is the build's own code, bundled again with scripts/lib/stub-webllm.mjs in
// WebLLM's place, so the frame's fetch shim, the page, the worker's protocol and the
// manual JSON bridge all run, and nothing downloads. It fails unless:
// - a page that never runs the local model, with the override or with the scripted model chosen, requests no engine
//   worker, no WebLLM code and nothing from the model's hosts;
// - with the override, Run loads the model with progress, runs the listing to the model's final answer and says so;
// - the AI SDK's tool loop runs to the same answer through @ai-sdk/openai's chat-completions model, its eight
//   script-only checks skipped and the others judged, and every request it makes goes to 127.0.0.1;
// - OpenAI Agents' 02-function-tool.ts and LangChain's 08-streaming.ts run to the same answer through the SDKs' own
//   chat-completions models, and Google ADK's 04-sessions-state.ts through the playground's BaseLlm subclass, every
//   request going to 127.0.0.1, with OpenAI Agents' one script-only check and LangChain's two skipped and the rest
//   judged;
// - our SDK's 05-order-status-tool.ts shows the checks its script forces as "Script only", counted apart, holds the
//   rest, and says the tool call the schema refused was not valid;
// - each finished run's summary says how many model and tool calls the run made and whether it ended on an answer,
//   and says "all valid" only for a harness whose refusal text the page can tell apart;
// - without WebGPU, the panel says so plainly and the run uses the scripted model, whose checks all hold;
// - a download that fails, one that is interrupted and then resumes, and an out-of-memory load are each said in
//   words, and the next Run after the interruption finishes;
// - a model that writes prose instead of the protocol's JSON is reported as stopping mid-loop;
// - the frame keeps its own policy, connect-src 'none', the stub worker runs under the policy _headers gives the
//   engine worker, and no request leaves the local server.
//
// Build the book first (`pnpm --filter @buildanagent/manual build`), then: `pnpm --filter @buildanagent/manual
// check:playground-local-model`. `--playwright <path>` (or PLAYWRIGHT_CORE) names a playwright-core folder where the
// workspace has none, and `--channel chrome` runs the installed Chrome.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import { browserEnv, dist, loadPlaywright } from "./lib/browser-check.mjs";
import { directives, headersFor, parseHeaders } from "./lib/headers.mjs";
import { serveBook } from "./lib/offline-site.mjs";

// The chapter that lists our SDK's first tool loop, whose recorded Qwen3 1.7B output the stub replays.
const CHAPTER = "/call-workflow-loop/";
const LISTING = "packages/sdk/examples/03-tool-loop.ts";
// The AI SDK's tool loop, a tab of the same group, which asks the same question with the same tool.
const AI_SDK_LISTING = "verify/vercel-ai-sdk/examples/02-tool-loop.ts";
// OpenAI Agents' one tool call (chapter "Tools") and LangChain's streamed tool call (chapter "Talking to a model"),
// listings the book prints. The stub offers each one's own tool.
const AGENTS_LISTING = "verify/openai-agents-sdk/examples/02-function-tool.ts";
const LANGCHAIN_LISTING = "verify/langchain/examples/08-streaming.ts";
// Our SDK's order-status tool (chapter "Tools"), whose script sends a bad argument first on purpose: the checks that
// read that exchange are marked script-only.
const ORDER_LISTING = "packages/sdk/examples/05-order-status-tool.ts";
// Google ADK's session state (chapter "Memory and sessions"), whose `remember` tool the stub calls. ADK has no
// OpenAI-compatible client, so its listing reaches the frame's model through LocalLlm (shims/google-adk-local.ts).
const ADK_LISTING = "verify/google-adk/examples/04-sessions-state.ts";
const MODEL_HOSTS = ["huggingface.co", "hf.co", "raw.githubusercontent.com"];
const RULES = parseHeaders(readFileSync(fileURLToPath(new URL("../public/_headers", import.meta.url)), "utf8"));

// A WebGPU that offers an adapter with 16-bit floats, which is all the page asks before it starts the worker; the stub
// engine needs no GPU. And a browser with no WebGPU at all.
export const WITH_WEBGPU = `Object.defineProperty(Navigator.prototype, "gpu", { configurable: true, get: () => ({
  requestAdapter: async () => ({ features: new Set(["shader-f16"]) }) }) });`;
// The reader's stored choice of the scripted model.
const SCRIPTED_CHOICE = `localStorage.setItem("manual-playground-model", "scripted");`;
const WITHOUT_WEBGPU = `Object.defineProperty(Navigator.prototype, "gpu", { configurable: true, get: () => undefined });`;

/** The engine worker with the stub in WebLLM's place, as one ES module. */
export async function stubWorker() {
  const stub = fileURLToPath(new URL("./lib/stub-webllm.mjs", import.meta.url));
  const result = await build({
    entryPoints: [fileURLToPath(new URL("../src/playground/local-model/engine-worker.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    logLevel: "silent",
    plugins: [
      {
        name: "stub-webllm",
        setup(b) {
          b.onResolve({ filter: /^@mlc-ai\/web-llm$/ }, () => ({ path: stub }));
        },
      },
    ],
  });
  return result.outputFiles[0].text;
}

/** A fresh context on the chapter, with every request recorded and any that leaves the local server blocked. */
async function openPage(
  browser,
  origin,
  { worker, scenario, gpu = WITH_WEBGPU, search = "?local-model=1.7b", init, chapter = CHAPTER },
) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addInitScript(gpu);
  if (init !== undefined) await context.addInitScript(init);
  const requests = [];
  const outside = [];
  const framePolicies = [];
  // Requests from the page, its frames and its workers all pass through the context's routes.
  await context.route("**/*", (route) => {
    const url = route.request().url();
    requests.push(url);
    if (url.startsWith(origin)) return route.continue();
    outside.push(url);
    return route.abort();
  });
  await context.route(`${origin}${worker.url}`, (route) => {
    requests.push(route.request().url());
    // The stub goes out with the headers public/_headers gives the real worker's path, its own policy included.
    return route.fulfill({
      status: 200,
      headers: Object.fromEntries(headersFor(RULES, worker.url)),
      contentType: "text/javascript",
      body: `globalThis.__stubScenario = ${JSON.stringify(scenario)};\n${worker.text}`,
    });
  });
  const page = await context.newPage();
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === "/playground/frame") {
      framePolicies.push(response.headers()["content-security-policy"] ?? "");
    }
  });
  await page.goto(`${origin}${chapter}${search}`);
  // A chapter's first Try it button may sit in a tab that is not chosen, so wait for one that shows.
  await page.locator(".playground-try >> visible=true").first().waitFor();
  return { context, page, requests, outside, framePolicies };
}

/** Opens the panel on our SDK's tool loop, or on another tab of its group, and returns the open tab. */
async function openPanel(page, tabFile = LISTING) {
  await page.locator(`figure[data-playground-file="${LISTING}"] .playground-try`).first().click();
  await page.waitForSelector("#playground:not([hidden])");
  if (tabFile !== LISTING) {
    const panel = page
      .locator("#playground [role=tabpanel]", { has: page.locator(".playground__path", { hasText: tabFile }) })
      .first();
    await page.locator(`#playground [role=tab][aria-controls="${await panel.getAttribute("id")}"]`).click();
    return panel;
  }
  return page
    .locator("#playground [role=tabpanel]:not([hidden]), #playground .playground__body > .playground__tab-content")
    .first();
}

/** Opens the panel on a listing of another chapter, choosing its tab first when it sits in a group. */
async function openListing(page, file) {
  // A listing in a tab group is hidden until its tab is chosen.
  const panel = await page
    .locator(`figure[data-playground-file="${file}"]`)
    .first()
    .evaluate((figure) => figure.closest(".tabs__panel")?.id ?? "");
  if (panel !== "") await page.locator(`[role=tab][aria-controls="${panel}"]`).first().click();
  await page.locator(`figure[data-playground-file="${file}"] .playground-try >> visible=true`).first().click();
  await page.waitForSelector("#playground:not([hidden])");
  // The panel opens on the first tab of the group, so choose the listing's own.
  const own = page
    .locator("#playground [role=tabpanel]", { has: page.locator(".playground__path", { hasText: file }) })
    .first();
  if ((await own.count()) === 0)
    return page.locator("#playground .playground__body > .playground__tab-content").first();
  await page.locator(`#playground [role=tab][aria-controls="${await own.getAttribute("id")}"]`).click();
  return own;
}

/** Presses Run in the open tab, confirms the setup dialog if it asks, and waits for the result to replace "Running…". */
async function run(tab) {
  await tab.locator(".playground__run").first().click();
  const dialog = tab.page().locator("dialog.playground-setup[open]");
  const status = tab.locator(".playground__results .playground__status:not(:text-matches('^Running'))").first();
  await Promise.race([dialog.waitFor({ timeout: 60_000 }), status.waitFor({ timeout: 60_000 })]);
  if ((await dialog.count()) > 0) await dialog.locator(".playground-setup__download").click();
  await tab
    .locator(".playground__results .playground__status:not(:text-matches('^Running'))")
    .first()
    .waitFor({ timeout: 120_000 });
  const line = tab.locator(".playground__model");
  const hasLine = (await line.count()) > 0;
  return {
    status: (await tab.locator(".playground__results .playground__status").first().textContent()) ?? "",
    report: (await tab.locator(".playground__results").first().textContent()) ?? "",
    line: hasLine ? ((await line.textContent()) ?? "") : "",
    state: hasLine ? ((await line.getAttribute("data-state")) ?? "") : "",
  };
}

const workerRequests = (requests, worker) => requests.filter((url) => new URL(url).pathname === worker.url);
const modelHostRequests = (requests) =>
  requests.filter((url) => MODEL_HOSTS.some((host) => new URL(url).hostname.endsWith(host)) || /web-llm/i.test(url));

export async function checkLocalModel(playwright, { channel } = {}) {
  const manifest = JSON.parse(readFileSync(`${dist}playground/manifest.json`, "utf8"));
  const url = manifest.localModel?.worker?.url;
  assert.match(url ?? "", /^\/playground\/local-model\/engine\.[A-Z0-9]+\.js$/, "the build ships the engine worker");
  const worker = { url, text: await stubWorker() };
  const { origin, close } = await serveBook(() => dist);
  const browser = await playwright.chromium.launch({ env: browserEnv, ...(channel === undefined ? {} : { channel }) });
  const results = [];
  const finish = async (session) => {
    assert.deepEqual(session.outside, [], "a request tried to leave the local server");
    for (const policy of session.framePolicies) assert.deepEqual(directives(policy).get("connect-src"), ["'none'"]);
    await session.context.close();
  };
  try {
    // 1. A page that never runs the local model downloads none of it: not with the override and the panel closed, and
    // not with the scripted model chosen and a Run.
    {
      const session = await openPage(browser, origin, { worker, scenario: "ok" });
      await session.page.waitForLoadState("networkidle");
      assert.deepEqual(workerRequests(session.requests, worker), [], "the closed panel started the engine worker");
      assert.deepEqual(modelHostRequests(session.requests), [], "the closed panel fetched WebLLM or weights");
      results.push("override on, no Run: no engine, no weights");
      await finish(session);
    }
    {
      const session = await openPage(browser, origin, { worker, scenario: "ok", search: "", init: SCRIPTED_CHOICE });
      const tab = await openPanel(session.page);
      assert.equal(await tab.locator(".playground__model").getAttribute("data-state"), "scripted-choice");
      const outcome = await run(tab);
      assert.match(outcome.status, /^Finished: \d+ checks held/, outcome.status);
      assert.deepEqual(workerRequests(session.requests, worker), [], "a scripted run started the engine worker");
      assert.deepEqual(modelHostRequests(session.requests), [], "a scripted run fetched WebLLM or weights");
      results.push("scripted chosen: no engine, no weights, scripted run finishes");
      await finish(session);
    }

    // 2. The override and a GPU: Run asks, then loads the stub model and runs the listing to the model's final answer.
    {
      const session = await openPage(browser, origin, { worker, scenario: "ok" });
      const tab = await openPanel(session.page);
      const size = `${Math.round(manifest.localModel.models["1.7b"].bytes / 1_000_000)} MB`;
      const line = (await tab.locator(".playground__model").textContent()) ?? "";
      assert.ok(line.includes(`Qwen3 1.7B. Run asks before it downloads ${size}`), line);
      const outcome = await run(tab);
      // The listing's second run stops at maxSteps: 1 on purpose, after a tool call whose result the model never reads,
      // so the run ends on that call and the sentence claims no validity for it.
      assert.match(
        outcome.status,
        /^Finished against Qwen3 1\.7B on this device: 3 model calls, 2 tool calls, ending on a tool call\. /,
        outcome.report,
      );
      assert.match(outcome.report, /The model's last answer: The weather in Lisbon is 21°C\./);
      assert.doesNotMatch(outcome.report, /stopped mid-loop/);
      assert.equal(outcome.state, "ready", outcome.line);
      assert.equal(workerRequests(session.requests, worker).length, 1, "the engine worker loads once");
      assert.deepEqual(modelHostRequests(session.requests), [], "the stub run fetched nothing from the model's hosts");
      // A second run reuses the loaded model and its worker.
      const again = await run(tab);
      assert.match(again.status, /^Finished against Qwen3 1\.7B/);
      assert.equal(workerRequests(session.requests, worker).length, 1, "the second run reuses the worker");
      results.push(`local model: ${outcome.status}`);
      await finish(session);
    }

    // 2b. The AI SDK's tool loop on the same model, through createOpenAI({ baseURL, fetch }).chat(id).
    {
      const session = await openPage(browser, origin, { worker, scenario: "ok" });
      const tab = await openPanel(session.page, AI_SDK_LISTING);
      assert.match(
        (await tab.locator(".playground__path").textContent()) ?? "",
        /vercel-ai-sdk\/examples\/02-tool-loop/,
      );
      assert.equal(
        await session.page.locator("#playground .playground-models").count(),
        1,
        "the AI SDK tab offers the picker",
      );
      const outcome = await run(tab);
      // The listing's first generateText() stops after one step, so one call's result never reaches the model and the
      // sentence claims no validity.
      assert.match(
        outcome.status,
        /^Finished against Qwen3 1\.7B on this device: 5 model calls, 3 tool calls, ending in an answer\. /,
        outcome.report,
      );
      assert.match(outcome.report, /The model's last answer: The weather in Lisbon is 21°C\./);
      assert.doesNotMatch(outcome.report, /stopped mid-loop/);
      // The check on the answer names no scripted word, so the stub's answer holds it. The eight checks that need the
      // script's exact replies are skipped, and the run ends without a throw.
      assert.match(outcome.report, /the loop ends with a non-empty answer in result\.text/);
      assert.match(outcome.status, /5 checks held, 8 script only\.$/, outcome.status);
      assert.equal(workerRequests(session.requests, worker).length, 1, "the engine worker loads once");
      const hosts = [...new Set(session.requests.map((url) => new URL(url).hostname))];
      assert.deepEqual(hosts, ["127.0.0.1"], "the AI SDK run reached only the local server");
      results.push(`AI SDK on the local model: ${outcome.status}; hosts ${hosts.join(", ")}`);
      await finish(session);
    }

    // 2c. OpenAI Agents', LangChain's and Google ADK's tool loops on the same model: the first two through
    // OpenAIChatCompletionsModel and ChatOpenAI over the frame's fetch, ADK's through LocalLlm.
    // OpenAI Agents and ADK give no exact signal for a refused call, so only LangChain's sentence says "all valid".
    for (const [file, chapter, pattern, loop, checksTail] of [
      [
        AGENTS_LISTING,
        "/tools/",
        /openai-agents-sdk\/examples\/02-function-tool/,
        "2 model calls, 1 tool call, ending in an answer",
        "4 checks held, 1 script only.",
      ],
      [
        LANGCHAIN_LISTING,
        "/talking-to-a-model/",
        /langchain\/examples\/08-streaming/,
        "4 model calls, 2 tool calls, all valid, ending in an answer",
        "2 checks held, 2 script only.",
      ],
      [
        ADK_LISTING,
        "/memory-and-sessions/",
        /google-adk\/examples\/04-sessions-state/,
        "4 model calls, 2 tool calls, ending in an answer",
        undefined,
      ],
    ]) {
      const session = await openPage(browser, origin, { worker, scenario: "ok", chapter });
      const tab = await openListing(session.page, file);
      assert.match((await tab.locator(".playground__path").textContent()) ?? "", pattern);
      assert.equal(
        await session.page.locator("#playground .playground-models").count(),
        1,
        `${file} offers the picker`,
      );
      const outcome = await run(tab);
      assert.ok(outcome.status.startsWith(`Finished against Qwen3 1.7B on this device: ${loop}. `), outcome.report);
      assert.match(outcome.report, /The model's last answer: The weather in Lisbon is 21°C\./);
      assert.doesNotMatch(outcome.report, /stopped mid-loop/);
      // The script-only checks of OpenAI Agents' and LangChain's listings are skipped, and the rest are judged.
      if (checksTail !== undefined) assert.ok(outcome.status.endsWith(checksTail), outcome.status);
      assert.equal(workerRequests(session.requests, worker).length, 1, "the engine worker loads once");
      const hosts = [...new Set(session.requests.map((url) => new URL(url).hostname))];
      assert.deepEqual(hosts, ["127.0.0.1"], `${file} reached only the local server`);
      results.push(`${file} on the local model: ${outcome.status}; hosts ${hosts.join(", ")}`);
      await finish(session);
    }

    // 2d. A listing with script-only checks: the stub calls the tool once, with arguments the schema refuses, then
    // answers, so the summary calls that one call not valid. The checks that read the script's exchange are skipped
    // and counted apart. Of the rest, two hold and "execute() ran, and only for valid calls" does not, since execute()
    // never ran, so all three labels show.
    {
      const session = await openPage(browser, origin, { worker, scenario: "ok", chapter: "/tools/" });
      const tab = await openListing(session.page, ORDER_LISTING);
      const outcome = await run(tab);
      assert.equal(
        outcome.status,
        "Finished against Qwen3 1.7B on this device: 2 model calls, 1 tool call, not valid, ending in an answer. " +
          "2 checks held, 1 not held, 7 script only.",
        outcome.report,
      );
      const verdicts = await tab.locator(".playground__check .playground__verdict").allTextContents();
      assert.equal(verdicts.filter((verdict) => verdict === "Script only").length, 7, verdicts.join(", "));
      assert.equal(verdicts.filter((verdict) => verdict === "Held").length, 2, verdicts.join(", "));
      assert.equal(verdicts.filter((verdict) => verdict === "Not held").length, 1, verdicts.join(", "));
      assert.match(outcome.report, /are marked Script only and skipped; the rest are judged\./);
      results.push(`${ORDER_LISTING} on the local model: ${outcome.status}`);
      await finish(session);
    }

    // 3. No WebGPU: a plain sentence, and the scripted model.
    {
      const session = await openPage(browser, origin, { worker, scenario: "ok", gpu: WITHOUT_WEBGPU });
      const tab = await openPanel(session.page);
      const outcome = await run(tab);
      assert.equal(outcome.state, "scripted");
      assert.match(outcome.line, /has no WebGPU.*runs against the scripted model instead/, outcome.line);
      assert.match(outcome.status, /^Finished: \d+ checks held\.$/, outcome.status);
      assert.deepEqual(workerRequests(session.requests, worker), [], "no WebGPU, so no engine worker");
      results.push(`no WebGPU: ${outcome.line}`);
      await finish(session);
    }

    // 4. The failures, each in words.
    const failures = [
      ["offline", "failed-download", /download of Qwen3 1\.7B failed before it started/],
      ["oom", "failed-memory", /ran out of memory/],
    ];
    for (const [scenario, state, words] of failures) {
      const session = await openPage(browser, origin, { worker, scenario });
      const tab = await openPanel(session.page);
      const outcome = await run(tab);
      assert.equal(outcome.state, state, `${scenario}: ${outcome.line}`);
      assert.match(outcome.line, words);
      assert.match(outcome.status, /^Stopped with an error: /);
      assert.match(outcome.status, words);
      results.push(`${scenario}: ${outcome.line}`);
      await finish(session);
    }
    {
      const session = await openPage(browser, origin, { worker, scenario: "interrupt" });
      const tab = await openPanel(session.page);
      const first = await run(tab);
      assert.equal(first.state, "failed-download");
      assert.match(
        first.line,
        /stopped at 40%\. The parts already downloaded are kept, so Run downloads only the rest\./,
      );
      const second = await run(tab);
      assert.match(second.status, /^Finished against Qwen3 1\.7B/, second.status);
      assert.equal(second.state, "ready");
      results.push(`interrupted, then resumed: ${first.line}`);
      await finish(session);
    }

    // 5. A model that answers in prose instead of the protocol stops the loop, and the report says where.
    {
      const session = await openPage(browser, origin, { worker, scenario: "prose" });
      const tab = await openPanel(session.page);
      const outcome = await run(tab);
      assert.match(outcome.report, /The model stopped mid-loop: the reply was neither a tool call nor an answer/);
      results.push("prose: stopped mid-loop");
      await finish(session);
    }
    return results;
  } finally {
    await browser.close();
    close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    // pnpm passes the `--` of `pnpm check:… -- --channel chrome` through; it separates nothing here.
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    options: {
      playwright: { type: "string", default: process.env.PLAYWRIGHT_CORE },
      channel: { type: "string" },
    },
  });
  const playwright = loadPlaywright(values.playwright === undefined ? undefined : resolve(values.playwright));
  const results = await checkLocalModel(playwright, { channel: values.channel });
  for (const line of results) console.log(`ok - ${line}`);
  console.log(`check:playground-local-model: ${results.length} scenarios passed against a stub engine`);
}
