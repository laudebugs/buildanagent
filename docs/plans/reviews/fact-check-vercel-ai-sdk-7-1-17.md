# Fact-check: the move to the Vercel AI SDK 7.1.17 adds `stoppedBy` and leaves the eight findings standing

This log checks the claims that the weekly update to `ai` 7.1.17 changes in the [reference](../../reference/vercel-ai-sdk/README.md), the [harness README](../../../verify/vercel-ai-sdk/README.md), the skill, the guides and the comparison docs. Package claims were read on 2026-12-31 in the installed packages. Docs claims were read in the mirror at tag `ai@7.1.17` (`767773c`). Rows about the book's chapters are in each chapter's own log.

**Totals:** 17 claims: 9 ✅, 7 ✏️, 1 ⚠️.

| # | Claim | Verdict | Source and reason |
| --- | --- | --- | --- |
| deps/sdk-vercel-ai-sdk-1 | `stoppedBy` exists since 7.0.181 on the results of `generateText` and `streamText`, with the values `model`, `stop-condition`, `tool-without-execute` and `approval`; `finishReason` describes only the last model call | ✅ | `04-loop-control.mdx` in the mirror at tag `ai@7.1.17` and the package's `CHANGELOG.md`. Example 07 checks `stop-condition` with `tool-calls`; the other three values were read, not run |
| deps/sdk-vercel-ai-sdk-2 | `WorkflowAgent` and `HarnessAgent` don't report `stoppedBy` yet | ⚠️ | The loop-control page says so, but the harness overview lists `result.stoppedBy`. We didn't run either agent, so the texts name the page as their source |
| deps/sdk-vercel-ai-sdk-3 | With a secret set, a call that the policy denied automatically gets no signature since 7.0.178, and older signed denials stay valid until the secret changes | ✏️ | The guide said that each approval request is signed. `06-tool-approvals.mdx`, "Behavior when configured", and the package's `CHANGELOG.md` |
| deps/sdk-vercel-ai-sdk-4 | An approved tool runs before the first model step; the docs say to record its result in `onToolExecutionEnd` and to treat an approval without a result as an unknown outcome | ✅ | `06-tool-approvals.mdx`, "Persistence and Crash Recovery in Continuations" |
| deps/sdk-vercel-ai-sdk-5 | Steering with `interrupt: true` (7.0.177) cuts short a model call without output, never a running tool | ✏️ | The comparison docs and the SDK guide said "only at step boundaries". `04-loop-control.mdx:443` and `:514` |
| deps/sdk-vercel-ai-sdk-6 | `maxRetries` covers a retryable stream error before any output since 7.1.5 | ✅ | The package's `CHANGELOG.md` |
| deps/sdk-vercel-ai-sdk-7 | The MCP client doesn't retry by default; with retries on, it repeats a tool call only if the tool is marked `readOnlyHint` or `idempotentHint` or the request never reached the server | ✅ | `16-mcp-tools.mdx` in the mirror |
| deps/sdk-vercel-ai-sdk-8 | `claude-sonnet-4-5` is retired and `claude-sonnet-5-6` is current; the gateway writes it `anthropic/claude-sonnet-5.6` | ✏️ | The guide and the skill still named `claude-sonnet-4-5`. Anthropic's model deprecations page gives 2026-11-30 as the retirement date on its own platforms and names the replacement. The gateway's id is in `@ai-sdk/gateway`'s list of models |
| deps/sdk-vercel-ai-sdk-9 | Some Claude models reject a forced tool call, and `@ai-sdk/anthropic` 4.0.127 then sends `auto` with a warning; `Output.object` isn't affected | ✅ | Anthropic's tool-use docs, and `rejectsForcedToolUse` in the provider's `dist/index.js`. Read, not run |
| deps/sdk-vercel-ai-sdk-10 | Harness 2.0 has durable sessions, can't resume a 1.x session and is still experimental | ✅ | `09-migrating-from-v1-to-v2.mdx` and `01-overview.mdx` in the mirror |
| deps/sdk-vercel-ai-sdk-11 | The harness adapters page lists eleven adapters | ✏️ | The harness guide said ten. The table in `05-harness-adapters.mdx` |
| deps/sdk-vercel-ai-sdk-12 | Of 790 blocks, 212 compile and 13 disagree with the packages; 126 of 144 complete examples ran on the mock model | ✅ | `verify/vercel-ai-sdk/results/typecheck-docs.json` and `run-docs.json`, written by the harness on 2026-12-31 |
| deps/sdk-vercel-ai-sdk-13 | F1 to F8 all still hold | ✅ | The same twelve blocks, with new line numbers, plus F2 in `run-docs.json` and F8 in `factcheck-api.json` |
| deps/sdk-vercel-ai-sdk-14 | The WebMCP block at `16-mcp-tools.mdx:228` isn't a docs error | ✅ | The page says to add typings such as `webmcp-types` (`:247`) |
| deps/sdk-vercel-ai-sdk-15 | The mirror holds 87 pages, and 76 have TypeScript blocks | ✏️ | Earlier texts said 74 pages. At 7.0.173 the mirror held 85 files, and 74 of them had blocks |
| deps/sdk-vercel-ai-sdk-16 | No documented option is missing: `generateText` 52 of 61, `streamText` 58 of 67, `ToolLoopAgent` 46 of 55, `tool()` 22 of 22 | ✏️ | `results/factcheck-api.json`. The committed result at 7.0.180 had counted 0 settings for `ToolLoopAgent`, because the package had split its declarations and the script read one file. The script now fails when it can't find its markers |
| deps/sdk-vercel-ai-sdk-17 | The package's type declarations hold 149 `@deprecated` tags | ✏️ | The SDK guide said 143, counted at 7.0.162. Counted in `dist/*.d.ts` at 7.1.17 |
