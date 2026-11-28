// A slow model plans and a fast one executes. One slow call returns a buffer of actions, and the fast model runs them
// as tool calls, so a ten-step task takes two slow calls where asking the slow model at every step takes ten. Three
// rules in code hand control back: the buffer is empty, the last action was invalid, or three steps in a row made no
// progress. The book's fast-and-slow-calls chapter lists it.
//
// The pattern is SwiftSage's (Lin et al., 2023), whose evidence is one simulator, ScienceWorld, with hand-written
// rules. SwiftSage waits for five steps without reward; three keeps this run short. Progress here is the number of
// items packed, a signal this task defines; a real agent needs one its own task defines. Both models are scripted.
import type { Model } from "@buildanagent/gateway";
import { type Interceptors, run } from "@buildanagent/sdk";
import { check, scripted } from "./lib/check.js";
import { fastSteps, ITEMS, makeWorld, PlanInput, pack, slowSteps } from "./lib/plan-world.js";

const MAX_STEPS = 30;

// #region hand-back
type State = { buffer: string[]; invalid: boolean; idle: number; packed: number };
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
    state.idle = packed() > state.packed ? 0 : state.idle + 1;
    state.packed = packed();
  },
});
// #endregion

/** Runs the task with the slow model's `plans` and `acts` fast steps; reports the calls, hand-backs and items packed. */
async function solve(plans: string[][], acts: number) {
  const world = makeWorld();
  const state: State = { buffer: [], invalid: false, idle: 0, packed: 0 };
  const why: string[] = [];
  const slow = scripted(slowSteps(plans));
  const fast = scripted(fastSteps(acts, () => state.buffer[0]));
  const hooks = interceptors(state, () => world.packed.size, slow.model, why);
  const system = "Pack every item.";
  await run({
    model: fast.model,
    system,
    input: "Pack the items.",
    tools: world.tools,
    maxSteps: MAX_STEPS,
    interceptors: hooks,
  }).result;
  slow.adapter.assertComplete();
  fast.adapter.assertComplete();
  return { slow: slow.adapter.calls.length, fast: fast.adapter.calls.length, why, packed: world.packed.size };
}

const clean = await solve([pack(0, 5), pack(5, 10)], ITEMS.length);
check(
  clean.slow === 2 && clean.fast === 10 && clean.packed === 10,
  "ten steps take two slow calls, where asking the slow model each step takes ten",
);
check(clean.why.join() === "empty,empty", "the buffer ran out twice, so the slow model planned twice");
const invalid = await solve([[...pack(0, 2), "pack unicorn", ...pack(2, 4)], pack(2, 7), pack(7, 10)], 11);
check(
  invalid.slow === 3 && invalid.fast === 11,
  "an invalid action costs a third slow call, and the rest of its buffer is dropped",
);
check(invalid.why.join() === "empty,invalid,empty", "the invalid action handed control back with two actions left");
const stuck = await solve([[...pack(0, 1), "look", "look", "look", ...pack(1, 2)], pack(1, 6), pack(6, 10)], 13);
check(
  stuck.why.join() === "empty,stuck,empty" && stuck.fast === 13,
  "three steps without progress hand back, and the fourth action never runs",
);
const twoIdle = await solve([["look", "look", ...pack(0, 5)], pack(5, 10)], 12);
check(twoIdle.slow === 2 && twoIdle.why.join() === "empty,empty", "two steps without progress do not hand back");
