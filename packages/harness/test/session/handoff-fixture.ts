// A harness whose tools stop at a step that only a person can do, shared by the handoff tests and the process that the
// second-process test spawns. `checkout` places the order and then stops at a bank's login, `book` asks for approval
// and does the same, `look` reads a page, and `refund` asks for approval.
import { writeOutcome } from "@buildanagent/agent-safety";
import { createModel, type Model } from "@buildanagent/gateway";
import { createPermissionPipeline } from "@buildanagent/harness/permissions";
import { createHarness, type HarnessOptions } from "@buildanagent/harness/server";
import { createToolRegistry } from "@buildanagent/harness/tools";
import { defineTool, hmacSigner, type ToolResult } from "@buildanagent/sdk";
import { ScriptedModel } from "@buildanagent/sdk/testing";
import { FIXTURE_KEYS } from "../permissions/code-call-fixture.js";

export type Steps = ConstructorParameters<typeof ScriptedModel>[0];

/** The step that the tools hand to the person. */
export const LOGIN = { site: "https://bank.example", obstacle: "login", partition: "auth" } as const;

/** One model step that calls each named tool with no input: the first call's id is `c1`. */
export const calls = (...names: string[]) => ({
  content: names.map((name, index) => ({ type: "tool_call" as const, callId: `c${index + 1}`, name, input: {} })),
});

/** The harness, the model it scripts and the names of the tools that ran, in order. */
export function handoffHarness(steps: Steps, settings: Partial<HarnessOptions> = {}) {
  const ran: string[] = [];
  const registry = createToolRegistry();
  const add = (name: string, result: ToolResult) => {
    const definition = defineTool({
      name,
      description: `The ${name} tool.`,
      inputSchema: { type: "object", properties: {} },
      effect: { kind: "write" },
      async execute() {
        ran.push(name);
        return result;
      },
    });
    registry.register({ name, source: "builtin", definition: definition as never });
  };
  const handedOff: ToolResult = {
    content: [{ type: "text", text: "waiting for the person" }],
    outcome: writeOutcome({ kind: "applied", operation: "checkout", next: "Tell the user." }),
    pause: { kind: "handoff", handoff: LOGIN },
  };
  add("checkout", handedOff);
  add("book", handedOff);
  add("look", { content: [{ type: "text", text: "a login page" }] });
  add("refund", { content: [{ type: "text", text: "refunded" }] });
  const pipeline = createPermissionPipeline(
    {
      mode: "default",
      interactive: true,
      policyVersion: "p1",
      ask: [{ tool: "book" }, { tool: "refund" }],
      allow: [{ tool: "checkout" }, { tool: "look" }],
    },
    registry,
  );
  const adapter = new ScriptedModel(steps);
  const model = createModel({ adapter, id: "scripted-model", retries: 0 }) as Model;
  const signer = hmacSigner(FIXTURE_KEYS);
  const harness = createHarness({ registry, model, system: "s", signer, pipeline, ...settings });
  return { harness, adapter, ran };
}
