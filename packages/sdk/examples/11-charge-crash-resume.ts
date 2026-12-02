// A crash between a write and its record, on our SDK and @buildanagent/agent-safety. The first attempt's record never
// settles, so the store keeps it as "started"; a later run reads that as `unknown`, asks the server under the same key
// and finds the write already there. The server sees one write. The book's Chapter 17 lists it beside the Vercel AI SDK.
import { effectKey, memoryEffectStore } from "@buildanagent/agent-safety";
import { run } from "@buildanagent/sdk";
import { type ChargeDeps, chargeKey, chargeTool, SCOPE, stateOf } from "./charge-tool.js";
import { check, scripted } from "./lib/check.js";
import { DECLINED_ORDER, startFakePayments } from "./lib/fake-payments.js";

const HOUR_MS = 3_600_000;
const ORDER = 42;
const payments = await startFakePayments();
const store = memoryEffectStore();
let clock = Date.parse("2026-11-22T10:00:00Z");
/** How many write requests (POSTs) the server has seen; a function, so each check reads it anew. */
const writeRequests = () => payments.posts.length;
const written = () => payments.writes.size;
const deps: ChargeDeps = { base: payments.base, store, now: () => clock };

/** One run that charges `order`, under a fresh tool call id; resolves with what the model read about the charge. */
async function charge(order: number, callId: string, withStore = store): Promise<string> {
  const call = { type: "tool_call", callId, name: "charge", input: { order } } as const;
  const { adapter, model } = scripted([{ content: [call] }, { content: [{ type: "text", text: "Done." }] }]);
  await run({
    model,
    system: "Charge orders.",
    tools: [chargeTool({ ...deps, store: withStore })],
    input: "Charge it.",
  }).result;
  const read = adapter.calls[1]?.context.messages.find((m) => m.role === "tool");
  return read?.content.map((block) => (block.type === "text" ? block.text : "")).join("") ?? "";
}
/** True for the applied outcome's text; the unknown outcome's text also says "took effect", so it is excluded. */
const reportsApplied = (text: string) => text.includes("took effect") && !text.includes("not known");
/** The effect key of a charge: with a business key it holds only the tenant and the order. */
const keyOf = (order: number) => effectKey({ ...SCOPE, toolCallId: "any" }, chargeKey(order));

try {
  check(reportsApplied(await charge(7, "call-1")), "a normal write reports applied", { script: true });
  check(written() === 1, "the server wrote once", { script: true });
  const repeat = await charge(7, "call-2");
  check(reportsApplied(repeat) && writeRequests() === 1, "a repeat is answered from its record", { script: true });
  check((await charge(DECLINED_ORDER, "call-3")).includes("did not take effect"), "a declined write is not_applied", {
    script: true,
  });
  await charge(DECLINED_ORDER, "call-4");
  check(payments.posts.filter((p) => p.order === DECLINED_ORDER).length === 1, "a decline is not sent again", {
    script: true,
  });

  // #region crash
  // The store's settle() never returns once the server has answered: the process died before it recorded the result.
  let reached!: () => void;
  const settleReached = new Promise<void>((done) => (reached = done));
  const dying = {
    ...store,
    settle: () => {
      reached();
      return new Promise<boolean>(() => {});
    },
  };
  // This run is abandoned on purpose: once the server answers, settle() never returns, as in a killed process. A model
  // that never charges ends the run without reaching settle(), so the wait also stops when the run ends.
  const abandoned = charge(ORDER, "call-5", dying).catch(() => "");
  await Promise.race([settleReached, abandoned]);
  check(written() === 2, "the server had already written for order 42", { script: true }); // book:note written
  check((await stateOf(store, await keyOf(ORDER))) === "unknown", "the record says started, so the state is unknown", {
    script: true,
  });
  // #endregion
  check((await charge(ORDER, "call-6")).includes("not known"), "while the lease is live a second run answers unknown", {
    script: true,
  });
  check(writeRequests() === 3, "and sends nothing", { script: true });

  // #region resume
  // The lease has lapsed. A fresh run, with a fresh call id, finds the record and asks the server before it writes.
  clock += HOUR_MS;
  check(reportsApplied(await charge(ORDER, "call-7")), "the resume reconciles to applied", { script: true }); // book:note resume
  check(payments.posts.filter((p) => p.order === ORDER).length === 1, "the server received one write for order 42", {
    script: true,
  });
  check((await stateOf(store, await keyOf(ORDER))) === "applied", "the record is settled as applied", { script: true });
  // #endregion
} finally {
  await payments.close();
}
