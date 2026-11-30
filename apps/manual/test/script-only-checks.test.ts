// The script-only mark on a check (book plan BK25): `check(cond, msg, { script: true })`. Against the scripted model,
// in frame-check.ts and in local-frame.ts when the frame offers no model, a marked check is judged like any other and
// throws when it fails. In a run against a local model, local-frame.ts skips it without judging its condition, prints
// TAP's skip line and reports it to the page as skipped, and renderRun() shows it as "Script only", counted apart.
// The last test bundles packages/sdk/examples/05-order-status-tool.ts as the playground's build does and runs it
// against a stand-in engine through the manual JSON bridge. Nothing leaves the process.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { Window } from "happy-dom";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { buildOptions, harnessOf } from "../src/playground/bundle.js";
import type { PlaygroundRun } from "../src/playground/host.js";
import { MAX_OUTPUT_TOKENS } from "../src/playground/local-model/engine-service.js";
import { manualBridge } from "../src/playground/local-model/manual-bridge.js";
import type { ChatRequest } from "../src/playground/local-model/types.js";
import { check as frameCheck } from "../src/playground/shims/frame-check.js";
import { check as localCheck } from "../src/playground/shims/local-frame.js";
import { renderRun } from "../src/scripts/playground-dom.js";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "manual-script-only-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

type Reported = [ok: boolean, message: string, skipped?: boolean];

/** A frame model that must never be asked: these checks run with no model call. */
const UNASKED = { id: "qwen3-1.7b", complete: () => Promise.reject(new Error("no model call expected")) };

/** Sets the frame's sink, with `model` as its local model when given, and returns what it is told and logged. */
function frame(model?: unknown) {
  const reported: Reported[] = [];
  const logged: string[] = [];
  const sink: Record<string, unknown> = { check: (...args: Reported) => reported.push(args) };
  if (model !== undefined) sink.model = model;
  (globalThis as { __manualPlayground?: unknown }).__manualPlayground = sink;
  vi.spyOn(console, "log").mockImplementation((line: unknown) => {
    logged.push(String(line));
  });
  return { reported, logged };
}

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { __manualPlayground?: unknown }).__manualPlayground;
});

describe("a check marked script-only", () => {
  it("is judged on the scripted model: it prints ok when it holds and throws when it fails", () => {
    const { reported, logged } = frame();
    frameCheck(true, "held", { script: true });
    expect(() => frameCheck(false, "broken", { script: true })).toThrow("ASSERTION FAILED: broken");
    expect(reported).toEqual([
      [true, "held"],
      [false, "broken"],
    ]);
    expect(logged).toEqual(["ok - held"]);
  });

  it("is judged by local-frame.ts too when the frame offers no model", () => {
    const { reported, logged } = frame();
    localCheck(true, "held", { script: true });
    expect(() => localCheck(false, "broken", { script: true })).toThrow("ASSERTION FAILED: broken");
    expect(reported).toEqual([
      [true, "held"],
      [false, "broken"],
    ]);
    expect(logged).toEqual(["ok - held"]);
  });

  it("is skipped in a local run: not judged, reported as skipped, and printed in TAP's skip form", () => {
    const { reported, logged } = frame(UNASKED);
    localCheck(false, "the script's bad call comes back as an error", { script: true });
    localCheck(true, "the script's retry holds", { script: true });
    expect(reported).toEqual([
      [true, "the script's bad call comes back as an error", true],
      [true, "the script's retry holds", true],
    ]);
    expect(logged).toEqual([
      "ok - the script's bad call comes back as an error # SKIP script only",
      "ok - the script's retry holds # SKIP script only",
    ]);
  });

  it("leaves an unmarked check judged in a local run, reported without a throw", () => {
    const { reported, logged } = frame(UNASKED);
    localCheck(false, "the answer names the order");
    localCheck(true, "the tool is offered");
    expect(reported).toEqual([
      [false, "the answer names the order"],
      [true, "the tool is offered"],
    ]);
    expect(logged).toEqual(["not ok - the answer names the order", "ok - the tool is offered"]);
  });
});

describe("renderRun()", () => {
  const window = new Window();
  const document = window.document as unknown as Document;

  /** The run rendered into a fresh element, as its summary and each check's verdict. */
  function rendered(run: PlaygroundRun) {
    vi.stubGlobal("document", document);
    const target = document.createElement("div");
    renderRun(target, run);
    return {
      summary: target.querySelector(".playground__status")?.textContent,
      verdicts: [...target.querySelectorAll(".playground__check")].map((item) => [
        item.className,
        item.querySelector(".playground__verdict")?.textContent,
      ]),
      note: target.querySelector(".playground__note")?.textContent,
    };
  }

  const model = { label: "Qwen3 1.7B", calls: 2, toolCalls: 1, badCalls: 0, answered: true };

  it("labels a local run's checks Held, Not held or Script only, and counts the skipped ones apart", () => {
    const { summary, verdicts, note } = rendered({
      status: "done",
      logs: [],
      model,
      checks: [
        { ok: true, message: "a" },
        { ok: false, message: "b" },
        { ok: true, message: "c", skipped: true },
        { ok: true, message: "d", skipped: true },
      ],
    });
    expect(summary).toBe(
      "Finished against Qwen3 1.7B on this device: 2 model calls, 1 tool call, valid, ending in an answer. " +
        "1 check held, 1 not held, 2 script only.",
    );
    expect(verdicts).toEqual([
      ["playground__check", "Held"],
      ["playground__check playground__check--failed", "Not held"],
      ["playground__check playground__check--skipped", "Script only"],
      ["playground__check playground__check--skipped", "Script only"],
    ]);
    expect(note).toBe(
      "Checks written for the scripted model's exact replies are marked Script only and skipped; the rest are judged.",
    );
  });

  it("leaves a scripted run's labels and summary as they were: Held and Failed, nothing script only", () => {
    const { summary, verdicts } = rendered({
      status: "done",
      logs: [],
      checks: [
        { ok: true, message: "a" },
        { ok: false, message: "b" },
      ],
    });
    expect(summary).toBe("Finished: 1 check held, 1 failed and caught.");
    expect(verdicts).toEqual([
      ["playground__check", "Held"],
      ["playground__check playground__check--failed", "Failed"],
    ]);
  });
});

describe("05-order-status-tool.ts in a local run", () => {
  it("judges the checks that hold on any model and shows the script's own as script only", async () => {
    // The engine calls the tool with a valid id, then answers once the tool's result is in the conversation.
    const bridge = manualBridge(
      async (request) => {
        const last = request.messages.at(-1)?.content ?? "";
        const content = last.includes("<tool_response")
          ? '{"type": "answer", "text": "Order A-1 has shipped."}'
          : '{"type": "tool_call", "name": "get_order_status", "arguments": {"orderId": "A-1"}}';
        return {
          choices: [{ message: { content }, finish_reason: "stop" }],
          usage: { prompt_tokens: 200, completion_tokens: 30, total_tokens: 230 },
        };
      },
      { maxTokens: MAX_OUTPUT_TOKENS },
    );
    const harness = "packages/sdk";
    const file = join(work, "05-order-status-tool.mjs");
    const result = await build({
      ...buildOptions(repoRoot, harness, harnessOf(harness)),
      entryPoints: [join(repoRoot, harness, "examples", "05-order-status-tool.ts")],
      outfile: file,
    });
    writeFileSync(file, result.outputFiles[0]?.text ?? "");
    const { reported, logged } = frame({
      id: "qwen3-1.7b",
      complete: (request: ChatRequest, signal?: AbortSignal) => bridge.complete(request, signal),
    });
    await import(/* @vite-ignore */ pathToFileURL(file).href);
    const judged = reported.filter(([, , skipped]) => skipped !== true);
    expect(judged).toEqual([
      [true, "the model is offered the tool by name"],
      [true, "the Zod schema becomes a JSON Schema whose orderId field is a required string"],
      [true, "execute() ran, and only for valid calls"],
    ]);
    expect(reported.filter(([, , skipped]) => skipped === true)).toHaveLength(7);
    expect(logged).toContain("ok - three model calls in all: the bad call, the retry, the answer # SKIP script only");
  });
});
