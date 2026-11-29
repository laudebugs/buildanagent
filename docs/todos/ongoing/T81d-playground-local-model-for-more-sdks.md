# T81d: Run the AI SDK listings against the local model

| Field | Value |
| --- | --- |
| ID | `T81d` |
| Status | `ongoing` |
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

- [ ] Build the model with `createOpenAI({ baseURL, fetch }).chat(id)` and hand it to the harness.
- [ ] Add a test of the request path: a recording `fetch` receives `POST {baseURL}/chat/completions` and no `/responses` request. It fails if the code calls `createOpenAI(...)(id)`.
- [ ] Add the Vitest and Playwright checks below.
- [ ] Update the README's section on the AI SDK harness.

## Acceptance criteria

- [ ] One AI SDK listing runs to its final answer against the stub engine, and against the real model by hand, recorded in the pull request.
- [ ] The bundle still holds the version its listing's caption shows, and the build still fails when they differ.
- [ ] No provider key or provider request is involved: a network log shows only the weights' and libraries' hosts.

## Tests

Vitest for the request path over recorded output; the Playwright check against the stub engine.

## Docs to update

`apps/manual/README.md` and the book plan's todo table.

## Risks and open questions

- Adding `@ai-sdk/openai` to the bundle grows its shared chunk.
- A later `@ai-sdk/openai` release may change which API the bare call picks; the request-path test would show it.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
