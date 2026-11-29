// What the stand-ins share for a run against a local model (book plan BK25): the model the frame offers, the base URL
// each SDK's OpenAI-compatible client is given, and the check() such a run uses. sdk-check.ts and ai-sdk-check.ts
// both import it, so a local run behaves the same in our SDK's listings and the AI SDK's.
//
// check() comes from frame-check.ts, which every stand-in shares, except in a run against a local model, when the
// frame offers a model (public/playground/frame.js). A check then reports without throwing, because the examples check
// the scripted model's exact exchange, which a real model is not meant to reproduce, and a throw would end the run
// before the reader sees what the model did.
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

export function check(cond: unknown, msg: string): asserts cond {
  if (frameModel() === undefined) {
    frameCheck(cond, msg);
    return;
  }
  globalThis.__manualPlayground?.check(Boolean(cond), msg);
  console.log(`${cond ? "ok" : "not ok"} - ${msg}`);
}
