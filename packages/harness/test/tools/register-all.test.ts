// `registerAll()` registers a list of tools or none of them, and `register()` and `registerAll()` take a definition from
// `defineTool()` as it is.
import assert from "node:assert/strict";
import { isHarnessError } from "@buildanagent/harness";
import { createToolRegistry, DuplicateToolError, type ToolRegistration } from "@buildanagent/harness/tools";
import { defineTool } from "@buildanagent/sdk";
import { test } from "vitest";

const tool = (name: string, source: ToolRegistration["source"] = "mcp:s"): ToolRegistration => ({
  name,
  source,
  definition: defineTool({
    name: "t",
    description: name,
    inputSchema: { type: "object" },
    execute: async () => ({ content: [] }),
  }) as never,
});

test("registers every tool of a list, in order", () => {
  const registry = createToolRegistry();
  const added = registry.registerAll([tool("a"), tool("b")]);
  assert.deepEqual(
    added.map((t) => t.canonicalName),
    ["mcp__s__a", "mcp__s__b"],
  );
  assert.equal(registry.list().length, 2);
});

test("a refused tool removes the tools the list registered before it, and the earlier tools stay", () => {
  const registry = createToolRegistry();
  registry.register(tool("keep", "builtin"));
  registry.register(tool("b"));
  assert.throws(() => registry.registerAll([tool("a"), tool("b")]), DuplicateToolError);
  assert.deepEqual(
    registry.list().map((t) => t.canonicalName),
    ["keep", "mcp__s__b"],
  );
});

// Typed definitions, with an input type and a host-context type of their own, as `defineTool()` returns them.
const status = defineTool<{ orderId: string }>({
  name: "order_status",
  description: "Look up one order.",
  inputSchema: { type: "object", properties: { orderId: { type: "string" } }, required: ["orderId"] },
  execute: async ({ orderId }) => ({ content: [{ type: "text", text: orderId }] }),
});
const whoami = defineTool<object, unknown, { readonly email: string }>({
  name: "whoami",
  description: "Name the signed-in customer.",
  inputSchema: { type: "object", properties: {} },
  execute: async (_input, ctx) => ({ content: [{ type: "text", text: ctx.app.email }] }),
});

test("a definition from defineTool() registers as it is, under its own name, as a built-in with every default", () => {
  const registry = createToolRegistry();
  const added = registry.register(status);
  assert.deepEqual(
    [added.canonicalName, added.name, added.source, added.pattern, added.exposure, added.outputTrust],
    ["order_status", "order_status", "builtin", "in_process", "direct", "trusted"],
  );
  assert.equal(added.definition, status);
});

test("registerAll() takes definitions and registrations in one list, in order", () => {
  const registry = createToolRegistry();
  const added = registry.registerAll([status, whoami, tool("a")]);
  assert.deepEqual(
    added.map((t) => `${t.canonicalName}:${t.source}`),
    ["order_status:builtin", "whoami:builtin", "mcp__s__a:mcp:s"],
  );
});

test("a definition is refused as a registration would be, and a list with it registers none", () => {
  const registry = createToolRegistry();
  registry.register(status);
  assert.throws(() => registry.registerAll([whoami, status]), DuplicateToolError);
  assert.deepEqual(
    registry.list().map((t) => t.canonicalName),
    ["order_status"],
  );
  assert.throws(
    () => registry.register({ ...whoami, name: "mcp__x__y" }),
    (error) => isHarnessError(error) && error.code === "invalid_tool_registration",
  );
});

test("an object that is neither a definition nor a registration is refused", () => {
  const registry = createToolRegistry();
  assert.throws(
    () => registry.register({ name: "x", description: "No execute." } as never),
    (error) => isHarnessError(error) && error.code === "invalid_tool_registration",
  );
});
