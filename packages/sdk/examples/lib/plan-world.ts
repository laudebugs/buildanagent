// The packing task that 17-plan-buffer.ts runs: ten items to pack, the two tools that touch them and the scripts the
// slow and fast scripted models play. The hand-back rules and their numbers stay in the example.
import { defineTool } from "@buildanagent/sdk";
import type { ScriptStep } from "@buildanagent/sdk/testing";
import { z } from "zod";

/** The ten items the task packs. */
export const ITEMS = ["bread", "milk", "eggs", "tea", "rice", "salt", "soap", "rope", "tape", "twine"];
/** The input of the `plan` tool: the actions the slow model puts in the fast model's buffer. */
export const PlanInput = z.object({ actions: z.array(z.string()) });

/** `pack <item>` for each item from index `from` up to, but not including, `to`. */
export const pack = (from: number, to: number) => ITEMS.slice(from, to).map((item) => `pack ${item}`);

/** One run's world: the items packed so far, and the two tools. `act` ends the run once every item is packed. */
export function makeWorld() {
  const packed = new Set<string>();
  const reply = (text: string, isError = false) => ({ content: [{ type: "text" as const, text }], isError });
  const plan = defineTool({
    name: "plan",
    description: "Put the next actions, such as `pack bread`, in the executor's buffer",
    inputSchema: PlanInput,
    async execute({ actions }) {
      return reply(`Buffered ${actions.length} actions.`);
    },
  });
  const act = defineTool({
    name: "act",
    description: "Run one action: `pack <item>` with an item's name, such as `pack bread`, or `look`",
    inputSchema: z.object({ action: z.string() }),
    async execute({ action }) {
      const item = ITEMS.find((name) => action === `pack ${name}`);
      if (item !== undefined) packed.add(item);
      const valid = item !== undefined || action === "look";
      return {
        ...reply(valid ? `Done: ${action}.` : `Invalid action: ${action}.`, !valid),
        terminate: packed.size === ITEMS.length,
      };
    },
  });
  return { packed, tools: [plan, act] };
}

/** The slow model's script: one `plan` call for each buffer, in order. */
export const slowSteps = (plans: string[][]): ScriptStep[] =>
  plans.map((actions, i) => ({
    content: [{ type: "tool_call", callId: `plan-${i}`, name: "plan", input: { actions } }],
  }));

/** The fast model's script: `calls` steps that each run the buffer's head, read through `next()`. */
export const fastSteps = (calls: number, next: () => string | undefined): ScriptStep[] =>
  Array.from({ length: calls }, (_, i) => () => ({
    content: [{ type: "tool_call" as const, callId: `act-${i}`, name: "act", input: { action: next() } }],
  }));
