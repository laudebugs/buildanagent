// Random conversations in which an email tool fails in every way it can. A small model of the rule follows along: it
// knows which writes are open, and checks each email that starts and the list that each run leaves. The seeds are fixed,
// so a failure comes back.
import assert from "node:assert/strict";
import { writeOutcome } from "@buildanagent/agent-safety";
import {
  blockingApprovals,
  type Context,
  composeInterceptors,
  continueRun,
  defineTool,
  type Interceptors,
  type OpenWrite,
  type RunResult,
  run,
  type ToolContext,
  type ToolResult,
} from "@buildanagent/sdk";
import { type ScriptStep, sequentialIds } from "@buildanagent/sdk/testing";
import { describe, test } from "vitest";
import { calls, processSigner, roundTrip, toolTexts } from "./resume-helpers.js";
import { determinism, drive, scripted, text } from "./run-helpers.js";

type Input = { readonly to: string };
type Settled = OpenWrite["settled"];

const operation = "send_email";
const next = "Check the outbox.";
const LIMIT = 100;
const GATE_REASON = "Emails need a yes.";
const PEOPLE = ["ada", "bob", "carol"];

/** Random choices that are the same for one seed (mulberry32). */
function dice(seed: number) {
  let state = seed;
  const roll = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const chance = (share: number) => roll() < share;
  const pick = <T>(options: readonly T[]): T => options[Math.floor(roll() * options.length)] as T;
  return { chance, pick };
}

interface Asked {
  readonly callId: string;
  readonly repeatOf?: readonly { readonly callId: string }[];
}

/** The model of the rule: the writes that nobody has settled, and what a person has allowed. */
class Rule {
  readonly writes = new Map<string, { to: string; retry: OpenWrite["retry"]; settled: Settled }>();
  /** The writes that a yes to one call has settled. They still hold the message's other calls. */
  readonly #settledByYes = new Set<string>();
  readonly allowed = new Map<string, readonly string[]>();
  /** The writes that a yes to a call of this message cleared from a full list. They no longer count towards the limit. */
  readonly #cleared = new Set<string>();

  readonly comparesInputs: boolean;
  readonly #violations: unknown[] = [];

  constructor(comparesInputs: boolean) {
    this.comparesInputs = comparesInputs;
  }

  allow(callId: string, repeated: readonly string[]): void {
    this.allowed.set(callId, repeated);
    if (repeated.length >= LIMIT) for (const id of repeated) this.#cleared.add(id);
  }

  /** Whether a call without a yes of its own runs only because the yes to another call cleared a full list. */
  isCovered(ownCallId: string, keyCallId: string): boolean {
    const isRetry = keyCallId !== ownCallId;
    return this.#cleared.size > 0 && !this.allowed.has(ownCallId) && !isRetry;
  }

  /** Checks a question: none is asked about a call that repeats no write when a yes to another call cleared the list. */
  asked({ callId, repeatOf = [] }: Asked, { to }: Input): void {
    const mayRepeatAny = [...this.writes.values()].some((write) => write.to === to);
    const showsCleared = repeatOf.some((write) => this.#cleared.has(write.callId));
    if (!showsCleared || mayRepeatAny || this.allowed.has(callId)) return;
    this.#violations.push(new Error(`${callId} is covered, but a person is asked about it`));
  }

  /** Checks that the call may start under this key, and settles what a person allowed it to repeat. */
  start(ownCallId: string, keyCallId: string, input: Input): void {
    const allowed = new Set(this.allowed.get(ownCallId) ?? []);
    try {
      this.#check(ownCallId, keyCallId, input, allowed);
    } catch (violation) {
      // The SDK turns an error of `execute` into a result, so it is kept until the run has ended.
      this.#violations.push(violation);
    }
    for (const id of allowed) {
      const write = this.writes.get(id);
      if (write !== undefined && write.settled === undefined) this.#settledByYes.add(id);
    }
  }

  throwViolation(): void {
    if (this.#violations.length > 0) throw this.#violations[0];
  }

  #check(ownCallId: string, keyCallId: string, { to }: Input, allowed: ReadonlySet<string>): void {
    const mayRepeat = [...this.writes]
      .map(([id, write]) => ({ id, ...write }))
      .filter((write) => !this.comparesInputs || write.to === to)
      .filter(({ id, settled }) => settled !== undefined || !allowed.has(id));
    const identical = mayRepeat.filter((write) => write.to === to);
    const isSafe = identical.every(
      ({ settled, retry }) => settled === "retried" || (settled === undefined && retry === "same_key"),
    );
    if (identical[0] !== undefined && isSafe) {
      assert.equal(keyCallId, identical[0].id, `${ownCallId} retries under the first key`);
    } else {
      assert.equal(keyCallId, ownCallId, `${ownCallId} has a key of its own`);
      const unheld = mayRepeat.filter(({ settled }) => settled !== "retried").map(({ id }) => id);
      assert.deepEqual(unheld, [], `${ownCallId} may repeat these`);
      const isGivenUp = (id: string) => allowed.has(id) || this.#cleared.has(id) || this.#settledByYes.has(id);
      const open = [...this.writes].filter(([id, { settled }]) => settled === undefined && !isGivenUp(id));
      assert.ok(open.length < LIMIT, `${ownCallId} starts at the limit`);
    }
  }

  end(keyCallId: string, { to }: Input, ended: { open: OpenWrite["retry"] } | "changed_nothing" | "settled"): void {
    const write = this.writes.get(keyCallId);
    if (ended === "settled" && write !== undefined) this.#settle(keyCallId, write.settled ?? "retried");
    if (typeof ended !== "string") {
      this.#settledByYes.delete(keyCallId);
      this.writes.set(keyCallId, { to, retry: ended.open, settled: write?.settled });
    }
  }

  lookedUp(callId: string, answer: "in_effect" | "not_in_effect"): void {
    if (!this.writes.has(callId)) return;
    if (answer === "in_effect") this.#settle(callId, "found");
    else this.#forget(callId);
  }

  #settle(callId: string, settled: Settled): void {
    const write = this.writes.get(callId);
    if (write !== undefined) write.settled = settled;
    this.#settledByYes.delete(callId);
  }

  #forget(callId: string): void {
    this.writes.delete(callId);
    this.#settledByYes.delete(callId);
  }

  /** Follows the end of a step: the model has read `messages`, unless calls with the inputs `waiting` still wait. */
  stepEnded(messages: Context["messages"], waiting: readonly Input[]): void {
    const told = Object.values(toolTexts(messages)).flatMap((result) =>
      [...result.matchAll(/(?:In effect|did take effect): ([^.]*)\./g)].flatMap((match) =>
        (match[1] ?? "").split(", "),
      ),
    );
    for (const id of told) {
      const write = this.writes.get(id);
      if (write?.settled === "found") write.settled = "told";
    }
    this.#cleared.clear();
    for (const id of this.#settledByYes) {
      const to = this.writes.get(id)?.to;
      const mayBeRepeated = waiting.some((input) => !this.comparesInputs || input.to === to);
      // The next run asks about it, so it counts as open again.
      if (mayBeRepeated) this.#settledByYes.delete(id);
      else this.#forget(id);
    }
    if (waiting.length > 0) return;
    for (const [id, { settled }] of this.writes) {
      if (settled === "told" || settled === "retried") this.writes.delete(id);
    }
  }

  list() {
    return [...this.writes].map(([callId, { retry, settled }]) => ({ callId, retry, settled }));
  }
}

const answerOf = (content: string, rest: Partial<ToolResult> = {}): ToolResult => ({
  content: [{ type: "text", text: content }],
  ...rest,
});

type Dice = ReturnType<typeof dice>;

/** The run that a conversation is in, which any of its parts may abort. */
class Aborts {
  #current = new AbortController();
  readonly #chance: Dice["chance"];

  constructor({ chance }: Dice) {
    this.#chance = chance;
  }

  nextRun(): AbortSignal {
    this.#current = new AbortController();
    return this.#current.signal;
  }

  maybe(share: number): void {
    if (this.#chance(share)) this.#current.abort();
  }

  get hasAborted(): boolean {
    return this.#current.signal.aborted;
  }
}

/** The email service: what it does with a call, and what it says about one. It tells the rule of both. */
class Service {
  readonly #dice: Dice;
  readonly #rule: Rule;
  readonly #delivered = new Set<string>();

  constructor(random: Dice, rule: Rule) {
    this.#dice = random;
    this.#rule = rule;
  }

  /** Lets a write of an earlier conversation have arrived, or not. */
  maybeDeliver(callId: string): void {
    if (this.#dice.chance(0.5)) this.#delivered.add(callId);
  }

  send(input: Input, { callId }: ToolContext): ToolResult {
    const kind = this.#dice.pick(["sent", "threw", "failed", "same_key", "unknown", "partial", "refused"]);
    if (kind === "sent") this.#delivered.add(callId);
    else if (kind !== "refused") this.maybeDeliver(callId);
    const outcome = { operation, next, effectKey: callId };
    const isOpen = (retry: OpenWrite["retry"]) => this.#rule.end(callId, input, { open: retry });
    switch (kind) {
      case "sent":
        this.#rule.end(callId, input, "settled");
        return answerOf("Sent.");
      case "refused":
        this.#rule.end(callId, input, "changed_nothing");
        return answerOf("Refused.", { outcome: writeOutcome({ ...outcome, kind: "not_applied" }) });
      case "same_key":
        isOpen("same_key");
        return answerOf("Lost.", { outcome: writeOutcome({ ...outcome, kind: "unknown", retry: "same_key" }) });
      case "partial":
        isOpen("never");
        return answerOf("In part.", { outcome: writeOutcome({ ...outcome, kind: "partial" }) });
      case "unknown":
        isOpen("reconcile_first");
        return answerOf("Lost.", { outcome: writeOutcome({ ...outcome, kind: "unknown" }) });
      case "failed":
        isOpen("reconcile_first");
        return answerOf("Request failed.", { isError: true });
      default:
        isOpen("reconcile_first");
        throw new Error("the connection dropped");
    }
  }

  async lookUp(callId: string, aborts: Aborts) {
    if (this.#dice.chance(0.1)) throw new Error("the outbox is closed");
    if (this.#dice.chance(0.3)) return writeOutcome({ kind: "unknown", operation, next });
    // The look-ups of one call start together, and an abort by any of them leaves every write as it was.
    await Promise.resolve();
    const hasArrived = this.#delivered.has(callId);
    if (!aborts.hasAborted) this.#rule.lookedUp(callId, hasArrived ? "in_effect" : "not_in_effect");
    return hasArrived ? writeOutcome({ kind: "applied", operation, next }) : "not_found";
  }
}

/** Checks what a run left in its context against the rule, and returns the open writes in it. */
function checkEnd(rule: Rule, { messages, pending = [], pendingInputs = {}, openWrites = [] }: Context) {
  const inputOf = ({ id }: { readonly id: string }) => pendingInputs[id] as Input;
  // The gate's own question holds a call whatever another call's yes covers.
  const heldByWrites = pending.filter(({ reason }) => !reason?.startsWith(GATE_REASON));
  for (const request of heldByWrites) rule.asked(request, inputOf(request));
  rule.throwViolation();
  rule.stepEnded(messages, pending.map(inputOf));
  const listed = openWrites.map(({ callId, retry, settled }) => ({ callId, retry, settled }));
  assert.deepEqual(listed, rule.list(), "the open writes that the run leaves");
  return listed;
}

/** Runs one conversation of several runs, each of which goes on from the one before. */
async function converse(seed: number, isAtLimit: boolean) {
  const random = dice(seed);
  const { chance, pick } = random;
  const comparesInputs = isAtLimit || chance(0.4);
  const rule = new Rule(comparesInputs);
  const aborts = new Aborts(random);
  const service = new Service(random, rule);
  const seen = {
    ran: 0,
    asked: 0,
    pauses: 0,
    aborts: 0,
    firstKeys: 0,
    keptSettled: 0,
    coveredInRun: 0,
    coveredAfterPause: 0,
  };
  /** The calls that waited when the current run started. */
  let waitedBefore: ReadonlySet<string> = new Set();

  const lookUp = (_input: Input, { callId }: ToolContext) => {
    aborts.maybe(isAtLimit ? 0.0005 : 0.03);
    return service.lookUp(callId, aborts);
  };

  const tool = defineTool<Input>({
    name: operation,
    description: "Sends an email.",
    inputSchema: { type: "object", properties: { to: { type: "string" } }, required: ["to"] },
    effect: {
      kind: "write",
      // At the limit, a look-up of a hundred writes nearly always makes room.
      ...(chance(isAtLimit ? 0.2 : 0.5) ? { lookUp } : {}),
      ...(comparesInputs ? { safeToRepeat: (first: Input, second: Input) => first.to !== second.to } : {}),
    },
    ...(chance(0.5) ? { executionMode: "sequential" as const } : { resourceKey: () => "outbox" }),
    execute: async (input, ctx) => {
      rule.start(ctx.ownCallId, ctx.callId, input);
      seen.ran += 1;
      if (rule.isCovered(ctx.ownCallId, ctx.callId)) {
        if (waitedBefore.has(ctx.ownCallId)) seen.coveredAfterPause += 1;
        else seen.coveredInRun += 1;
      }
      if (ctx.callId !== ctx.ownCallId) seen.firstKeys += 1;
      aborts.maybe(0.03);
      return service.send(input, ctx);
    },
  });

  const allow = (request: Asked) => {
    seen.asked += 1;
    if (!chance(0.6)) return false;
    rule.allow(request.callId, request.repeatOf?.map(({ callId }) => callId) ?? []);
    return true;
  };
  const gate: Interceptors = {
    beforeToolCall: () => {
      const recheck = async () => (chance(0.8) ? ("allow" as const) : { deny: "Closed." });
      return chance(0.15) ? { decision: "ask", reason: GATE_REASON, recheck } : { decision: "allow" };
    },
  };
  const answering = blockingApprovals(async (request, { input, signal }) => {
    rule.asked(request, input as Input);
    aborts.maybe(0.05);
    if (signal.aborted) return new Promise<never>(() => {});
    return { requestId: request.id, decision: allow(request) ? "allow" : "deny" };
  });
  const asking = pick(["nobody", "later", "at_once"]);
  const signer = processSigner();
  const idGenerator = sequentialIds("id");

  let callCount = 0;
  const addressees = isAtLimit ? [...PEOPLE, "dan", "eve", "person 0", "person 1", "person 2"] : PEOPLE;
  /** Some messages with one to three emails each. The rule hears when the model reads the results before each one. */
  const script = (): ScriptStep[] => {
    const messages = Array.from({ length: pick([1, 2, 3]) }, () =>
      Array.from({ length: pick([1, 2, 3]) }, (): [string, Input, string] => {
        callCount += 1;
        return [operation, { to: pick(addressees) }, `c${callCount}`];
      }),
    );
    const steps = [...messages.map((message) => calls(...message)), text("Done.")];
    return steps.map((step) => ({ context }) => {
      rule.stepEnded(context.messages, []);
      return step as Exclude<ScriptStep, (...args: never) => unknown>;
    });
  };

  function* runsOf(first: readonly OpenWrite[]): Generator<ReturnType<typeof run>, void, RunResult> {
    const shared = () => {
      return {
        ...determinism(),
        idGenerator,
        signer,
        signal: aborts.nextRun(),
        model: scripted(script()).model,
        tools: [tool],
        interactive: asking === "later",
        interceptors: asking === "at_once" ? composeInterceptors(gate, answering) : gate,
        maxSteps: pick([1, 2, 10]),
      };
    };
    let result = yield run({ ...shared(), system: "Mail.", input: "Go.", openWrites: first });
    for (let count = 0; count < 4; count += 1) {
      const context = roundTrip(result.context);
      const pending = context.pending ?? [];
      waitedBefore = new Set(pending.map(({ callId }) => callId));
      if (pending.length === 0 && chance(0.5)) {
        const { system, messages, openWrites } = context;
        result = yield run({
          ...shared(),
          system,
          input: "Go on.",
          history: messages,
          ...(openWrites && { openWrites }),
        });
      } else {
        // Some requests stay unanswered, so the run pauses again.
        const answered = pending.filter(() => chance(isAtLimit ? 0.5 : 0.85));
        const resolutions = answered.map((request) => ({
          requestId: request.id,
          decision: allow(request) ? ("allow" as const) : ("deny" as const),
        }));
        const recheck = async () => (chance(0.85) ? ("allow" as const) : { deny: "Closed." });
        result = yield continueRun(context, { ...shared(), resolutions, recheck });
      }
    }
  }

  const first = isAtLimit ? filled(pick([98, 99, 100, 100, 101])) : [];
  for (const { callId, retry, input } of first) {
    rule.writes.set(callId, { ...(input as Input), retry, settled: undefined });
    service.maybeDeliver(callId);
  }
  const runs = runsOf(first);
  let started = runs.next();
  while (!started.done) {
    const { result } = await drive(started.value);
    const listed = checkEnd(rule, result.context);
    if (result.context.pending !== undefined) seen.pauses += 1;
    if (result.stopReason === "aborted") seen.aborts += 1;
    seen.keptSettled += listed.filter(({ settled }) => settled !== undefined).length;
    started = runs.next(result);
  }
  return seen;
}

const filled = (count: number): OpenWrite[] =>
  Array.from({ length: count }, (_, index) => ({
    callId: `p${index}`,
    tool: operation,
    input: { to: `person ${index}` },
    outcome: "unknown",
    retry: index === 2 ? "same_key" : "reconcile_first",
    at: "2026-12-29T00:00:00.000Z",
  }));

describe("in random conversations, no call repeats an open write unasked, and none gets lost", () => {
  for (const [name, isAtLimit, seeds] of [
    ["with a few open writes", false, 300],
    ["around the limit of 100 open writes", true, 200],
  ] as const) {
    test(name, { timeout: 60_000 }, async () => {
      const total: Record<string, number> = {};
      for (let seed = 1; seed <= seeds; seed += 1) {
        const seen = await converse(seed, isAtLimit).catch((error: unknown) => {
          throw new Error(`seed ${seed}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
        });
        for (const [key, count] of Object.entries(seen)) total[key] = (total[key] ?? 0) + count;
      }
      // Only a full list has a yes that covers other calls.
      if (!isAtLimit) {
        delete total.coveredInRun;
        delete total.coveredAfterPause;
      }
      for (const [key, count] of Object.entries(total)) assert.ok(count > 0, `no conversation covers "${key}"`);
    });
  }
});
