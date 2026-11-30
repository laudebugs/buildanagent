// What the stand-ins share for a run against a local model (book plan BK25): the model the frame offers, the base URL
// each OpenAI-compatible client is given, the `fetch` it sends through, and the check() such a run uses. Google ADK has
// no such client, so its LocalLlm (google-adk-local.ts) takes only the model and calls it directly. Every harness's
// stand-in imports this module, so a local run behaves the same in every harness's listings.
//
// check() comes from frame-check.ts, which every stand-in shares, except in a run against a local model, when the
// frame offers a model (public/playground/frame.js). A check then reports without throwing, because the examples check
// the scripted model's exact exchange, which a real model is not meant to reproduce, and a throw would end the run
// before the reader sees what the model did. A check marked `{ script: true }` is not judged at all in such a run: the
// page shows it as "Script only".
import { createLocalFetch, type LocalFetch } from "../local-model/fetch-shim.js";
import type { BridgeResult, ChatRequest } from "../local-model/types.js";
import { check as frameCheck } from "./frame-check.js";

/** The local model the frame offers, when the run has one. */
export interface FrameModel {
  readonly id: string;
  complete(request: ChatRequest, signal?: AbortSignal): Promise<BridgeResult>;
}

/** The frame's local model, or undefined when the run plays the scripted model. */
export const frameModel = (): FrameModel | undefined =>
  (globalThis.__manualPlayground as { model?: FrameModel } | undefined)?.model;

/** The base URL a local client is given. Nothing serves it: every request goes to the local fetch shim. */
export const LOCAL_BASE_URL = "http://local-model.invalid/v1";

/**
 * The key a local client is given, because the clients refuse to start without one. No request leaves the frame, so
 * it is sent nowhere.
 */
export const LOCAL_API_KEY = "local-model";

/**
 * The options both OpenAI-based clients (OpenAI Agents' and LangChain's) are built with. The clients refuse to start in a
 * browser unless told so; nothing leaves the frame, since every request ends in the fetch shim. No retries: a failed
 * local call fails the same way again, and the reader should see it at once.
 */
export const LOCAL_CLIENT_OPTIONS = { apiKey: LOCAL_API_KEY, maxRetries: 0, dangerouslyAllowBrowser: true } as const;

/** The `fetch` a local client sends through: the local fetch shim over the frame's model. */
export const frameFetch = (local: FrameModel): LocalFetch =>
  createLocalFetch({ bridge: { name: "frame", complete: local.complete }, baseURL: LOCAL_BASE_URL });

export function check(cond: unknown, msg: string, mark?: { script: boolean }): asserts cond {
  if (frameModel() === undefined) {
    frameCheck(cond, msg, mark);
    return;
  }
  // A check marked script-only holds only because the scripted model's replies force it, so a real model's run says
  // nothing about it: it is reported as skipped, in TAP's skip form, and its condition is not judged.
  if (mark?.script === true) {
    globalThis.__manualPlayground?.check(true, msg, true);
    console.log(`ok - ${msg} # SKIP script only`);
    return;
  }
  globalThis.__manualPlayground?.check(Boolean(cond), msg);
  console.log(`${cond ? "ok" : "not ok"} - ${msg}`);
}
