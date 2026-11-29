# T81d: Run the AI SDK, OpenAI Agents and LangChain listings against the local model

| Field | Value |
| --- | --- |
| ID | `T81d` |
| Status | `ready` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T81b](T81b-playground-local-model-engine.md), [T82](../done/T82-playground-more-sdks.md) |
| Size | M |

## Goal

Let a reader run the AI SDK, OpenAI Agents and LangChain listings against the model on their device, as T81b lets them run our SDK's listings. T82 bundles all three harnesses, but each one's scripted model answers in process, so no run sends the `fetch` that T81b's adapter answers. This todo wires each harness to the local model through the seam its own SDK documents for a custom endpoint.

## Context

- [T82](../done/T82-playground-more-sdks.md) and `apps/manual/README.md`, "The playground runs four harnesses' examples in a sandboxed frame": the stand-ins in `apps/manual/src/playground/shims/` and how each harness resolves.
- [T81b](T81b-playground-local-model-engine.md): the adapter that answers `POST {baseURL}/chat/completions` for the frame's `fetch` shim, with the manual JSON bridge as its tool-call path.
- The three seams, all over the chat-completions wire format:
  - the AI SDK: `createOpenAI({ baseURL, fetch })` from `@ai-sdk/openai`, which `verify/vercel-ai-sdk` already pins;
  - OpenAI Agents: an `openai` client with a custom `fetch`, which `verify/openai-agents-sdk` already pins, or a `Model` object of our own;
  - LangChain: `ChatOpenAI` from `@langchain/openai` with `configuration.fetch`, which `verify/langchain` already pins.

T81b's scope already fills a size M todo with the worker, the adapter, the failure states, the headers and the service-worker test, so this work has a todo of its own.

## Scope

**In scope**

- For each of the three harnesses, a local model that the stand-in hands an example in place of its scripted one when the reader picks the local model, through the seam above.
- Tests that each seam sends its requests to the adapter's `baseURL` through the frame's `fetch` shim, over recorded model output.
- A Playwright check, loaded through `scripts/lib/browser-check.mjs`, that runs one listing of each harness against T81b's stub engine.

**Out of scope**

- The picker (T81c), Google ADK (T83) and phones (T84).
- Examples that stay replay-only in T82.

## Tasks

- [ ] Wire the AI SDK harness through `createOpenAI({ baseURL, fetch })`.
- [ ] Wire the OpenAI Agents harness through an `openai` client with a custom `fetch`, or through a `Model` object if the client's `fetch` cannot reach the frame's shim.
- [ ] Wire the LangChain harness through `ChatOpenAI` with `configuration.fetch`.
- [ ] Add the tests and the Playwright check.
- [ ] Update the README's section on the three harnesses.

## Acceptance criteria

- [ ] One listing of each harness runs to its final answer against the stub engine, and against the real model by hand, recorded in the pull request.
- [ ] Each bundle still holds the version its listing's caption shows, and the build still fails when they differ.
- [ ] No provider key or provider request is involved: a network log shows only the weights' and libraries' hosts.

## Tests

Vitest for each seam over recorded output; the Playwright check against the stub engine.

## Docs to update

`apps/manual/README.md` and the book plan's todo table.

## Risks and open questions

- A seam may reach for a Node API in the browser bundle, which `check:playground` would show; the `Model` object is the fallback for OpenAI Agents.
- Adding `@ai-sdk/openai`, `openai` or `@langchain/openai` to a bundle grows its shared chunk.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
