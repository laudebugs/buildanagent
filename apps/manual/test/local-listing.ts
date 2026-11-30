// What the third-party harnesses' local-model tests share (book plan BK25): a stand-in engine that replays Qwen3
// 1.7B's recorded output on the weather tool loop (recorded-tool-loop.ts) through the manual JSON bridge, and a
// runner that bundles a listing as the playground's build does and runs it against that engine as the frame's model.
// No engine runs and nothing leaves the process.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type BuildOptions, build } from "esbuild";
import { vi } from "vitest";
import { buildOptions, harnessOf } from "../src/playground/bundle.js";
import { MAX_OUTPUT_TOKENS } from "../src/playground/local-model/engine-service.js";
import { manualBridge } from "../src/playground/local-model/manual-bridge.js";
import type { ChatRequest, EngineRequest } from "../src/playground/local-model/types.js";
import type { FrameModel } from "../src/playground/shims/local-frame.js";
import { recordedToolLoop } from "./recorded-tool-loop.js";

export const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

const RECORDED = recordedToolLoop();
/** The recorded answer's text, "The weather in Lisbon is 21°C.", which no listing's scripted answer matches. */
export const RECORDED_ANSWER = (JSON.parse(RECORDED.answer.slice(RECORDED.answer.indexOf("{"))) as { text: string })
  .text;

/**
 * The manual bridge over a stand-in engine that replays the recorded output: the tool call until a tool's result is
 * in the conversation, then the answer. The recording calls our SDK's `weather` tool, so the call is renamed to
 * `toolName`, the tool the listing under test offers; its arguments, `{ city: "Lisbon", unit: "C" }`, are the model's
 * own. It keeps each request the engine received.
 */
export function replayBridge(toolName = "get_weather") {
  const call = RECORDED.call.replace('"name": "weather"', `"name": ${JSON.stringify(toolName)}`);
  if (call === RECORDED.call && toolName !== "weather") {
    throw new Error("the recorded tool call no longer names the weather tool");
  }
  const engineRequests: EngineRequest[] = [];
  const bridge = manualBridge(
    async (request) => {
      engineRequests.push(request);
      const last = request.messages.at(-1)?.content ?? "";
      const content = last.includes("<tool_response") ? RECORDED.answer : call;
      return {
        choices: [{ message: { content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 200, completion_tokens: 30, total_tokens: 230 },
      };
    },
    { maxTokens: MAX_OUTPUT_TOKENS },
  );
  return { bridge, engineRequests };
}

/** What a listing did in a local run: the requests its model received, its checks and the error it ended on, if any. */
export interface ListingRun {
  readonly models: ChatRequest[];
  readonly checks: { ok: boolean; message: string; skipped?: true }[];
  readonly error?: unknown;
}

/**
 * Bundles `entry` into `file` with the playground's build options for `harness`, so the harness's stand-ins take the
 * place of its lib/check and its testing module, and imports the bundle.
 */
export async function importBundle<T>(
  file: string,
  harness: string,
  entry: Pick<BuildOptions, "entryPoints" | "stdin">,
): Promise<T> {
  const result = await build({ ...buildOptions(repoRoot, harness, harnessOf(harness)), ...entry, outfile: file });
  writeFileSync(file, result.outputFiles[0]?.text ?? "");
  return (await import(/* @vite-ignore */ pathToFileURL(file).href)) as T;
}

/** Bundles an example into `work` as the playground's build bundles it and runs it against `bridge` as the frame's model. */
export async function runListing(
  work: string,
  harness: string,
  name: string,
  bridge: { complete: FrameModel["complete"] },
): Promise<ListingRun> {
  const file = join(work, `${harness.replace("/", "-")}-${name}.mjs`);
  const entryPoints = [join(repoRoot, harness, "examples", `${name}.ts`)];
  const models: ChatRequest[] = [];
  const checks: ListingRun["checks"] = [];
  const frame = globalThis as { __manualPlayground?: unknown };
  frame.__manualPlayground = {
    check: (ok: boolean, message: string, skipped?: boolean) =>
      checks.push(skipped === true ? { ok, message, skipped: true } : { ok, message }),
    model: {
      id: "qwen3-1.7b",
      complete: (request: ChatRequest, signal?: AbortSignal) => {
        models.push(request);
        return bridge.complete(request, signal);
      },
    },
  };
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await importBundle(file, harness, { entryPoints });
    return { models, checks };
  } catch (error) {
    return { models, checks, error };
  } finally {
    log.mockRestore();
    delete frame.__manualPlayground;
  }
}
