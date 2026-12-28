/**
 * Checks on what an interceptor returned. A hook that returns the wrong shape is a programmer error, so each check
 * throws an `SdkError` with code `invalid_hook_result` rather than failing closed: a typo in a gate must be loud.
 */
import type { AssistantMessage, ContentBlock, Message, Model } from "@buildanagent/gateway";
import { SdkError } from "./errors.js";
import type { ConfirmDecision, GateDecision, ModelCallPatch, ModelCallStop, StopDecision } from "./hooks.js";
import { isContentList } from "./tools/pipeline.js";

function invalid(hook: string, problem: string): never {
  throw new SdkError("invalid_hook_result", `${hook} ${problem}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMessage(value: unknown): value is Message {
  if (!isObject(value)) return false;
  if (value.role === "tool") return typeof value.callId === "string" && Array.isArray(value.content);
  return (value.role === "user" || value.role === "assistant") && Array.isArray(value.content);
}

/** Checks a list of messages and returns a copy of it. */
export function checkMessages(hook: string, value: unknown): Message[] {
  if (!Array.isArray(value) || !value.every(isMessage)) {
    invalid(hook, "must return a list of messages, each with a role and content");
  }
  return [...value];
}

/** Checks a `beforeModelCall` return that carries `stop`: its text is not blank, and nothing else comes with it. */
function checkStop(value: Record<string, unknown>): ModelCallStop {
  const { stop } = value;
  if (typeof stop !== "string" || stop.trim() === "")
    invalid("beforeModelCall", "returned a stop that is blank or not text");
  if (stop === "hook" || stop === "no_progress") {
    invalid("beforeModelCall", `returned the stop text "${stop}", which shouldStop uses for its own stops`);
  }
  if (Object.keys(value).some((key) => key !== "stop" && value[key] !== undefined)) {
    invalid("beforeModelCall", "returned stop with other fields, so return it alone");
  }
  return { stop };
}

/** Whether a checked `beforeModelCall` return is a stop and not a patch. */
export function isModelCallStop(value: ModelCallPatch | ModelCallStop): value is ModelCallStop {
  return typeof value.stop === "string";
}

/** Checks `beforeModelCall`'s return value: nothing, a stop, or a patch of well-formed fields. */
export function checkModelPatch(value: unknown): ModelCallPatch | ModelCallStop | undefined {
  if (value === undefined) return undefined;
  if (!isObject(value)) invalid("beforeModelCall", "must return a patch object or nothing");
  if (value.stop !== undefined) return checkStop(value);
  const { system, messages, activeTools, model, options } = value;
  if (system !== undefined && typeof system !== "string")
    invalid("beforeModelCall", "returned a system that is not a string");
  if (messages !== undefined) checkMessages("beforeModelCall", messages);
  if (activeTools !== undefined && !(Array.isArray(activeTools) && activeTools.every((n) => typeof n === "string"))) {
    invalid("beforeModelCall", "returned activeTools that is not a list of tool names");
  }
  if (model !== undefined && typeof (model as Partial<Model> | null)?.stream !== "function") {
    invalid("beforeModelCall", "returned a model that is not from createModel()");
  }
  if (options !== undefined && !isObject(options))
    invalid("beforeModelCall", "returned options that are not an object");
  return value as ModelCallPatch;
}

/** Checks `afterModelCall`'s return value and returns the replacement message, if there is one. */
export function checkReplacement(value: unknown): AssistantMessage | undefined {
  if (value === undefined) return undefined;
  if (!isObject(value)) invalid("afterModelCall", "must return { message } or nothing");
  const { message } = value;
  if (message === undefined) return undefined;
  if (!isObject(message) || message.role !== "assistant" || !Array.isArray(message.content)) {
    invalid("afterModelCall", "returned a message that is not an assistant message");
  }
  return message as unknown as AssistantMessage;
}

/**
 * Checks the fields an `ask` adds, so a gate's own mistake is reported as one and not as a signer that failed.
 * `policyVersion` is signed, so it must be a non-empty, well-formed string; `reason` is display text, which the pause
 * leaves out when it is blank.
 */
function checkAsk(value: Record<string, unknown>): void {
  const { reason, policyVersion } = value;
  if (reason !== undefined && typeof reason !== "string") {
    invalid("beforeToolCall", "returned ask with a reason that is not a string");
  }
  if (
    policyVersion !== undefined &&
    (typeof policyVersion !== "string" || policyVersion === "" || !policyVersion.isWellFormed())
  ) {
    invalid("beforeToolCall", "returned ask with a policyVersion that is not a non-empty, well-formed string");
  }
}

function checkDenyReason(reason: unknown): void {
  if (typeof reason !== "string") invalid("beforeToolCall", "returned deny without a reason");
}

/** Checks `beforeToolCall`'s decision. */
export function checkDecision(value: unknown): GateDecision {
  if (!isObject(value)) invalid("beforeToolCall", "must return a decision: allow, deny or ask");
  const { decision, reason } = value;
  if (decision !== "allow" && decision !== "deny" && decision !== "ask") {
    invalid("beforeToolCall", `returned the decision ${JSON.stringify(decision)}; it must be allow, deny or ask`);
  }
  if (decision === "deny") checkDenyReason(reason);
  if (decision === "ask") checkAsk(value);
  checkConfirm(decision, value.confirm);
  checkRecheck(decision, value.recheck);
  return value as unknown as GateDecision;
}

/** Only an allow has a call left to confirm, so a `confirm` anywhere else would never be asked. */
function checkConfirm(decision: GateDecision["decision"], confirm: unknown): void {
  if (confirm === undefined) return;
  if (decision !== "allow") invalid("beforeToolCall", `returned ${decision} with a confirm; only an allow takes one`);
  if (typeof confirm !== "function") invalid("beforeToolCall", "returned a confirm that is not a function");
}

/** A `recheck` looks at a call after a person's yes, and nobody is asked about a call that a gate denied. */
function checkRecheck(decision: GateDecision["decision"], recheck: unknown): void {
  if (recheck === undefined) return;
  if (decision === "deny") invalid("beforeToolCall", "returned deny with a recheck; only an ask or an allow takes one");
  if (typeof recheck !== "function") invalid("beforeToolCall", "returned a recheck that is not a function");
}

/** Checks what an allow's `confirm` returned. */
export function checkConfirmDecision(value: unknown): ConfirmDecision | undefined {
  if (value === undefined) return undefined;
  if (!isObject(value) || (value.decision !== "ask" && value.decision !== "deny")) {
    invalid("beforeToolCall", "returned a confirm that gave something other than an ask, a deny or nothing");
  }
  if (value.decision === "deny") {
    checkDenyReason(value.reason);
  } else {
    if (value.input !== undefined) invalid("beforeToolCall", "returned a confirm whose ask replaces the input");
    checkAsk(value);
  }
  checkRecheck(value.decision, value.recheck);
  return value as unknown as ConfirmDecision;
}

/** Checks `afterToolCall`'s patch. */
export function checkResultPatch(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  if (!isObject(value)) invalid("afterToolCall", "must return a patch object or nothing");
  if ("outcome" in value) invalid("afterToolCall", "returned an outcome; replace content instead");
  for (const flag of ["isError", "terminate"] as const) {
    if (value[flag] !== undefined && typeof value[flag] !== "boolean") {
      invalid("afterToolCall", `returned ${flag} that is not a boolean`);
    }
  }
  return value;
}

/** What the run does after `shouldStop`. */
export type StopVerdict =
  | { readonly kind: "none" }
  | { readonly kind: "stop"; readonly stoppedBy: string }
  | { readonly kind: "no_progress"; readonly reason: string }
  | { readonly kind: "continue"; readonly content: ContentBlock[] };

// The continue content becomes a user message in the transcript, so a malformed block would fail a later request far
// from the hook that returned it.
function continueContent(value: string | readonly ContentBlock[]): ContentBlock[] {
  if (typeof value === "string") return [{ type: "text", text: value }];
  if (!isContentList(value)) {
    invalid("shouldStop", "returned a continue that is neither text nor a list of text and image blocks");
  }
  return [...value];
}

/** Checks `shouldStop`'s decision and turns it into a verdict. */
export function checkStopDecision(value: unknown): StopVerdict {
  if (value === true) return { kind: "stop", stoppedBy: "hook" };
  if (value === false) return { kind: "none" };
  if (!isObject(value)) invalid("shouldStop", "must return a boolean, { continue } or { stop, reason }");
  const decision = value as Exclude<StopDecision, boolean>;
  if ("continue" in decision) return { kind: "continue", content: continueContent(decision.continue) };
  if (typeof decision.reason !== "string" || (decision.stop !== "hook" && decision.stop !== "no_progress")) {
    invalid("shouldStop", 'returned a stop that is not { stop: "hook" | "no_progress", reason }');
  }
  return decision.stop === "hook"
    ? { kind: "stop", stoppedBy: decision.reason }
    : { kind: "no_progress", reason: decision.reason };
}
