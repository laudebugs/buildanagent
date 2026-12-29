// An example file that no docs page and no manual chapter shows lists itself here, as the file's path from the
// repository root with the reason. examples.test.ts fails on an example that is neither shown nor listed, and on a
// listed one that a page now shows or that no longer exists, so the list can't go stale.
const TESTED_IN_AGENT_SAFETY = "tested in the package's test/examples.test.ts; no page shows it yet";

export const UNUSED_EXAMPLES: ReadonlyMap<string, string> = new Map([
  [
    "packages/agent-safety/examples/purchase-receipt.ts",
    "the agent-safety README shows it; tested in the package's test/examples.test.ts",
  ],
  ["packages/agent-safety/examples/refund-once.ts", TESTED_IN_AGENT_SAFETY],
  ["packages/agent-safety/examples/refund-plan.ts", TESTED_IN_AGENT_SAFETY],
  [
    "packages/harness/examples/aws-runner.ts",
    "the harness README links it for the AWS state seams; tested in test/examples/aws-runner.test.ts",
  ],
  [
    "packages/harness/examples/cloudflare-sandbox.ts",
    "the harness README links it for the Cloudflare sandbox; tested in test/examples/cloudflare-sandbox.test.ts",
  ],
  [
    "packages/harness/examples/cloudflare-session-object.ts",
    "the harness README links it for the Durable Object server; run on a Worker by test/cloudflare/worker.ts",
  ],
  ["packages/harness/examples/mcp-remote.ts", "tested in test/examples/mcp-remote.test.ts; no page shows it yet"],
  ["packages/harness/examples/mcp-servers.ts", "tested in test/examples/mcp-servers.test.ts; no page shows it yet"],
  [
    "packages/harness/examples/memory-extension.ts",
    "tested in test/examples/memory-extension.test.ts; no page shows it yet",
  ],
  [
    "packages/harness/examples/retention-prune.ts",
    "tested in test/examples/retention-prune.test.ts; no page shows it yet",
  ],
  ["packages/harness/examples/say-do.ts", "the harness README shows it; tested in test/examples/say-do.test.ts"],
  [
    "packages/harness/examples/session-receipts.ts",
    "the harness README shows it; tested in test/examples/session-receipts.test.ts",
  ],
  [
    "packages/harness/examples/triage-tools.ts",
    "the tools of the harness's support-triage capstone; its test/capstone.test.ts runs them",
  ],
  ["packages/harness/examples/vercel-state.ts", "tested in test/vercel/examples.test.ts; no page shows it yet"],
  [
    "packages/harness/examples/vercel-wake.ts",
    "the harness README links it for Vercel Workflow wakes; tested in test/vercel/examples.test.ts",
  ],
  [
    "packages/sdk/examples/06-tool-failures.ts",
    "the book's Chapter 3 cites its results in a table and lists no code from it; run by test/book-examples.test.ts",
  ],
  [
    "packages/sdk/examples/triage-agent.ts",
    "the SDK capstone that its README describes; test/capstone.test.ts runs it, and no page shows its code",
  ],
]);

/**
 * A helper under `examples/lib/` that may run past 100 lines, with the reason. The recorder files are plumbing that
 * examples.md lets a book example's `lib/` carry, and no reader copies them.
 */
export const LONG_HELPERS: ReadonlyMap<string, string> = new Map([
  ["packages/gateway/examples/lib/transcript.ts", "records the transcript of a book example"],
  ["packages/harness/examples/lib/transcript.ts", "records the transcript of a book example"],
  ["packages/sdk/examples/lib/transcript.ts", "records the transcript of a book example"],
]);
