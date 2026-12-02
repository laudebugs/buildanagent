// A slow model plans and a fast one executes. One slow call returns a buffer of actions, and the fast model runs them
// as tool calls. A ten-step task then takes two slow calls, where a slow call at every step takes ten. Three rules in
// code hand control back: the buffer is empty, the last action was invalid, or three steps in a row made no progress.
// The book's fast-and-slow-calls chapter lists it.
//
// The pattern is SwiftSage's (Lin et al., 2023), whose evidence is one simulator, ScienceWorld, with hand-written
// rules. SwiftSage waits for five steps without reward; three keeps this run short. Progress here is the number of
// items packed, a signal this task defines; a real agent needs one its own task defines. Both models are scripted.
import type { Model } from "@buildanagent/gateway";
import { type Interceptors, run } from "@buildanagent/sdk";
import { check, scripted } from "./lib/check.js";
import { fastSteps, ITEMS, makeWorld, PlanInput, pack, slowSteps } from "./lib/plan-world.js";

const MAX_STEPS = 30;
const INVALID_STEPS = ITEMS.length + 1; // the invalid action is one extra fast step
const TWO_IDLE_STEPS = ITEMS.length + 2; // two `look` steps

// #region hand-back
type State = { buffer: string[]; invalid: boolean; idle: number; packedBefore: number };
const STUCK_AFTER = 3; // book:note stuck

/** Why the slow model takes over, or undefined while the fast model keeps the buffer. */
const handBack = (s: State) =>
  s.buffer.length === 0 ? "empty" : s.invalid ? "invalid" : s.idle >= STUCK_AFTER ? "stuck" : undefined;

const interceptors = (state: State, packed: () => number, slow: Model, why: string[]): Interceptors => ({
  beforeModelCall: () => {
    const reason = handBack(state);
    if (reason !== undefined) why.push(reason);
    return reason === undefined ? undefined : { model: slow }; // book:note hand-back
  },
  afterToolCall: ({ tool, input, result }) => {
    if (tool === "plan") {
      Object.assign(state, { buffer: PlanInput.parse(input).actions, invalid: false, idle: 0 });
      return;
    }
    state.buffer.shift();
    state.invalid = result.isError === true;
    const now = packed();
    state.idle = now > state.packedBefore ? 0 : state.idle + 1;
    state.packedBefore = now;
  },
});
// #endregion

const STUCK_STEPS = ITEMS.length + STUCK_AFTER; // the `look` steps that trip the stuck rule

/** Runs the task: the slow model plays `plans`, the fast model takes `acts` steps; returns calls, hand-backs, packed. */
async function solve(plans: string[][], acts: number) {
  const world = makeWorld();
  const state: State = { buffer: [], invalid: false, idle: 0, packedBefore: 0 };
  const why: string[] = [];
  const slow = scripted(slowSteps(plans));
  const fast = scripted(fastSteps(acts, () => state.buffer[0]));
  const hooks = interceptors(state, () => world.packed.size, slow.model, why);
  const system = `Pack each item: ${ITEMS.join(", ")}. Plan the actions, then run each one with act.`;
  await run({
    model: fast.model,
    system,
    input: "Pack all ten items.",
    tools: world.tools,
    maxSteps: MAX_STEPS,
    interceptors: hooks,
  }).result;
  slow.adapter.assertComplete();
  fast.adapter.assertComplete();
  return { slow: slow.adapter.calls.length, fast: fast.adapter.calls.length, why, packed: world.packed.size };
}

const clean = await solve([pack(0, 5), pack(5, 10)], ITEMS.length); // one fast step per item
check(
  clean.slow === 2 && clean.fast === ITEMS.length && clean.packed === ITEMS.length,
  `${ITEMS.length} steps take 2 slow calls, where a slow call at every step takes ${clean.fast}`,
  { script: true },
);
check(
  clean.why.join() === "empty,empty",
  "the buffer started empty and ran out once, so the slow model planned twice",
  { script: true },
);
const invalid = await solve([[...pack(0, 2), "pack unicorn", ...pack(2, 4)], pack(2, 7), pack(7, 10)], INVALID_STEPS);
check(
  invalid.slow === 3 && invalid.fast === INVALID_STEPS,
  "an invalid action costs a third slow call, and the rest of its buffer is dropped",
  { script: true },
);
check(invalid.why.join() === "empty,invalid,empty", "the invalid action handed control back with two actions left", {
  script: true,
});
const stuck = await solve(
  [[...pack(0, 1), "look", "look", "look", ...pack(1, 2)], pack(1, 6), pack(6, 10)],
  STUCK_STEPS,
);
check(
  stuck.slow === 3 && stuck.why.join() === "empty,stuck,empty" && stuck.fast === STUCK_STEPS,
  "three steps without progress hand back, and the action behind them never runs",
  { script: true },
);
const twoIdle = await solve([["look", "look", ...pack(0, 5)], pack(5, 10)], TWO_IDLE_STEPS);
check(twoIdle.slow === 2 && twoIdle.why.join() === "empty,empty", "two steps without progress do not hand back", {
  script: true,
});
