# Fact-check: the move to Google ADK 2.7.0 closes the parallel-call gap and shrinks the parity list

This log checks the claims that the weekly update to `@google/adk` 2.7.0 changes in the [reference](../../reference/google-adk/README.md), the [harness README](../../../verify/google-adk/README.md), the skill and the comparison docs. Package claims were read on 2026-12-29 in the installed `@google/adk@2.7.0` and in adk-js at tag `main-v2.7.0` (`4b9b233b`). Docs claims were read in adk-docs at `3debe3fb`. Rows about the book's chapters are in each chapter's own log.

**Totals:** 13 claims: 9 ✅, 3 ✏️, 1 ⚠️.

| # | Claim | Verdict | Source and reason |
| --- | --- | --- | --- |
| deps/sdk-google-adk-1 | Several function calls in one model turn run concurrently since 2.6.0; up to 2.5.0 they ran one after another | ✏️ | Corrects F11. `core/src/agents/functions.ts:983` calls `Promise.allSettled` over the turn's calls, and `core/CHANGELOG.md` lists #1416 under 2.6.0. `examples/01-function-tool.ts` failed on its old check, and its new check, that the second call starts before the first ends, passes |
| deps/sdk-google-adk-2 | `ToA2aOptions.basePath` defaults to `""`, in the typing and in the code | ✏️ | Corrects A1. `dist/types/a2a/agent_to_a2a.d.ts:43` and `dist/esm/a2a/agent_to_a2a.js:213` |
| deps/sdk-google-adk-3 | A request without the token still ends as HTTP 500 and never reaches the agent; only the server's log text changed | ✅ | `examples/09-a2a-delegation.ts` passes; the log now reads "A2A request rejected: missing or invalid credentials." (adk-js #1470, in 2.6.0) |
| deps/sdk-google-adk-4 | 2.7.0 lacks 8 of the Python features compared, and `outputSchema` alone is weaker | ✏️ | Corrects the earlier 14 and 2. A search of `dist/types` finds none of `LiteLlm`, `setDefaultModel`, `fromConfig`, `getAuthConfig`, `ExecuteBashTool`, `EnvironmentToolset`, `UserSimulator` and `PubSubToolset`, and no trigger API for ambient agents |
| deps/sdk-google-adk-5 | 2.7.0 has context caching, app-level compaction, session rewind, `McpInstructionProvider`, `GkeCodeExecutor` and `AuthenticatedFunctionTool` | ✅ | `dist/types`: `apps/app.d.ts:40` and `:42`, `runner/runner.d.ts:247`, `agents/mcp_instruction_provider.d.ts:33`, `code_executors/gke_code_executor.d.ts:81`, `tools/authenticated_function_tool.d.ts:52` |
| deps/sdk-google-adk-6 | The Spanner and Bigtable toolsets are in `@google/adk-integrations` 2.7.0, and a Pub/Sub toolset is not | ✅ | The npm tarball's `dist/types/index.d.ts` exports `SpannerToolset` and `BigtableToolset` and names no Pub/Sub |
| deps/sdk-google-adk-7 | The docs show 23 features only for Python that TypeScript has | ✅ | The 15 earlier rows of `results/parity-draft.md` §3, plus 8 new ones, each with the tag line of its docs page |
| deps/sdk-google-adk-8 | The docs site carries 288 support tags; 107 include TypeScript, and 167 list Python without TypeScript | ✅ | `results/factcheck-api.json`, `checks.supportTags` |
| deps/sdk-google-adk-9 | Of 333 sources, 234 compile, 10 disagree with the package, and 116 of 174 runnable ones ran without a failure | ✅ | `results/typecheck-docs.json` and `results/run-docs.json`, written by `pnpm run verify` on 2026-12-29 |
| deps/sdk-google-adk-10 | The auth typings import `openapi-types`, which the package lists only as a development dependency | ✅ | `dist/types/auth/auth_schemes.d.ts:6`, and `devDependencies` in the package's `package.json:150`; 2.5.0 did the same |
| deps/sdk-google-adk-11 | F2, F8, F10 and F13 still hold on 2.7.0 | ✅ | `examples/02`, `06` and `07` pass; `workflow/workflow.ts:148` keeps `@experimental`; `confirmation.md:53` and `:80` still ask for a manual implementation |
| deps/sdk-google-adk-12 | 2.7.0 was published on 2026-12-18 and is the latest release as of December 2026 | ✅ | `npm view @google/adk time dist-tags`, and `results/latest-releases.json` |
| deps/sdk-google-adk-13 | Python `google-adk` 2.14.1 behaves as the parity section says | ⚠️ | Read in November 2026 and not read again, so features that Python added later are missing from the comparison |
