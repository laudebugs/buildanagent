# The Vercel AI SDK docs match `ai@7.1.17` in their API tables, but a dozen examples lag the release

A developer who copies an example from the AI SDK docs needs it to compile and run against the release npm installed. To test that promise, I checked the agent-relevant pages at git tag `ai@7.1.17` against `ai@7.1.17`, the release that the weekly SDK update pinned in December 2026 (it picks releases at least a week old). The first round, on 2026-11-18, used `ai@7.0.162`. The sections on the updates [to 7.0.173](#update-to-ai70173-2026-11-22) and [to 7.1.17](#update-to-ai7117-2026-12-31) say what each move changed. The pages are the scope the owner chose, 87 MDX files, 76 of them with TypeScript blocks: AI SDK Core, agents, harnesses, the core reference, the OpenAI and Anthropic provider pages and the Node cookbook. Four automated tiers did the checking: type-checks, offline runs, an API-surface diff and behavioral tests. All of them live in [`verify/vercel-ai-sdk/`](../../../verify/vercel-ai-sdk/), with raw output in `verify/vercel-ai-sdk/results/`. The reference tables passed cleanly: every documented option of `generateText`, `streamText`, `ToolLoopAgent` and `tool()` exists, and the 20-step default matches. The examples fared worse. Of the 790 blocks, 13 disagree with the installed packages. Twelve of those use names from older majors, omit required arguments or misuse types. The thirteenth needs types for a browser API that its page tells you to install. Separately, one block that compiles throws at runtime.

## Reproduce the checks in three commands

```bash
pnpm install              # at the repo root: installs every harness
cd verify/vercel-ai-sdk
pnpm run fetch-docs       # mirror the pages from tag ai@7.1.17 (committed; Apache-2.0)
pnpm run verify           # extract -> type-check -> run docs examples -> API diff -> our tests
```

## Tier 1: 212 of 790 blocks compile as written, and 13 disagree with the package

I compiled every TypeScript block against the pinned packages with `tsc` 7 in strict mode (`scripts/typecheck-examples.mjs`). The extractor first fills the docs' `__MODEL__` and `__PROVIDER_IMPORT__` placeholders the way ai-sdk.dev renders them by default: the gateway string `"anthropic/claude-sonnet-5.5"` and no provider import. To make more blocks checkable, the harness also installs the companions released with `ai@7.1.17`: `@ai-sdk/mcp`, `@ai-sdk/harness`, `@ai-sdk/otel`, `@ai-sdk/provider` and `@ai-sdk/provider-utils`.

| Source | Blocks | pass | fragment | syntax | other | api-mismatch |
|---|---|---|---|---|---|---|
| Docs (core, agents, harnesses) | 458 | 95 | 338 | 20 | 1 | 4 |
| Core reference | 91 | 22 | 62 | 4 | 1 | 2 |
| Provider pages (OpenAI, Anthropic) | 197 | 86 | 92 | 13 | 1 | 5 |
| Node cookbook | 44 | 9 | 32 | 1 | 0 | 2 |
| **Total** | **790** | **212** | **524** | **38** | **3** | **13** |

Most blocks are fragments by design. They use a `model`, `tools` or `messages` defined elsewhere on the page, elide arguments with `// ...`, or import packages outside the pinned set, such as `@ai-sdk/workflow` and `@vercel/sandbox`. The 38 syntax blocks are deliberate snippets: object literals, option excerpts and bare `return` statements. The classifier makes three judgment calls, each recorded in the script. A block that elides arguments counts as a fragment when its only error is the call's shape. An undeclared `prompt` or `event` that resolves to a DOM global counts as context. And one block whose agent comes from an unresolvable `@/` import is a fragment. I reviewed every remaining API-coded error by hand, and findings F1 and F3–F7 cover all but one of them. The exception is the WebMCP block at `ai-sdk-core/16-mcp-tools.mdx:228`. It reads `document.modelContext`, an experimental browser API, and the page tells you to add typings such as `webmcp-types`, so we don't count it as a docs error. Of the three `other` blocks, F7 covers two. The third, at `ai-sdk-harnesses/09-migrating-from-v1-to-v2.mdx:78`, shows alternatives one after another and so declares the same names twice.

## Tier 2: 126 of 144 complete examples ran offline on a mock model

I ran every block that imports the SDK, calls a generation or agent API, and passed Tier 1, 144 in all (`scripts/run-examples.mjs`). Each ran unmodified under a preload (`scripts/mock-preload.mjs`). A module hook points `@ai-sdk/openai` and `@ai-sdk/anthropic` at shims that return `MockLanguageModelV4` instances, and `globalThis.AI_SDK_DEFAULT_PROVIDER` sends model strings to the same mock instead of the AI Gateway. Each run also got a temp working directory, an allowlisted environment and a network guard that rejects any non-local `fetch`:

| Outcome | Count | Notes |
|---|---|---|
| ran, model answered | 126 | Includes tool loops, structured output, streaming, `ToolLoopAgent` and provider-tool configurations |
| ran, no model call | 10 | Five workflow-pattern blocks and one typed-tool block define functions they never call; four `testing` blocks drive their own mock |
| skipped | 7 | External MCP servers (2), the OpenAI and Anthropic Files APIs (3), an embedding model (1), a vitest test file that needs its runner (1) |
| error | 1 | `openai.mdx:3196` passes a system message in `messages` and throws `InvalidPromptError` (F2) |

The mock model calls only function tools you define, never provider-defined tools, and it refuses function tools whose names suggest host access, such as `writeFile`. A pass therefore shows that a configuration loads and the loop completes. It doesn't show that provider tools, such as Anthropic's bash tool or OpenAI's web search, behave as described.

## Tier 3: every documented option exists, and a few package options go unlisted

A script compares the reference pages' parameter tables with the options the package accepts (`scripts/factcheck-api.mjs`). For `generateText` and `streamText`, it reads the keys the implementation destructures; for `ToolLoopAgent` and `tool()`, it reads the type declarations. It treats `experimental_X` as a deprecated alias when `X` also exists:

| Surface | Docs | Package | Differences |
|---|---|---|---|
| `generateText` parameters | 52 | 61 | `experimental_toolApprovalSecret` unlisted (the tool-approvals page covers it); 8 deprecated aliases unlisted |
| `streamText` parameters | 58 | 67 | The same |
| `ToolLoopAgent` settings | 46 | 55 | `onLanguageModelCallStart`, `onLanguageModelCallEnd`, `reasoning`, `timeout` and `experimental_toolApprovalSecret` unlisted; 4 aliases unlisted |
| `tool()` options | 22 | 22 | None |
| Stop helpers `isStepCount`, `hasToolCall`, `isLoopFinished` | 3 | 3 | None; the older alias `stepCountIs` is also exported |
| `ToolLoopAgent` default step cap | 20 | 20 | None |

No documented option is missing from the package. The tables lag only in the other direction, by a few options per function.

## Tier 4: all sixteen documented claims held

Ten programs in `verify/vercel-ai-sdk/examples/` assert documented behavior on `MockLanguageModelV4`, and all ten pass:

| Claim (doc page) | Test | Result |
|---|---|---|
| `generateText` returns text, steps, usage and `finishReason`; `instructions` become the system message (generating-text) | 01 | ✅ |
| A system message in `messages` throws unless `allowSystemInMessages` is set (model-message reference) | 01 | ✅ |
| `execute()` gets schema-parsed input, and its result reaches the next request (tools-and-tool-calling) | 02 | ✅ |
| Invalid tool input becomes a `tool-error`, and the loop continues (tools-and-tool-calling) | 02 | ✅ |
| `toolApproval: 'user-approval'` returns a `tool-approval-request`; the tool runs once after approval and never after denial (tool-approvals) | 03 | ✅ |
| A `'denied'` policy skips the tool without stopping the loop (tool-approvals) | 03 | ✅ |
| `prepareStep` runs before each step, and its `activeTools` and `toolChoice` shape the request (loop-control) | 04 | ✅ |
| `Output.object` asks for JSON and types `result.output` (generating-structured-data) | 05 | ✅ |
| A schema failure rejects with `NoObjectGeneratedError`; reading output after a tool-call finish throws `NoOutputGeneratedError` (generating-structured-data) | 05 | ✅ |
| `textStream`, typed stream parts and `onEnd` behave as described (generating-text) | 06 | ✅ |
| `ToolLoopAgent` stops after 20 steps by default and logs a warning; an explicit `stopWhen` logs none (loop-control) | 07 | ✅ |
| `stoppedBy` is `"stop-condition"` when a cap ends the loop, while `finishReason` stays `"tool-calls"` (loop-control) | 07 | ✅ |
| `hasToolCall` stops after that tool's step; condition arrays stop when any holds (loop-control, has-tool-call) | 07 | ✅ |
| MCP tools become AI SDK tools, and a custom transport works (mcp-tools) | 08 | ✅ |
| A text answer to a `"required"` tool choice makes `generateText` throw `ToolChoiceViolationError` (tools-and-tool-calling); `streamText` reports the same error | 18 | ✅ |
| `MockLanguageModelV4` keeps tests offline (testing) | 01–09 and 18 | ✅ |

One test of my own was wrong at first. Example 05 expected `NoOutputGeneratedError` for a schema failure, but the docs say `NoObjectGeneratedError`, and the package agrees. I fixed the test and added the case the docs assign to `NoOutputGeneratedError`.

## Eight findings: seven doc errors, one gap in the tables

**F1. Three examples read `textDelta` from stream parts.** In 7.0, a `text-delta` part carries its text in `text`, and reasoning arrives as `reasoning-delta` parts. Yet `foundations/06-provider-options.mdx:95`, `ai-sdk-core/26-reasoning.mdx:39` and `openai.mdx:680` still read `part.textDelta`, and the reasoning page tests `part.type === 'reasoning'`, a type that no longer exists. Neither condition can match, so these examples print nothing. Example 06 shows the current shape.

**F2. The OpenAI provider page passes a system message in `messages` without the opt-in.** The `systemMessageMode` example at `openai.mdx:3196` sends `{ role: 'system', … }` inside `messages`. In 7.0, that call throws `InvalidPromptError`: "System messages are not allowed in the prompt or messages fields." The same page says at line 579 that you "**must** set `allowSystemInMessages: true`", but this example omits it. It is the only Tier 2 error.

**F3. `Output.object` takes `name` and `description`, not `schemaName`.** The OpenAI page's `strictJsonSchema` example at `openai.mdx:3230` passes `schemaName` and `schemaDescription` to `Output.object`. Those are options of the deprecated `generateObject`, and with them the example fails to compile.

**F4. The middleware metadata example reads the wrong field and breaks with the default model.** `ai-sdk-core/40-middleware.mdx:582` logs `params.providerMetadata`, but language-model call options carry `providerOptions`, which is the field the page's own text names. The example also wraps `__MODEL__` in `wrapLanguageModel`, which needs a model object. Because the site renders `__MODEL__` as a gateway string by default, the example a reader sees fails to compile.

**F5. The Anthropic bash-tool example passes a partial sandbox.** `anthropic.mdx:1676` gives `experimental_sandbox` only `description` and `run`. The declared `Experimental_SandboxSession` type also requires ten more members, `readFile` and `writeFile` among them, so the example fails to compile. The bash tool is experimental, but readers who copy this example need the full session shape.

**F6. Two cookbook recipes narrow tool calls by name, which leaves their inputs untyped.** `55-manual-agent-loop.mdx` checks `toolCall.toolName === 'getWeather'` on `result.toolCalls`, and `56-web-search-agent.mdx` does the same on `toolResults`. Those arrays also hold dynamic tools, whose `toolName` is any string, so the check can't narrow `input` or `output` from `unknown`. `staticToolCalls` and `staticToolResults` narrow correctly, as example 09 shows.

**F7. Three small example errors.** First, the reference examples for `isStepCount` and `hasToolCall`, and the metadata block at `openai.mdx:367`, call `generateText` without a prompt. Second, `openai.mdx` puts its `file_search` case on the wrong switch. The text-annotation switch at line 2601 lists `file_search`, which that union lacks, while the source-document switch at line 2734 omits it from an exhaustive `never` check. Third, the custom `Agent` sketch in `15-agent.mdx` returns partial results that don't satisfy the interface.

**F8. A handful of options are missing from the reference tables.** `experimental_toolApprovalSecret` is missing from the `generateText`, `streamText` and `ToolLoopAgent` tables, although `agents/06-tool-approvals.mdx` documents it. The `ToolLoopAgent` table omits `onLanguageModelCallStart`, `onLanguageModelCallEnd`, `reasoning` and `timeout`, although the settings type accepts all four. The package still exports `stepCountIs`, the older name of `isStepCount`, which the pages no longer mention.

## Verdict: trust the reference tables, and compile examples before you copy them

The AI SDK's reference tables are exact. Every documented option exists, the defaults match, and all sixteen behaviors we tested work as written, including tool approval, stop conditions, structured output and MCP. The examples lag the release in a few places: names from older majors (F1, F3), one missing opt-in (F2), and type-level slips in the provider pages and cookbook (F4–F7). A team can build from the docs if it compiles each copied example against its pinned version, uses `staticToolCalls` for typed tool handling, and reruns `pnpm run verify` at each upgrade.

## Update to `ai@7.0.173` (2026-11-22)

The weekly SDK sweep moved the pin from `ai@7.0.162` to `ai@7.0.173`, with `@ai-sdk/anthropic` 4.0.105, `@ai-sdk/harness` 1.0.184, `@ai-sdk/mcp` 2.0.99, `@ai-sdk/openai` 4.0.118, `@ai-sdk/otel` 1.0.173, `@ai-sdk/provider` 4.0.38 and `@ai-sdk/provider-utils` 5.0.81. I re-fetched the mirror at tag `ai@7.0.173` (commit `0e8e054`), reran `pnpm run verify` and compared every result with the first round's. The page count stayed at 74. The mirror changed on 25 pages, adding 1,479 lines and removing 117, most of them new provider options and security notes.

| Check | `ai@7.0.162` | `ai@7.0.173` |
|---|---|---|
| Blocks, and how many compile (Tier 1) | 741, 190 | 765, 200 |
| Blocks that disagree with the package (`api-mismatch`) | 12 | 12, the same twelve |
| Complete examples run, and how many ran (Tier 2) | 131, 116 | 137, 121 |
| Documented options missing from the package (Tier 3) | 0 | 0 |
| Behavioral claims that held (Tier 4) | 14 of 14 | 14 of 14 |

- **No example regressed.** The 24 new blocks are nine passes and fifteen fragments, on the OpenAI, Anthropic, workflow-agent, loop-control, memory, MCP and tools pages. One old block, `testing` page block 05, moved from fragment to pass (see the harness fix below). Page by page, the counts of `api-mismatch`, `syntax` and `other` blocks are unchanged, and the twelve `api-mismatch` blocks carry the same errors, so F1 to F8 stand. Only their line numbers moved, and the findings above carry the new ones.
- **The Tier 3 counts are identical.** `generateText` 51 of 60, `streamText` 57 of 66, `ToolLoopAgent` 45 of 54 and `tool()` 21 of 21 match the first round, and the default step cap is still 20.
- **One harness fix, no docs change.** Block 05 of the `testing` page is a vitest test file. Tier 1 now compiles it, because the workspace resolves `vitest`, so Tier 2 tried to run it and failed: `it()` throws outside the vitest runner. That was our harness's mistake, not the docs'. `scripts/run-examples.mjs` now skips a file that imports `vitest`, so the error count is one, the OpenAI example of F2.
- **Our own examples are unaffected.** All 17 pass, and their transcripts reproduce byte for byte.

The docs moved on these points, none of which changes a finding:
- **The docs caught up with the code.** The reference page now says `toUIMessageStream`'s `sendReasoning` defaults to `true`, as it did in 7.0.162's code (the page said `false`). The telemetry page now lists the `step {n}` span between the agent span and the `chat` span, which `@ai-sdk/otel` already emitted.
- **`WorkflowAgent` accepts `toolApproval`.** The tool-approvals page used to say `needsApproval` belongs to `WorkflowAgent` alone. It now says `WorkflowAgent` takes both, and that `toolApproval` wins. The loop-control page adds that `WorkflowAgent.generate()` stops after 20 steps by default while `stream()` has no limit. Neither claim is run by our examples.
- **New in the code, not run by our examples.** The stream-part union gains `steering-message` and `ping` parts, and `toUIMessageStream` gains `redactToolErrors`. The docs add `createDownload({ fetch, maxBytes })` and a `guarded-fetch` transport for model-supplied URLs, and the MCP page adds OAuth resource binding and a rule that OAuth discovery on server runtimes fails with a `DownloadError` unless you pass a connect-time-validating `fetch`.
- **Default model strings in examples changed.** The Google examples now use `gemini-4-hydrogen`, and the Anthropic provider page lists `claude-fable-5-2` next to the other models. The new provider options arrive as the passes and fragments counted above.

## Update to `ai@7.1.17` (2026-12-31)

The weekly SDK update moved the pin from `ai@7.0.180` to `ai@7.1.17`. The mirror and this page still stood at `ai@7.0.173`, because the move to 7.0.180 didn't touch them. I re-fetched the mirror at tag `ai@7.1.17` (commit `767773c`), reran `pnpm run verify` and compared every result with the 7.0.173 round's. The companions moved to `@ai-sdk/anthropic` 4.0.127, `@ai-sdk/harness` 2.0.11, `@ai-sdk/mcp` 2.0.121, `@ai-sdk/openai` 4.0.143, `@ai-sdk/otel` 1.0.208, `@ai-sdk/provider` 4.0.43 and `@ai-sdk/provider-utils` 5.0.98.

| Check | `ai@7.0.173` | `ai@7.1.17` |
|---|---|---|
| Blocks, and how many compile (Tier 1) | 765, 200 | 790, 212 |
| Blocks that disagree with the package (`api-mismatch`) | 12 | 13, the same twelve and the WebMCP block |
| Complete examples run, and how many ran (Tier 2) | 137, 121 | 144, 126 |
| Documented options missing from the package (Tier 3) | 0 | 0 |
| Behavioral claims that held (Tier 4) | 14 of 14 | 16 of 16, two of them new |

- **F1 to F8 stand.** Upstream fixed none of them. Only the line numbers moved, and the findings above carry the new ones.
- **The page count was wrong.** Earlier versions of this page said 74 pages. The mirror held 85 files at 7.0.173, and 74 was the number of pages with TypeScript blocks. It now holds 87 files, 76 of them with blocks. The two new pages cover durability and the move to harness V2.
- **The API check had stopped working.** Since 7.0.178 the package splits its type declarations over several files, and since 7.1.14 its code too. `scripts/factcheck-api.mjs` read only the entry files. It now follows the imports, and it fails when it can't read a value, when the docs name something the package lacks, or when the default cap differs. Tests cover those cases.
- **Our own examples pass.** All 18 do. The older transcripts differ only in the version number, apart from example 07, which now also checks `stoppedBy`. Example 18 is new and shows an ignored forced tool call.

These changes in the docs matter to someone who builds an agent:
- **`stoppedBy` says what kind of ending it was** (7.0.181), on the results of `generateText` and `streamText`. Until then, no field said that a stop condition had ended a run. `HarnessAgent` 2.x reports it too, although the loop-control page still says that it doesn't. `WorkflowAgent` doesn't yet.
- **Automatic denials aren't signed** (7.0.178). With `experimental_toolApprovalSecret` set, a client can't send a call that the policy denied back as approved. A denial that an older version signed stays valid until you change the secret.
- **The approvals page covers crashes.** A new section says where to save an approved tool's result, recommends an idempotency key for the external service, and calls an approval without a result an unknown outcome.
- **Steering can interrupt** (7.0.177). `interrupt: true` cuts short a model call that has produced no output yet. Without it, a message still waits for the step boundary.
- **Stream errors are retried** (7.1.5). `maxRetries` now also covers a retryable error inside a stream, as long as no output has arrived.
- **Harness 2.0 breaks with 1.x.** `HarnessAgent` sessions are durable when you configure a `world`, a 1.x session can't be resumed, and `@ai-sdk/workflow-harness` is deprecated. Our harness only type-checks these pages.
- **Forced tool calls depend on the model.** Anthropic's API rejects them on eight Claude models and with manual extended thinking. For six of the models and for manual thinking, which the `reasoning` option turns on for older models, `@ai-sdk/anthropic` 4.0.127 sends `auto` instead. If the model then skips the tool, `ai` throws `ToolChoiceViolationError` (since 7.0.88 in `generateText` and 7.0.94 in `streamText`). Example 18 runs the error on a mock model; the rest is read in the provider's code and in Anthropic's docs.
