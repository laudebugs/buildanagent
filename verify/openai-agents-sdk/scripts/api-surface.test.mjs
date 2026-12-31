// Run with `node --test scripts/api-surface.test.mjs`: which option names are read from the SDK's types.
import assert from "node:assert/strict";
import test from "node:test";
import { members, runOptionNames } from "./api-surface.mjs";

const RUN_TYPES = `type SharedRunOptions<TContext = undefined> = {
    context?: TContext;
    maxTurns?: number | null;
};
export type StreamRunOptions<TContext = undefined> = SharedRunOptions<TContext> & {
    stream: true;
    onlyWhenStreaming?: boolean;
};
export type NonStreamRunOptions<TContext = undefined> = SharedRunOptions<TContext> & {
    stream?: false;
    onlyWhenNotStreaming?: boolean;
};
`;

test("run() options include those of either kind of run, each once", () => {
  assert.deepEqual(runOptionNames(RUN_TYPES), [
    "context",
    "maxTurns",
    "stream",
    "onlyWhenStreaming",
    "onlyWhenNotStreaming",
  ]);
});

test("a renamed options type throws instead of shortening the list", () => {
  const renamed = RUN_TYPES.replace("StreamRunOptions<TContext = undefined> = Shared", "StreamingOptions<T> = Shared");
  assert.throws(() => runOptionNames(renamed), /type StreamRunOptions</);
});

test("members reads top-level names only", () => {
  assert.deepEqual(members("\n    mcpConfig?: {\n        toolNeedsApproval?: boolean;\n    };\n"), ["mcpConfig"]);
});
