# T81d: Run the AI SDK listings against the local model

| Field | Value |
| --- | --- |
| ID | `T81d` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T81b](../done/T81b-playground-local-model-engine.md), [T82](../done/T82-playground-more-sdks.md) |
| Size | S |

## Goal

Let a reader run the AI SDK listings against the model on their device, as T81b lets them run our SDK's listings. T82 bundles the AI SDK harness, but its scripted model answers in process, so no run sends the `fetch` that T81b's adapter answers. This todo wires the harness to the local model through the seam the pinned `@ai-sdk/openai` offers for a custom endpoint. [T81e](../ready/T81e-playground-local-model-for-agents-and-langchain.md) does the same for OpenAI Agents and LangChain.

## Context

- [T82](../done/T82-playground-more-sdks.md) and `apps/manual/README.md`, "The playground runs four harnesses' examples in a sandboxed frame": the stand-ins in `apps/manual/src/playground/shims/` and how the harness resolves.
- [T81b](../done/T81b-playground-local-model-engine.md): the adapter that answers `POST {baseURL}/chat/completions` for the frame's `fetch` shim, with the manual JSON bridge as its tool-call path. It does not answer `/responses`.
- The seam, checked against the pinned `@ai-sdk/openai` 4.0.118 in `verify/vercel-ai-sdk/node_modules/@ai-sdk/openai/dist/`:
  - `createOpenAI({ baseURL, fetch })(id)` is the Responses API: `index.js:11682-11685` makes the callable provider return `createResponsesModel`, and that model's `url` is `${baseURL}${path}` with a responses path (`index.js:11686-11694`). T81b's adapter would answer it with a 404.
  - `provider.chat(id)` is the chat-completions model: `index.js:11626` builds `OpenAIChatLanguageModel`, `index.js:11713` exposes it as `provider.chat`, and the model posts to `/chat/completions` (`index.js:2217` for `doGenerate`, `index.js:2297` for `doStream`). `index.d.ts:2509` declares it.
  - So the seam is `createOpenAI({ baseURL, fetch }).chat(id)`, never the bare call.

## Scope

**In scope**

- A local model that the AI SDK stand-in hands an example in place of its scripted one when the reader picks the local model, built with `createOpenAI({ baseURL, fetch }).chat(id)`.
- Tests that the model sends its requests to the adapter's `baseURL` through the frame's `fetch` shim, over recorded model output.
- A Playwright check, loaded through `scripts/lib/browser-check.mjs`, that runs one AI SDK listing against T81b's stub engine.

**Out of scope**

- OpenAI Agents and LangChain ([T81e](../ready/T81e-playground-local-model-for-agents-and-langchain.md)).
- The picker (T81c), Google ADK (T83) and phones (T84).
- Examples that stay replay-only in T82.

## Tasks

- [x] Build the model with `createOpenAI({ baseURL, fetch }).chat(id)` and hand it to the harness: `localModel()` in `apps/manual/src/playground/shims/ai-sdk-local.ts`, which `ai-sdk-check.ts`'s `scripted()` returns in a local run.
- [x] Add a test of the request path: a recording `fetch` receives `POST {baseURL}/chat/completions` and no `/responses` request. It fails if the code calls `createOpenAI(...)(id)`: `test/ai-sdk-local.test.ts`. With the bare call, it records `POST http://local-model.invalid/v1/responses` and fails.
- [x] Add the Vitest and Playwright checks below.
- [x] Update the README's section on the AI SDK harness.

## Acceptance criteria

- [x] One AI SDK listing runs to its final answer against the stub engine, and against the real model by hand, recorded in the pull request. `check:playground-local-model` runs `02-tool-loop.ts` to "The weather in Lisbon is 21°C." in 5 model calls; the real run is in the Outcome.
- [x] The bundle still holds the version its listing's caption shows, and the build still fails when they differ. The manifest records `ai@7.0.173` for all 15 AI SDK bundles, and `@ai-sdk/openai` does not import `ai`, so `resolvedVersionOf()` still sees one copy.
- [x] No provider key or provider request is involved: a network log shows only the weights' and libraries' hosts. The stub check finds only `127.0.0.1`, and the real run's log holds only `127.0.0.1:47181`, because every model file came from the cache. The key is the placeholder `local-model`, sent only to the shim.

## Tests

Vitest for the request path over recorded output; the Playwright check against the stub engine.

## Docs to update

`apps/manual/README.md` and the book plan's todo table.

## Risks and open questions

- Adding `@ai-sdk/openai` to the bundle grows its shared chunk.
- A later `@ai-sdk/openai` release may change which API the bare call picks; the request-path test would show it.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

**What changed (2026-11-29).** In a local run, the AI SDK's stand-in hands the example `@ai-sdk/openai`'s chat-completions model over the frame's `createLocalFetch()`. `@ai-sdk/openai` is 4.0.118, the version `verify/vercel-ai-sdk/package.json` already pinned, and it resolves from that harness's `node_modules`, like `ai`. Its `@ai-sdk/provider` 4.0.38 and `@ai-sdk/provider-utils` 5.0.81 are the ones `ai` 7.0.173 uses, so the bundle holds one copy of each. Both stand-ins now share `check()` and the frame's model through `shims/local-frame.ts`, so an AI SDK check in a local run reports without throwing. AI SDK tabs offer the picker, its dialog and its consent rules (`LOCAL_HARNESSES`). OpenAI Agents and LangChain tabs now read "Only our SDK's and the AI SDK's listings can use a browser model so far."

**Bundle size.** The AI SDK's 15 bundles grew from 1,185,313 to 1,414,937 bytes (+19%), and their shared chunks from 810,701 to 1,066,583. With Brotli, all 15 take 276,119 bytes, up from 236,872.

**The real-model run (2026-11-29).** Qwen3 1.7B, never 4B, ran six AI SDK tool-calling listings once each through the built book. The run used headed Chrome 158 with WebGPU and T81b's real engine, on the 16 GB M1 Pro, with T81a's profile at `~/Library/Caches/buildanagent-tool-calling/chrome-profile`, served on `127.0.0.1:47181`. **Five of the six runs finished, and four of the six (67%) reached a clean final answer, which is under the 80% mark.** The fifth finished run, `04-prepare-step.ts`, ended on the protocol's JSON envelope instead of plain text.

| Listing | Finished | Checks | What went wrong | Time |
| --- | --- | --- | --- | --- |
| `02-tool-loop.ts` | Yes, 5 model calls | 7 held, 3 not held | Nothing in the loop. The failed checks compare the scripted text, and the invalid-input case got valid input from the model | 9.5 s |
| `03-tool-approval.ts` | Yes, 6 model calls | 8 held, 3 not held | Nothing in the loop; the model answered differently after each approval | 9.5 s |
| `04-prepare-step.ts` | Yes, 2 model calls | 6 held, 1 not held | The last step offers no tools, so the bridge asks for plain text, but the model still wrote `{"type":"answer",…}`, which became the answer | 6.0 s |
| `07-agent-stop-conditions.ts` | Yes, 6 model calls | 2 held, 4 not held | The model answered in fewer steps than the script, so the step-cap checks failed | 9.7 s |
| `08-mcp-tools.ts` | Yes, 2 model calls | 3 held, 1 not held | Nothing; only the exact-text check failed | 5.5 s |
| `09-triage-agent.ts` | No, stopped after 3 model calls | 5 held, then the error | `AI_NoObjectGeneratedError`: the last step asks for structured output, which the bridge ignores, so the model's prose failed to parse | 7.5 s |

- **Time:** from Run to the results, including the load of the cached weights into a fresh engine worker, because each listing opened its own page. Only the first run showed the setup dialog.
- **Network:** `127.0.0.1:47181` only, 216 requests, because the weights, configs and library came from the cache. No request was blocked, and Chrome logged no content security policy violation.
- **Memory**, sampled every 5 s with `memory_pressure -Q` and `sysctl vm.swapusage`: 44% free and 4,797 MB of swap before the runs; 29% free at the lowest; swap at most 7,578 MB, a growth of 2,781 MB; 31% free and 7,570 MB of swap at the end. The guard (under 25% free, or more than 4 GB of swap growth) never fired. The Chrome the run started closed at the end, and free memory went back to 61%.

**The bridge's two bugs are fixed (2026-11-29).** Two of the failures came from the manual bridge, not the AI SDK seam.

- **`04-prepare-step.ts`:** the bridge's system prompt asked for the protocol's envelope on every request, with or without tools, and replayed earlier turns as envelopes, but `manualBridge()` read the reply to a request with no tools as plain text. The model followed the prompt, and its envelope became the answer. The bridge now unwraps an answer envelope in such a reply and keeps any other text as it is. The prompt for a request with no tools is unchanged, so our SDK's requests reach the engine exactly as before.
- **`09-triage-agent.ts`:** `isChatRequest()` let `response_format` through as an unknown field, and the bridge never read it. `@ai-sdk/openai` 4.0.118 sends it on every step of a call with structured output, from the same `getArgs()` for `doGenerate` and `doStream`: `{"type": "json_schema", "json_schema": {schema, strict, name, description}}` with a schema, or `{"type": "json_object"}` without one. `isChatRequest()` now checks it and refuses one over 32,000 characters (`MAX_RESPONSE_FORMAT_CHARS`). Without tools, the bridge holds the reply to the schema in WebLLM's JSON mode and returns the object's JSON as the message content; `json_object` asks for any JSON object. With tools, the envelope stays for tool calls, and its answer branch becomes `{"type": "answer", "output": <the schema>}`. Our gateway sends no `response_format`, so our SDK is unaffected.

`test/local-model.test.ts` replays the reply the run recorded for `04` and the third request `@ai-sdk/openai` sends for `09`. `test/local-model-engine.test.ts` checks the new field's validation. `test/ai-sdk-local.test.ts` runs both listings through the bridge over a stand-in engine, and every check of each holds. A re-run of `04-prepare-step.ts` and `09-triage-agent.ts` on the real model is still to come.

