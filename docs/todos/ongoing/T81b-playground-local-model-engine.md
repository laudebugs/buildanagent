# T81b: Run a model on the reader's device behind the playground's bridge

| Field | Value |
| --- | --- |
| ID | `T81b` |
| Status | `ongoing` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T81a](../done/T81a-playground-tool-calling-spike.md), [T80a](../done/T80a-playground-panel.md) |
| Size | M |

## Goal

Put the winning model and bridge from T81a behind the playground, so a listing's loop runs against a model on the reader's device. One worker on the host page holds the weights, and every frame reaches it through the `postMessage` bridge. This todo also proves the book's offline service worker leaves the model alone.

## Context

- [`browser-playground.md`](../../research/book/browser-playground.md), "WebLLM is the closest runtime" and "The offline worker needs no change".
- [T81a](../done/T81a-playground-tool-calling-spike.md) and [its report](../../research/book/tool-calling-on-small-browser-models.md): Qwen3 1.7B and 4B pass and 0.6B fails. The engine's tool-call path is the manual JSON bridge (`apps/manual/src/playground/local-model/manual-bridge.ts`), which writes the tool schemas into the system prompt and constrains each reply with WebLLM's JSON mode. WebLLM's own `tools` parameter refused every Qwen3 run, because web-llm 0.2.89 accepts it only for Hermes models. Qwen3 1.7B is the default model.
- [ADR 0059](../../decisions/0059-offline-manual-service-worker.md) and `apps/manual/src/offline/`: the worker deletes only caches whose names start with `manual-` and never stores or serves a request that is cross-origin, not a GET, ranged or outside the build's list.
- `apps/manual/public/_headers`: `connect-src` must name the weights' host.

## Scope

**In scope**

- WebLLM (`@mlc-ai/web-llm`, pinned exactly, at least a week old) in a worker on the host page, loaded only when the reader picks a local model.
- An adapter that answers `POST {baseURL}/chat/completions` from the engine for the frame's `fetch` shim, with streaming, and the manual JSON bridge as its tool-call path.
- Failure states in words: no WebGPU, a failed download, an interrupted download that resumes, out of memory, and a model that stops mid-loop. A reader without WebGPU gets the scripted model.
- `connect-src` in `_headers` for the weights' host and, for WebLLM's defaults, the host of its model libraries, with the header test from T79 extended. Where the weights live (Hugging Face or R2) is the owner's open question 1; build for Hugging Face, the design's default, behind one setting.
- A service-worker regression test: with a model cache present and a fetch for cross-origin weights, the worker neither stores nor serves them, and an update's cache cleanup leaves the model cache alone.

**Out of scope**

- The picker, the setup dialog and the storage notice (T81c), and phones (T84).
- The AI SDK, OpenAI Agents and LangChain harnesses, whose scripted models answer in process: [T81d](../ready/T81d-playground-local-model-for-more-sdks.md) wires the AI SDK, and [T81e](../ready/T81e-playground-local-model-for-agents-and-langchain.md) wires the other two, each to this todo's adapter through a chat-completions seam.

## Tasks

- [ ] Add the worker, its lazy load and the message protocol to the existing bridge.
- [ ] Add the adapter and the manual JSON bridge from T81a, with tests over recorded model output.
- [ ] Add the failure states and the no-WebGPU fallback.
- [ ] Extend `_headers` and its test.
- [ ] Add the service-worker regression test beside the offline worker's tests.
- [ ] Add a Playwright check, loaded through `scripts/lib/browser-check.mjs`, that runs one listing against a stub engine (no download) and one against the real model by hand, recorded in the pull request.

## Acceptance criteria

- [ ] A listing runs to its final answer against the local model on a desktop with WebGPU, and the replay beside it is unchanged.
- [ ] A reader without WebGPU sees a plain message and the scripted model.
- [ ] A page that never opens the playground downloads no WebLLM code and no weights.
- [ ] The service-worker test fails if the worker is changed to store a cross-origin request or to delete a cache outside the `manual-` prefix.
- [ ] No provider key or provider request is involved: a network log shows only the weights' and libraries' hosts.

## Tests

Vitest for the adapter, the bridge and the failure states; the service-worker test with the offline worker's fixtures; the header test; a Playwright check with a stub engine.

## Docs to update

`apps/manual/README.md`, ADR 0059 if its protocol notes change, and the book plan's BK25 with the chosen hosting.

## Risks and open questions

- Tool calling may disappoint even after T81a's measurement; the failure states must show that in words.
- The weights' host is the owner's open question 1, and a switch to R2 adds a CORS rule and a custom domain.
- A real-model run needs a GPU, so it is run by hand.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
