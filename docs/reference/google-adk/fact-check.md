# Google ADK TypeScript docs: the code runs, but the TypeScript prose lags the 2.7.0 package

A developer who copies a TypeScript example from the ADK docs needs it to compile and run against the release npm installed. They also need the prose around it to say what the TypeScript package does, on a site written mostly for Python. To test both, I checked `google/adk-docs` at commit `3debe3fb` (2026-12-28) and the `google/adk-js` samples at tag `main-v2.7.0` against `@google/adk@2.7.0` with `@google/genai@2.32.0` and `zod@4.6.7`. The first check ran on 2.5.0 in November 2026, and this one reran every tier on 2026-12-29. The docs and the samples together hold 333 TypeScript sources: 198 page blocks, 66 snippet files and 69 samples. ADK ships no test model, so every run used a scripted `BaseLlm` subclass, offline. Four automated tiers did the checking: type-checks, offline runs, an API-surface diff and behavioral tests. All of them live in [`verify/google-adk/`](../../../verify/google-adk/), with raw output in `verify/google-adk/results/`. The code held up well. No runnable doc source failed, every documented option exists, and 19 of 22 documented behaviors held. The failures sit in the TypeScript-specific prose. The docs deny TypeScript a confirmation option it has, show a plugin hook with the wrong signature, and promise an `outputSchema` guarantee that only Python keeps.

## Reproduce the checks in three commands

```bash
pnpm install              # at the repo root: installs every harness
cd verify/google-adk
pnpm run fetch-docs       # mirror adk-docs at 3debe3fb and adk-js at main-v2.7.0 (committed; both Apache-2.0)
pnpm run verify           # extract -> type-check -> triage -> run docs examples -> API diff -> our tests
```

The triage step needs network, to compare the names a block misses with adk-js main. The docs repo has no release tags, and the site renders its main branch, so the mirror pins a commit ([harness README](../../../verify/google-adk/README.md#why-the-docs-mirror-is-from-main)).

## Tier 1: 234 of 333 sources compile as written, and 10 disagree with the package

I compiled every TypeScript source against the pinned packages in strict mode (`scripts/typecheck-examples.mjs`, `results/typecheck-docs.json`). A source that fails only because a name is defined elsewhere on its page, or because it imports a package outside the pinned set, counts as a fragment. The 15 sources that import `@google/adk-integrations` count as fragments, because the pin decision covered `@google/adk` only.

| Source | Count | pass | fragment | syntax | api-mismatch | ahead of release |
|---|---|---|---|---|---|---|
| Page blocks (77 of the 97 pages with TypeScript; the rest only include snippets) | 198 | 113 | 64 | 12 | 9 | 0 |
| Snippet files (`examples/typescript/snippets/`) | 66 | 64 | 2 | 0 | 0 | 0 |
| adk-js samples (`samples/`, `dev/samples/`) | 69 | 57 | 11 | 0 | 1 | 0 |
| **Total** | **333** | **234** | **77** | **12** | **10** | **0** |

The 12 syntax blocks are method bodies and pseudocode. No source runs ahead of the release: no mismatch uses a name that only adk-js main exports, although main exports 13 names that 2.7.0 lacks as of 2026-12-29 (`results/latest-releases.json`). `scripts/mismatch-causes.mjs` groups the 10 api-mismatch sources by cause (`results/mismatch-causes.json`):

| Cause | Errors | Sources | Finding |
|---|---|---|---|
| An SDK value imported with `import type` (TS1361) | 6 | 4 | F3 |
| Event helpers imported from `@google/genai` (TS2305) | 5 | 2 | F4 |
| A `BaseAgent` subclass without `runLiveImpl` (TS2515) | 2 | 2 | F5 |
| A plugin hook with positional parameters (TS2416) | 2 | 1 | F1 |
| `state.get` with a default that narrows to a literal (TS2367) | 1 | 1 | F7 |
| A plain function passed as a tool (TS2322) | 1 | 1 | F6 |
| A property missing from an SDK type (TS2353) | 1 | 1 | F17 |

Nine mismatches are doc errors in page blocks. The tenth, in the new `samples/auth/agent.ts`, comes from the package's own typings (F17), and the snippet files have none.

## Tier 2: 116 of 174 runnable sources ran, and none failed

I ran every complete, type-clean source, 174 in all (`scripts/run-examples.mjs`, `results/run-docs.json`). Doc sources ran unmodified under a preload that registers the scripted model with `LLMRegistry` under Gemini's patterns, and that refuses every non-local request. Most snippets and every sample export a `rootAgent` for `npx adk run` and never run it themselves. For those 134 sources, the runner wrote a probe that sends one user message through an `InMemoryRunner` and fails on an error event or an empty run.

| Outcome | Page blocks | Snippets | Samples | Total |
|---|---|---|---|---|
| ran, model called | 12 | 39 | 21 | 72 |
| ran, no model call | 0 | 19 | 25 | 44 |
| skipped | 46 | 1 | 11 | 58 |
| error or timeout | 0 | 0 | 0 | 0 |

The no-model runs are function-only graphs and samples that bring their own deterministic model. The 58 skipped sources need an external MCP server (44), host code execution (3), a package outside the pinned set (3), Google API OAuth (2), a Google Cloud service or external database (2), a third-party credential (2), the live API (1) or computer use (1). The probe is shallow: a run that passes shows that the agent starts, offers its tools and answers, not that every branch works. The scripted model never calls a tool whose name suggests host access, such as `shell`, `exec`, `write` or `delete`.

## Tier 3: every documented option exists, and many declared options go undocumented

`scripts/factcheck-api.mjs` compares the names the TypeScript sources use with the `.d.ts` files (`results/factcheck-api.json`). Nothing the docs use is missing from the package:

| Surface | Docs use | Package declares | Not in package | Undocumented examples |
|---|---|---|---|---|
| `LlmAgent` options | 24 | 36 | 0 | `globalInstruction`, `retryConfig`, `timeout`, `stateSchema` |
| Agent callbacks | 6 | 8 | 0 | `onModelErrorCallback`, `onToolErrorCallback` |
| Plugin hooks | 4 | 16 | 0 | `onToolErrorCallback`, `onModelErrorCallback`, `afterRunCallback` |
| `SequentialAgent`, `ParallelAgent`, `LoopAgent` options | 3, 3, 4 | 14, 14, 15 | 0 | All three are `@deprecated` (F13) |
| Graph runtime | 9 names, 2 `Workflow` options | 71 exports, 13 options | 0 | `maxConcurrency`, `retryConfig`, `timeout` |
| `Runner` members and config keys | 10 and 8 | 18 and 12 | 0 | `contextCacheConfig`, `resumabilityConfig`, `autoCreateSession` |
| Session service members | 4 | 8 | 0 | `applyTempState`, `deleteSession`, `getOrCreateSession` |

The same script reads every "Supported in ADK" tag. Of 288 tags, 107 include TypeScript, none names a TypeScript version above 2.7.0, and 167 list Python but not TypeScript. The parity section below follows those tags.

## Tier 4: 19 of 22 documented claims held

Nine programs in `verify/google-adk/examples/` assert documented behavior on the scripted model, and all nine pass offline (`results/run-examples.json`). I reran them for this page with `node scripts/run-examples.mjs examples --only <ids>`. Doc pages are under `source/adk-docs/docs/`.

| Claim (doc page) | Test | Result |
|---|---|---|
| A zod schema becomes the tool's function declaration (`tools-custom/function-tools.md`) | 01 | ✅ |
| A non-object return is wrapped as `{result}` (`tools-custom/function-tools.md`, "Return type") | 01 | ✅ |
| Several tool calls from one turn run in parallel (`tools-custom/performance.md`, tagged Python only) | 01 | ✅ also in TypeScript since 2.6.0 (F11) |
| `SequentialAgent` runs in order, and `outputKey` feeds `{key}` templating (`agents/workflow-agents/sequential-agents.md`) | 02 | ✅ |
| `ParallelAgent` runs each sub-agent on its own branch with shared state (`agents/workflow-agents/parallel-agents.md`) | 02 | ✅ |
| `LoopAgent` stops at `maxIterations` or on escalation (`agents/workflow-agents/loop-agents.md`) | 02 | ✅ |
| Constructing a workflow agent emits a deprecation warning (`workflows/patterns.md`) | 02 | ✅ |
| A node's output is the next node's input (`graphs/index.md`) | 03 | ✅ |
| A `route` picks the branch (`graphs/routes.md`) | 03 | ✅ |
| A `JoinNode` collects every branch's output (`graphs/routes.md`) | 03 | ✅ |
| `RequestInput` pauses the workflow, and the next message resumes it (`graphs/human-input.md`) | 03 | ✅ |
| `user:`, `app:` and `temp:` prefixes scope state as documented (`sessions/state.md`) | 04 | ✅ |
| `appendEvent` applies a `stateDelta` and drops `temp:` keys (`sessions/state.md`) | 04 | ✅ |
| Mutating a fetched `Session` does not update the stored state (`sessions/state.md`, warning) | 04 | ✅ (it has no effect at all) |
| Before-callbacks skip the step, and after-callbacks replace the result (`callbacks/types-of-callbacks.md`) | 05 | ✅ |
| A plugin hook that returns a value pre-empts the agent callback (`plugins/index.md`) | 05 | ✅ |
| `CountInvocationPlugin`'s positional hook receives the agent and the context (`plugins/index.md`) | 05 | ❌ `context` is `undefined` (F1) |
| `outputSchema` becomes `responseSchema`, and `outputKey` stores the result (`agents/llm-agents.md`) | 06 | ✅ |
| The final response "*must*" conform to `outputSchema` (`agents/llm-agents.md`) | 06 | ❌ violations are only logged (F10) |
| `requireConfirmation: true` pauses a TypeScript `FunctionTool` for approval (`graphs/human-input.md`) | 07 | ✅ |
| Approval runs the tool, and rejection returns an error (`tools-custom/confirmation.md`) | 07 | ✅ |
| TypeScript must implement confirmation by hand in `execute` (`tools-custom/confirmation.md`) | 07 | ❌ `requireConfirmation` exists (F2) |

## Seventeen findings: nine doc errors, seven SDK behaviors and one unverified note

Each finding was triaged as a docs error, an SDK behavior, or a TypeScript gap against Python. Harness faults were fixed instead, and the [harness README](../../../verify/google-adk/README.md#gotchas-found-while-building-it) records them. Paths such as `agents/functions.ts` are adk-js source files at tag `main-v2.7.0`, which the mirror omits. I re-read each one at the tag, alongside the compiled `dist/esm/` file in the installed package.

### Doc errors

**F1. The plugin example uses positional hook parameters, but `BasePlugin` hooks take one object.** `plugins/index.md:141` (`count_plugin.ts`) declares `beforeAgentCallback(agent: BaseAgent, context: Context)` at `:162–165` and `beforeModelCallback(context, llmRequest)` at `:174–177`. The package declares `beforeAgentCallback(_params: { agent; callbackContext })` and `beforeModelCallback(_params: { callbackContext; llmRequest })` (`dist/types/plugins/base_plugin.d.ts:232`, `:298`). `tsc` reports TS2416 twice. At run time, the first parameter receives the params object and `context` is `undefined`, as example 05's last two checks show. The page's counter still works only because it never reads its arguments.

**F2. The confirmation page says TypeScript has no `requireConfirmation`, but 2.7.0 has it.** `tools-custom/confirmation.md:48–54` says TypeScript implements confirmation "manually within the `execute` function". The note at `:79–81` says "ADK for TypeScript currently requires manual implementation", and `:129` says the same for the predicate form. The page's TypeScript snippet builds it by hand with `toolContext.requestConfirmation`. Yet `ToolOptions.requireConfirmation` takes a boolean or a predicate (`dist/types/tools/function_tool.d.ts:31`, `:87`), and `checkConfirmation` pauses with `adk_request_confirmation` and returns `{error: "This tool call is rejected."}` on rejection (`tools/tool_confirmation.ts:138`). The docs also contradict themselves: `graphs/human-input.md:251` tells TypeScript users to "Set `requireConfirmation: true` on a `FunctionTool`". Examples 07 and 08 verify the pause, approval, rejection and the predicate. One limit appears only in the `.d.ts`: a `requireConfirmation` tool used directly as a graph node "does not pause" and returns the confirmation error as its output (`function_tool.d.ts:81–84`).

**F3. Four blocks import a runtime function with `import type`, so they fail at run time.** `agents/custom-agents.md:323` imports `import type { Event, createEventActions }` and calls `createEventActions()` at `:332`. The same pattern recurs in the blocks at `:590` and `:927` (`createEvent`), and in `workflows/patterns.md:666` three times. `tsc` reports TS1361, 6 errors in 4 sources. A type-only import is erased, so each call throws a `ReferenceError`.

**F4. Two blocks import ADK's event helpers from `@google/genai`.** `agents/custom-agents.md:930` imports `Part, createEvent, Event` from `@google/genai`, and `workflows/patterns.md:669` imports `Event, createEvent, createEventActions` from it. Only `@google/adk` exports the three ADK names (`dist/types/common.d.ts:107–109`). `tsc` reports TS2305, 5 errors.

**F5. Two `BaseAgent` subclasses omit the abstract `runLiveImpl`.** `context/index.md:167` (`MyAgent`) and `:1652` (`MyControllingAgent`) extend `BaseAgent` without it. `BaseAgent` declares `runLiveImpl` abstract (`dist/types/agents/base_agent.d.ts:234`), so neither class compiles (TS2515).

**F6. A partner page passes a plain function as a tool.** `integrations/zespan.md:164` sets `tools: [getWeather]`, where `getWeather` is `(city: string) => object`. Python accepts plain functions, but TypeScript's `ToolUnion` is `BaseTool | BaseToolset | BaseNode` (`dist/types/agents/llm_agent.d.ts:179`), so the function needs a `FunctionTool` around it (TS2322).

**F7. (Minor) A pseudocode block's typed default makes its own comparison impossible.** `context/index.md:559` calls `state.get('user_display_preference', 'default_mode')`. `State.get<T>` infers `T` as the literal `'default_mode'`, so the next line's `=== 'dark_mode'` fails with TS2367. It is a typing slip in pseudocode, not a behavior bug.

**F8. (Minor) The graphs overview omits that TypeScript's `Workflow` is experimental, and so do the types.** `graphs/index.md:4` tags graphs "TypeScript v2.0.0" and carries no experimental note. 2.7.0 marks the class `@experimental` (`workflow/workflow.ts:148`), so constructing one logs "Class Workflow is experimental and may change in the future." (`dist/esm/utils/experimental.js`; seen in example 03's output, not asserted). The `.d.ts` drops the decorator, so an editor shows no warning either. One page does warn: `graphs/retry.md:25–29` calls the TypeScript workflow APIs behind retries and timeouts experimental.

**F9. (Minor) The plugin page says only Python registers plugins on an `App`.** `plugins/index.md:726–727` says "on the `Runner`, or in Python on the `App`". TypeScript's `AppOptions.plugins` exists (`dist/types/apps/app.d.ts:37`), and the adk-js sample `samples/confirm_writes/agent.ts:178` uses it.

### SDK behavior

**F10. `outputSchema` is not enforced.** A reply that isn't JSON, or JSON that fails the schema, is only logged at ERROR level. The run succeeds with no error event, and `outputKey` stores the raw text or the invalid object (`agents/llm_agent.ts:1700–1736`; `dist/esm/agents/llm_agent.js:964`, `:976`). A comment there calls rejection "defensible, but … a separate behaviour change". The check runs only inside the `outputKey` save, so an agent without `outputKey` never validates its output at all; I read this in the code but did not test it. The docs say the final response "*must* be a JSON string conforming to this schema" (`agents/llm-agents.md:487–489`). Python 2.14.1 calls `validate_schema` on the same path (`adk-python` `src/google/adk/agents/llm_agent.py:1144`), and pydantic's `model_validate_json` raises (`utils/_schema_utils.py:260`). Example 06 verifies the TypeScript side, and the capstone re-validates with zod for this reason.

**F11. Several tool calls in one model turn run concurrently since 2.6.0.** `Promise.allSettled` starts every call of the turn together (`agents/functions.ts:983`), a change that the [2.6.0 changelog](source/adk-js/core/CHANGELOG.md) lists as adk-js #1416. In example 01, two 100 ms tools run at the same time. Up to 2.5.0 the loop awaited each call in turn, and this finding recorded a parity gap against Python, which has run calls concurrently since 1.10.0. The gap is closed, but the docs still tag parallel execution as Python only (`tools-custom/performance.md:4`).

**F12. Plugin hooks and agent callbacks name the same parameters differently.** Agent callbacks receive `({ tool, args, context })` and `({ context, request })` (`dist/types/agents/llm_agent.d.ts:58–61`, `:120–124`). Plugin hooks receive `({ tool, toolArgs, toolContext })` and `({ callbackContext, llmRequest })` (`base_plugin.d.ts:298–301`, `:423–427`). Strict TypeScript flags a wrong name in an annotated override, but untyped or `any`-typed code reads `undefined`, as F1's positional hook does. Example 05 uses both forms.

**F13. All three workflow agents are deprecated in 2.7.0.** Constructing `SequentialAgent`, `ParallelAgent` or `LoopAgent` logs "X is deprecated in favor of Workflow and will be removed in a future version. Workflow cannot yet be used as an LlmAgent sub-agent." (`dist/esm/agents/sequential_agent.js:189`, `parallel_agent.js:118`, `loop_agent.js:181`). The `.d.ts` files mark them `@deprecated`. The docs agree (`agents/workflow-agents/index.md:13–19`, `workflows/patterns.md:12–19`), so this is recorded as a fact, not a doc error. Example 02's last check verifies the warnings.

**F14. Invalid tool arguments go back to the model as `{error}`.** `FunctionTool.runAsync` validates the arguments with zod before `execute` runs, and on failure throws `Error in tool '<name>': <zod issues>` (`tools/function_tool.ts:291–313`). The agent loop catches the throw, offers it to the plugins' `onToolErrorCallback`, and otherwise returns `{ error: e.message }` to the model (`agents/functions.ts:732–748`). The tool body never runs, and the run continues. Example 01 verifies it. The same path handles an `execute` that throws.

**F15. A confirmation with an unknown call id runs nothing, and the tool asks again.** A confirmation `functionResponse` whose call id ADK never issued does not run the tool. ADK treats the message as a new turn, the model calls the tool again, and a fresh `adk_request_confirmation` follows. This behavior is safe, and example 07's last two checks verify it.

**F16. (Unverified note) Transfer recursion can exhaust the stack before the call limit.** While the harness was being built, an earlier scripted model bounced `transfer_to_agent` between two agents in `dev/samples/agent_transfer_return.ts`. The run failed with "Maximum call stack size exceeded", reported as an `UNKNOWN_ERROR` event, before the default 500-call limit (`dist/types/agents/run_config.d.ts:205`) raised `LlmCallsLimitExceededError`. With `--stack-size=2000`, the limit error fired instead. The current scripted model transfers at most once, and the sample now runs with 2 model calls, so nothing reproduces this. Only a pathological model triggers it. Treat it as a lead, not a result.

**F17. (Minor) The auth typings import a package that installing ADK does not install.** `dist/types/auth/auth_schemes.d.ts:6` imports `OpenAPIV3` from `openapi-types`, which 2.7.0 lists only under `devDependencies`, as 2.5.0 did. With `skipLibCheck`, the import resolves to nothing, so `ExtendedOAuth2` loses the members it inherits, and `tsc` rejects the `type` property in the new `samples/auth/agent.ts:223` (TS2353). Installing `openapi-types` yourself should restore the members; no example tests that.

## Corrections to the draft findings

The S7a harness produced 16 draft findings (`verify/google-adk/results/findings-draft.md`). I re-checked each one against its evidence before writing this page. This section records that first check, so its line numbers are those of 2.5.0. None was dropped. Seven changed, and the other nine held as drafted.

| Draft | Draft claim | Correction | Evidence |
|---|---|---|---|
| F2 | The confirmation docs say TypeScript has no `requireConfirmation` | The docs contradict themselves: `graphs/human-input.md:251` documents the option for TypeScript. Added the `.d.ts`-only limit for graph nodes | `graphs/human-input.md`; `function_tool.d.ts:80–83` |
| F3 | The pattern appears at `custom-agents.md:599` | `:599` is a call site; the failing blocks start at `:320`, `:590` and `:927` | `results/typecheck-docs.json` |
| F8 | The docs don't mark `Workflow` experimental for TypeScript | `graphs/retry.md:25–29` does, for the APIs behind retries and timeouts. The overview and the `.d.ts` omit it | `graphs/retry.md`; `graphRuntime.experimental: false` in `results/factcheck-api.json` |
| F10 | `outputSchema` is not enforced | Narrowed: the check runs only while saving `outputKey`, in both languages; Python's line is `:1144`, not `:1143` | `dist/esm/agents/llm_agent.js:406–456`; adk-python v2.14.1 `llm_agent.py` |
| F12 | Moved code "compiles only where the types are spelled out" | Restated: strict TypeScript flags a wrong name, and untyped code reads `undefined` | `llm_agent.d.ts`, `base_plugin.d.ts` |
| F14 | Invalid arguments "don't throw" | `runAsync` does throw; the agent loop catches it, after `onToolErrorCallback`, and returns `{error}` | `agents/functions.ts:654–679` |
| F15 | A forged call id "restarts the turn" | Worded as observed: the tool runs nothing and asks for confirmation again; no claim about why | `examples/07-tool-confirmation.ts` |

F16 stays an unverified note, as the draft marked it. The draft's citations of adk-js `core/src/` and adk-python files point outside the mirror. I re-read them at the tags (`main-v2.5.0`, `v2.14.1`) and found each line within two of where the draft put it.

## TypeScript parity: of 167 Python-only tags, 60 cover an API that 2.7.0 has in full and 48 one it lacks

Python `google-adk` 2.14.1 is ADK's primary implementation. The guide's [TypeScript parity section](guide.md#14-typescript-parity-the-docs-tag-167-sections-python-only-and-270-has-the-whole-api-for-60) lists the main gaps, and [`results/parity-draft.md`](../../../verify/google-adk/results/parity-draft.md) holds the result for every tag. The [TypeScript gap report](../../comparison/typescript-gaps.md#google-adk-the-docs-tag-167-sections-python-only-and-the-port-has-the-whole-api-for-60) sets these counts beside the other SDKs. In short:
- **No declaration (48 tagged sections):** among them LiteLLM, Agent Config, the Bash tool and `set_default_model`. Another 22 sections are covered in part: the typings declare the main API, but not every class, option or tool that the section documents for Python.
- **Weaker (1 feature):** `outputSchema` enforcement (F10).
- **Declared, but tagged Python-only (60 tagged sections):** 48 in `@google/adk` and 12 in `@google/adk-integrations`, among them parallel tool execution (F11), context caching, session rewind, resumability, `runLive` and the database session service. `requireConfirmation` (F2) and `App` plugins (F9) come on top, because the docs deny them in prose and not by a tag.
- **Not compared (37 tagged sections):** 32 cover a third-party package or service, and the typings can't settle 5.

For 2.7.0, I listed the ADK names that each of the 167 sections uses, looked them up in the typings of both packages, and read the sections where the names alone did not decide. The earlier counts, 8 missing and 23 documented only for Python, covered a hand-picked list and not every tag. Between 2.5.0 and 2.7.0, TypeScript gained parallel execution and six other features, and `@google/adk-integrations` 2.7.0 now exports the Spanner and Bigtable toolsets. For 2.7.0 I did not reread the Python source. The original check reread it for F10 and F11 only. The other Python entries rest on class names that the S7a check found, and no Python code ran.

## U18 memory findings: the TypeScript memory service cannot delete (2026-11-19)

The retrieval and memory research (U18) read the memory typings of `@google/adk` 2.5.0 on 2026-11-19 and compared them with Python ADK 2.14.1, and the owner approved recording what it found ([U18 report](../../research/memory/retrieval-and-memory.md#all-eight-sdks-retrieve-through-tools-six-ship-long-term-memory-and-none-expires-it-in-the-process); [SDK notes](../../research/memory/notes/sdks-cloudflare-adk-copilot-pi.md)). Both still held in 2.7.0 on 2026-12-29. These findings add to the parity count above without changing it.

**M1. `BaseMemoryService` has no delete method.** The TypeScript interface declares only `addSessionToMemory` and `searchMemory` (`dist/types/memory/base_memory_service.d.ts:37–53`), and no memory typing in the package names a delete. Python ADK 2.14.1 declares `delete_memory` on its base service ([ADK Python source at tag v2.14.1](https://github.com/google/adk-python/blob/v2.14.1/src/google/adk/memory/base_memory_service.py)). A TypeScript agent cannot forget a memory through ADK.

**M2. The in-memory service matches whole lowercase words only.** The adk-js guide says matching "is whole-word, so `flight` does not match `flights`" (`source/adk-js/docs/guides/memory/index.md:66`), so a recall query must use words that appear in the stored events. No example tests `InMemoryMemoryService` yet.

## U19 A2A findings: the guide uses the old card path, and 2.7.0's typings state the right `basePath` default (2026-11-19, updated 2026-12-29)

The A2A research (U19) read the A2A code of `@google/adk` 2.5.0 on 2026-11-19, and the owner approved recording what it found (owner decision 2026-11-19; [A2A report](../../research/a2a/agent-to-agent-protocols.md#one-of-our-eight-sdks-ships-a2a-in-typescript-and-it-speaks-03-not-10); [SDK notes](../../research/a2a/notes/sdk-support.md#google-adk-googleadk-250)). None of the three findings changes the counts above. A3 came from T45's example, which ran both paths on 2026-11-22. On 2026-12-29 all three were read again in 2.7.0: A1 is fixed upstream, and A2 and A3 still hold.

**A1. (Fixed in 2.7.0) `ToA2aOptions.basePath` documented a default the code did not use.** In 2.5.0 the typing gave the default as "a2a", while the code mounted the endpoints at the root when `basePath` was unset. The 2.7.0 typing says `(default: "")` (`dist/types/a2a/agent_to_a2a.d.ts:43`), which matches the code: `basePath = options.basePath || ""` (`dist/esm/a2a/agent_to_a2a.js:213`), with the card, `/rest` and `/jsonrpc` mounted under it (`:281`, `:285`, `:293`). A caller who relies on the default finds the endpoints at the root.

**A2. The agents guide's `RemoteA2AAgent` example uses the pre-0.3 card path.** It passes `agentCard: 'https://billing-agent.example.invalid/.well-known/agent.json'` (`source/adk-js/docs/guides/agents/index.md:354`). ADK itself serves the card at `.well-known/agent-card.json`: it re-exports `AGENT_CARD_PATH` from `@a2a-js/sdk` (`dist/types/a2a/a2a_remote_agent.d.ts:6` and `:14`), and `@a2a-js/sdk` 0.3.14 declares that value (`dist/index.d.ts:15`). The error is minor, because the URL names an example host.

**A3. The card string is a base URL resolved like a relative URL, so the guide's example would fetch a doubled path.** `RemoteA2AAgent` hands `agentCard` to `@a2a-js/sdk`'s `DefaultAgentCardResolver.resolve(baseUrl, path)`, which builds `new URL(path ?? AGENT_CARD_PATH, baseUrl)` (`@a2a-js/sdk` 0.3.14 `dist/client/index.js:719–720`) and so resolves `.well-known/agent-card.json` against whatever it is given, as a relative URL. The guide's full card URL (A2) therefore resolves to `/.well-known/.well-known/agent-card.json`, and the card fetch returns a 404. A base URL with a path and no trailing slash loses its last segment (`http://host/a2a` gives `http://host/.well-known/agent-card.json`), so a server mounted under `basePath: "/a2a"` needs `http://host/a2a/`. `verify/google-adk/examples/09-a2a-delegation.ts` runs both: an origin, a `/a2a` base that fails without the slash and a `/a2a/` base that succeeds. The fix to A2 is the base URL, not `agent-card.json`.

## What we could not verify

Five areas stayed outside the offline harness:
- **Real models.** The scripted model shows that the loop, tools, state and pauses work, not how Gemini behaves, including how it handles `responseSchema` and `set_model_response`.
- **Integrations.** The 44 MCP sources, code execution, Google Cloud services, OAuth and `@google/adk-integrations` (Claude, BigQuery, LangChain, CrewAI) need servers, credentials or a package outside the pin.
- **Live streaming.** `runLive` needs the bidi API, and the scripted model refuses live connections.
- **Persistent sessions.** Only `InMemorySessionService` ran; the database and Vertex AI services did not.
- **Python behavior.** The parity check reads Python docs and source and runs no Python, and F16 stays unreproduced.

## Verdict: trust the TypeScript code, not the TypeScript prose

ADK's TypeScript package does what its code examples show. No runnable doc source failed: 116 ran, and 58 were skipped for a stated external need. Every documented option exists in 2.7.0, and 19 of 22 documented behaviors held. Of its 10 compile failures, 9 are slips in hand-written page blocks, and one comes from the package's auth typings (F17). The prose is where TypeScript readers lose time. The docs are written for Python first, and 167 support tags leave TypeScript off, so they describe the port as weaker than it is (F2, F9, F11) and occasionally stronger (F10). Two behaviors deserve a deliberate choice before launch: re-validate `outputSchema` output yourself, and make tools safe to run at the same time (F11). Check the 2.7.0 `.d.ts` before you trust a "Python only" tag, compile each copied example, and rerun `pnpm run verify` at each upgrade to catch the next drift.
