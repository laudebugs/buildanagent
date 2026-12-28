// Session logs for the say-do tests, written entry by entry: a call, what decided it and what came of it.
import type {
  ActionProof,
  ActionProofs,
  SessionEntry,
  SessionLog,
  ToolResultEntry,
} from "@buildanagent/harness/session";
import { canonicalInputHash } from "@buildanagent/sdk";

type Outcome = NonNullable<ToolResultEntry["outcome"]>;
type Body = { readonly type: SessionEntry["type"]; readonly origin?: string } & Record<string, unknown>;

/** Gives the bodies ids (`e0`, `e1`, ...) and a chain of parents, as a store would. A `parentId` starts a branch. */
export const logOf = (sessionId: string, ...bodies: readonly (Body | readonly Body[])[]): SessionLog => ({
  sessionId,
  entries: bodies.flat().map(
    (body, seq) =>
      ({
        origin: "harness",
        parentId: seq === 0 ? null : `e${seq - 1}`,
        ...body,
        id: `e${seq}`,
        seq,
        timestamp: "2026-12-28T00:00:00.000Z",
      }) as unknown as SessionEntry,
  ),
});

export const turnStart = (mode: "run" | "continue" = "run"): Body => ({
  type: "turn_start",
  runId: "r",
  mode,
  system: "s",
});
export const turnEnd = (stopReason = "done"): Body => ({ type: "turn_end", runId: "r", stopReason, steps: 1 });

export const order = (item: string, total: number) => ({ item, total });

/** The call of a tool, in a message of its own unless `messageId` is given. */
export const call = (callId: string, input: unknown, tool = "place_order", messageId = `m-${callId}`): Body => ({
  type: "message_block",
  origin: "model",
  messageId,
  role: "assistant",
  index: 0,
  block: { type: "tool_call", callId, name: tool, input },
});

export const result = (callId: string, outcome?: Outcome, more: object = {}): Body => ({
  type: "tool_result",
  origin: "tool",
  callId,
  tool: "place_order",
  content: [{ type: "text", text: "ok" }],
  isError: false,
  ...(outcome === undefined ? {} : { outcome }),
  trust: "trusted",
  ...more,
});

export const decision = async (
  callId: string,
  kind: "allow" | "deny" | "ask",
  input: unknown,
  tool = "place_order",
): Promise<Body> => ({
  type: "permission_decision",
  callId,
  tool,
  decision: kind,
  policyVersion: "1",
  inputHash: await canonicalInputHash(input),
});

/** A request to a person. `outcome` is what a tool had done when it asked. */
export const asked = (callId: string, input: unknown, more: { kind?: string; tool?: string; outcome?: Outcome } = {}) =>
  ({
    type: "approval_requested",
    request: { id: `q-${callId}`, kind: more.kind ?? "approval", callId, tool: more.tool ?? "place_order" },
    input,
    ...(more.outcome === undefined ? {} : { outcome: more.outcome }),
  }) satisfies Body;

export const answered = (callId: string, answer: object, more: object = {}): Body => ({
  type: "approval_resolved",
  origin: "user",
  resolution: { requestId: `q-${callId}`, ...answer },
  ...more,
});

/** The error result of a call that never ran, as the SDK writes it. */
export const refused = (callId: string, details: object): Body => result(callId, undefined, { isError: true, details });

export const helperLink = (childSession: string): Body => ({
  type: "subagent_link",
  childSession,
  spawningCallId: "spawn",
});

/** A call that was placed, with its result. */
export const placed = (callId: string, item: string, total: number, outcome: Outcome | undefined = "applied") => [
  call(callId, order(item, total)),
  result(callId, outcome),
];

export const PROOFS: ActionProofs = {
  order: {
    tools: ["place_order"],
    read: ({ input }) => {
      const { item, total } = input as { item?: string; total?: number };
      return {
        ...(item === undefined ? {} : { target: item }),
        ...(total === undefined ? {} : { amount: total, currency: "USD" }),
      };
    },
  },
  payment: { tools: ["pay"] },
};

/** The same proofs for an app that can compare targets: here, only equal texts name the same item. */
export const PROOFS_WITH_TARGETS: ActionProofs = {
  ...PROOFS,
  order: { ...(PROOFS.order as ActionProof), sameTarget: (claimed, logged) => claimed === logged },
};
