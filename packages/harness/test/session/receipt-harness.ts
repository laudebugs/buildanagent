// A session whose harness writes receipts, with a scripted model, and what the receipt tests do with it.
import assert from "node:assert/strict";
import { pendingPayload } from "@buildanagent/agent-safety";
import { type Check, createChecks, createPermissionPipeline } from "@buildanagent/harness/permissions";
import type { CheckResult } from "@buildanagent/harness/permissions/node";
import type { Harness, ReceiptSettings } from "@buildanagent/harness/server";
import { createApprovals, openSession, runTurn, type Session, type SessionEntry } from "@buildanagent/harness/session";
import { hmacSigner } from "@buildanagent/sdk";
import { codeCallHarness, FIXTURE_KEYS } from "../permissions/code-call-fixture.js";
import { type Backend, memoryBackend } from "./memory-backend.js";
import { receiptStore } from "./receipt-helpers.js";
import { KEY, say } from "./session-helpers.js";

export type Steps = NonNullable<NonNullable<Parameters<typeof codeCallHarness>[0]>["steps"]>;

export const calls = (...made: [callId: string, name: string][]) => ({
  content: made.map(([callId, name]) => ({ type: "tool_call" as const, callId, name, input: { orderId: "o1" } })),
});
/** One turn in which the model calls the `export` tool, a write that reports `applied`, and then answers. */
export const exporting = (callId = "c1") => [calls([callId, "export"]), say("Exported.")];

/** A harness that writes receipts, with a scripted model. */
export async function setUp(steps: Steps, receipts: Partial<ReceiptSettings> = {}) {
  const kept = receiptStore();
  const { harness: plain, runs } = await codeCallHarness({ steps, exportBytes: 100 });
  const harness: Harness = { ...plain, receipts: { ...kept.settings, ...receipts } };
  const backend = memoryBackend();
  const session = await openSession({ ...backend, key: KEY });
  return { ...kept, plain, harness, runs, backend, session };
}

export const input = { orderId: "o1" };
export const go = (session: Session, harness: Harness) => runTurn(session, harness, { input: "Go." });

export async function answer(
  session: Session,
  harness: Harness,
  decision: "allow" | "deny" = "allow",
  options: { sticky?: "session" } = {},
) {
  const approvals = createApprovals(harness);
  const [pending] = await approvals.pending(session);
  assert.ok(pending !== undefined, "a call waits");
  return approvals.resolve(session, [{ requestId: pending.request.id, decision, by: "ada" }], options);
}

export const loadAll = async (backend: Backend, sessionId = KEY.sessionId): Promise<SessionEntry[]> => {
  const found: SessionEntry[] = [];
  for await (const entry of backend.store.load({ userId: KEY.userId, sessionId })) found.push(entry);
  return found;
};

/** The log as it was before its entry `at`, in a new backend: what a process that died there leaves. */
export async function cutBefore(backend: Backend, at: (entry: SessionEntry) => boolean): Promise<Backend> {
  const all = await loadAll(backend);
  const cut = all.findIndex(at);
  assert.ok(cut > 0, "the log has the entry to cut before");
  const crashed = memoryBackend();
  await crashed.store.append(
    KEY,
    all.slice(0, cut).map(({ seq: _seq, ...entry }) => entry),
  );
  return crashed;
}

/**
 * The log as an earlier version wrote it when the model used an id again: each call of `ids` has the id beside it
 * instead of its own, and its request is signed for that id. A turn of this version gives every call its own id.
 */
export async function withSharedIds(backend: Backend, ids: Readonly<Record<string, string>>): Promise<Backend> {
  const signer = hmacSigner(FIXTURE_KEYS);
  const shared = memoryBackend();
  for (const { seq: _seq, ...entry } of await loadAll(backend)) {
    let text = JSON.stringify(entry);
    for (const [own, id] of Object.entries(ids)) text = text.replaceAll(`"callId":"${own}"`, `"callId":"${id}"`);
    const renamed = JSON.parse(text) as typeof entry;
    if (renamed.type === "approval_requested") {
      const signature = await signer.sign(pendingPayload(renamed.request));
      await shared.store.append(KEY, [{ ...renamed, request: { ...renamed.request, signature } }]);
    } else {
      await shared.store.append(KEY, [renamed]);
    }
  }
  return shared;
}

/** The whole log in a new backend: what another process finds after this one ended as it should. */
export async function movedTo(backend: Backend): Promise<Backend> {
  const moved = memoryBackend();
  await moved.store.append(
    KEY,
    (await loadAll(backend)).map(({ seq: _seq, ...entry }) => entry),
  );
  return moved;
}

/** `harness` with checks on `tools`, which answer with `results` in turn and get `evidence()`. */
export async function withChecks(
  harness: Harness,
  tools: Check["tools"],
  results: readonly CheckResult[],
  evidence: () => unknown = () => "the page",
): Promise<Harness> {
  const left = [...results];
  const { hook } = await createChecks({
    checks: [{ id: "price", file: "/checks/price.mjs", tools }],
    createRunner: async () => ({ run: async () => left.shift() as CheckResult }),
    evidence,
    registry: harness.registry,
  });
  const pipeline = createPermissionPipeline(
    {
      mode: "default",
      interactive: true,
      policyVersion: "p1",
      hooks: [hook],
      ask: [{ tool: "refund" }],
      allow: [{ tool: "export" }, { tool: "cancel" }, { tool: "lookup" }],
    },
    harness.registry,
  );
  return { ...harness, pipeline };
}
