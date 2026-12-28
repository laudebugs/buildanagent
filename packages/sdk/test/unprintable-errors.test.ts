// App code can throw anything, and `String()` itself throws for a value such as `Object.create(null)`. Reporting such a
// value must never fail the run, so each place that reads the text of a thrown value is tested with one.
import assert from "node:assert/strict";
import { buildCanonicalApprovalCard } from "@buildanagent/agent-safety";
import {
  type AgentEvent,
  type ContinueOptions,
  continueRun,
  defineTool,
  run,
  type ToolDefinition,
} from "@buildanagent/sdk";
import { otelObserver } from "@buildanagent/sdk/otel";
import { describe, test } from "vitest";
import { calls, pendingOf, processSigner, recordingTool, roundTrip, spyGate, toolTexts } from "./resume-helpers.js";
import { determinism, drive, scripted, text } from "./run-helpers.js";

const NO_TEXT = "it threw a value that has no text form";
const throwUnprintable = (): never => {
  throw Object.create(null);
};
const hookErrorsOf = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event.type === "hook_error" ? [`${event.hook}: ${event.error}`] : []));

const card = () => buildCanonicalApprovalCard({ action: "refund", merchantOrTarget: "order 1" });

/** Pauses a refund for approval, then resumes it with an allow and the given options. */
async function resumeAllowed(options: Partial<ContinueOptions>, approvalCard?: typeof card) {
  const refund = recordingTool("refund");
  const shared = { tools: [refund.tool], signer: processSigner() };
  const first = scripted([calls(["refund", { order: 1 }, "c1"])]);
  const { interceptors } = spyGate();
  const cards = approvalCard === undefined ? {} : { approvalCard };
  const paused = await drive(
    run({ model: first.model, system: "s", input: "Go.", interceptors, ...shared, ...cards, ...determinism() }),
  );
  const [request] = pendingOf(paused.result);
  const next = scripted([text("Done.")]);
  const resolutions = [{ requestId: request?.id ?? "", decision: "allow" as const }];
  const resumed = await drive(
    continueRun(roundTrip(paused.result.context), {
      model: next.model,
      resolutions,
      ...shared,
      ...cards,
      ...determinism(),
      ...options,
    }),
  );
  return { ...resumed, ran: refund.inputs.length };
}

/** Runs one call of `tool` and returns the run with what the model read for the call. */
async function runTool(tool: ToolDefinition, input: unknown = {}) {
  const { model, adapter } = scripted([calls([tool.name, input, "c1"]), text("Done.")]);
  const driven = await drive(run({ model, system: "s", input: "Go.", tools: [tool], ...determinism() }));
  return { ...driven, read: toolTexts(adapter.calls[1]?.context.messages ?? []).c1 };
}

const ANY_INPUT = { type: "object", properties: { order: { type: "integer" } } } as const;
const SETUP = { name: "look", description: "Looks.", inputSchema: ANY_INPUT } as const;

describe("a thrown value without a text form is reported, and the run goes on", () => {
  test("recheck: the approved call is denied", async () => {
    const { result, events, ran } = await resumeAllowed({ recheck: throwUnprintable });
    assert.equal(result.stopReason, "done");
    assert.deepEqual(hookErrorsOf(events), [`recheck: ${NO_TEXT}`]);
    assert.equal(ran, 0);
  });

  test("approvalCard: a card that can't be built again holds the approved call", async () => {
    const { events, ran } = await resumeAllowed({ approvalCard: throwUnprintable }, card);
    assert.ok(hookErrorsOf(events).includes(`approvalCard: ${NO_TEXT}`));
    assert.equal(ran, 0);
  });

  test("sleep: the retry still goes out", async () => {
    const { model } = scripted([{ content: [], error: { kind: "retryable", message: "busy" } }, text("Done.")]);
    const options = { turnRetries: 1, sleep: async () => throwUnprintable() };
    const { result, events } = await drive(run({ model, system: "s", input: "Go.", ...options, ...determinism() }));
    assert.equal(result.stopReason, "done");
    assert.deepEqual(hookErrorsOf(events), [`sleep: ${NO_TEXT}`]);
  });

  test("observer: the run finishes", async () => {
    const { model } = scripted([text("Done.")]);
    const observers = [(event: AgentEvent) => (event.type === "run_start" ? throwUnprintable() : undefined)];
    const { result, events } = await drive(run({ model, system: "s", input: "Go.", observers, ...determinism() }));
    assert.equal(result.stopReason, "done");
    assert.equal(hookErrorsOf(events).length, 1);
    assert.match(hookErrorsOf(events)[0] ?? "", new RegExp(NO_TEXT));
  });

  test("a tool, its repair and its formatError: the model reads an error", async () => {
    const thrown = await runTool(defineTool({ ...SETUP, execute: async () => throwUnprintable() }));
    assert.match(thrown.read ?? "", new RegExp(NO_TEXT));
    const execute = async () => ({ content: [] });
    for (const broken of [{ repair: throwUnprintable }, { formatError: throwUnprintable }]) {
      const { result, read } = await runTool(defineTool({ ...SETUP, execute, ...broken }), { order: "no number" });
      assert.equal(result.stopReason, "done");
      assert.match(read ?? "", /order/);
    }
  });

  test("a schema's validator: the model reads an error", async () => {
    const inputSchema = {
      "~standard": { version: 1, vendor: "test", validate: throwUnprintable, jsonSchema: { input: () => ANY_INPUT } },
    } as never;
    const { result, read } = await runTool(
      defineTool({ ...SETUP, inputSchema, execute: async () => ({ content: [] }) }),
    );
    assert.equal(result.stopReason, "done");
    assert.match(read ?? "", new RegExp(NO_TEXT));
  });

  test("endRun(): the run's span ends", () => {
    let ended = 0;
    const span = { setAttribute: () => undefined, setStatus: () => undefined, end: () => ended++ };
    const observer = otelObserver({
      tracer: { startSpan: () => span } as never,
      childContext: (parent) => parent,
    });
    const model = { provider: "scripted", id: "scripted-model" };
    const start = { type: "run_start", runId: "r1", timestamp: "2026-11-19T12:00:00.000Z", model };
    observer(start as never);
    observer.endRun("r1", Object.create(null));
    assert.equal(ended, 1);
  });
});
