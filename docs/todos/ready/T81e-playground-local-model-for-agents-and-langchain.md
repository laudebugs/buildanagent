# T81e: Run the OpenAI Agents and LangChain listings against the local model

| Field | Value |
| --- | --- |
| ID | `T81e` |
| Status | `ready` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T81b](../done/T81b-playground-local-model-engine.md), [T82](../done/T82-playground-more-sdks.md) |
| Size | M |

## Goal

Let a reader run the OpenAI Agents and LangChain listings against the model on their device. T82 bundles both harnesses, but each one's scripted model answers in process, so no run sends the `fetch` that T81b's adapter answers. This todo wires each harness to the local model through the seam its own pinned SDK offers for a custom endpoint. [T81d](../ongoing/T81d-playground-local-model-for-more-sdks.md) does the same for the AI SDK.

## Context

- [T82](../done/T82-playground-more-sdks.md) and `apps/manual/README.md`, "The playground runs four harnesses' examples in a sandboxed frame": the stand-ins in `apps/manual/src/playground/shims/` and how each harness resolves.
- [T81b](../done/T81b-playground-local-model-engine.md): the adapter that answers `POST {baseURL}/chat/completions` for the frame's `fetch` shim, with the manual JSON bridge as its tool-call path. It does not answer `/responses`.
- The two seams, checked against the pinned packages:
  - OpenAI Agents, `@openai/agents-openai` 0.22.0 in `verify/openai-agents-sdk/node_modules/@openai/agents-openai/dist/`: the default API is Responses (`defaults.js:20`, read by `shouldUseResponsesByDefault` at `defaults.js:34-36`), and `OpenAIProvider` builds an `OpenAIResponsesModel` unless told otherwise (`openaiProvider.js:93`, `110-123`). The chat-completions seams are `setOpenAIAPI("chat_completions")` (`defaults.js:40-42`) or `new OpenAIChatCompletionsModel(client, id)` (`openaiChatCompletionsModel.d.ts:19`), both re-exported by `@openai/agents` (`agents/dist/index.d.ts:2`). The `client` is an `openai` 7.57.0 client built with `baseURL` and a custom `fetch`, handed over by `setDefaultOpenAIClient` (`defaults.d.ts:11`) or directly to the model.
  - LangChain, `@langchain/openai` 1.8.4 in `verify/langchain/node_modules/@langchain/openai/dist/`: `ChatOpenAI` uses chat completions unless `useResponsesApi` is true (`chat_models/index.js:617`, `631`), a built-in tool or Responses-only kwarg is bound, or the model name prefers Responses (`_useResponsesApi`, `chat_models/index.js:638-642`). So `new ChatOpenAI({ model, configuration: { baseURL, fetch } })` reaches `/chat/completions` while no listing binds a built-in tool and the model name is one the adapter serves.

## Scope

**In scope**

- For each harness, a local model that the stand-in hands an example in place of its scripted one when the reader picks the local model, through the seam above.
- Tests that each seam sends its requests to the adapter's `baseURL` through the frame's `fetch` shim, over recorded model output.
- A Playwright check, loaded through `scripts/lib/browser-check.mjs`, that runs one listing of each harness against T81b's stub engine.

**Out of scope**

- The AI SDK ([T81d](../ongoing/T81d-playground-local-model-for-more-sdks.md)).
- The picker (T81c), Google ADK (T83) and phones (T84).
- Examples that stay replay-only in T82.

## Tasks

- [ ] Wire the OpenAI Agents harness through `new OpenAIChatCompletionsModel(client, id)` over an `openai` client with the custom `fetch`, or through `setOpenAIAPI("chat_completions")` plus `setDefaultOpenAIClient`, whichever keeps the listings' own code unchanged.
- [ ] Wire the LangChain harness through `ChatOpenAI` with `configuration.fetch`.
- [ ] Add a test of the request path for each harness: a recording `fetch` receives `POST {baseURL}/chat/completions` and no `/responses` request. The OpenAI Agents test fails if the default Responses model runs.
- [ ] Add the Vitest and Playwright checks below.
- [ ] Update the README's section on the two harnesses.

## Acceptance criteria

- [ ] One listing of each harness runs to its final answer against the stub engine, and against the real model by hand, recorded in the pull request.
- [ ] Each bundle still holds the version its listing's caption shows, and the build still fails when they differ.
- [ ] No provider key or provider request is involved: a network log shows only the weights' and libraries' hosts.

## Tests

Vitest for each request path over recorded output; the Playwright check against the stub engine.

## Docs to update

`apps/manual/README.md` and the book plan's todo table.

## Risks and open questions

- A seam may reach for a Node API in the browser bundle, which `check:playground` would show.
- Adding `openai` or `@langchain/openai` to a bundle grows its shared chunk.
- The adapter needs the `stream` and tool-call fields that each client sends; the request-path tests record them.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
