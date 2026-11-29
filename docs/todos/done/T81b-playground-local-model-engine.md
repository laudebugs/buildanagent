# T81b: Run a model on the reader's device behind the playground's bridge

| Field | Value |
| --- | --- |
| ID | `T81b` |
| Status | `done` |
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
- The AI SDK, OpenAI Agents and LangChain harnesses, whose scripted models answer in process: [T81d](../ongoing/T81d-playground-local-model-for-more-sdks.md) wires the AI SDK, and [T81e](../ready/T81e-playground-local-model-for-agents-and-langchain.md) wires the other two, each to this todo's adapter through a chat-completions seam.

## Tasks

- [x] Add the worker, its lazy load and the message protocol to the existing bridge: `src/playground/local-model/engine-worker.ts` and `engine-service.ts`, `client.ts`, `protocol.ts`, and the `model-request` messages in `host.ts` and `public/playground/frame.js`.
- [x] Add the adapter and the manual JSON bridge from T81a, with tests over recorded model output: `src/playground/shims/sdk-check.ts` gives a local run our gateway's `openaiChat()` over the fetch shim, the worker answers through `manualBridge()`, and `test/local-model-engine.test.ts` runs our SDK's tool loop over Qwen3 1.7B's recorded output.
- [x] Add the failure states and the no-WebGPU fallback: `src/playground/local-model/failures.ts` and the status line in `src/scripts/playground-model.ts`.
- [x] Extend `_headers` and its test: `connect-src` names the three hosts, and `test/playground.test.ts` and `test/build.test.ts` hold it to `MODEL_HOSTING`.
- [x] Add the service-worker regression test beside the offline worker's tests: `test/offline-model-cache.test.ts`.
- [x] Add a Playwright check, loaded through `scripts/lib/browser-check.mjs`, that runs one listing against a stub engine (no download) and one against the real model by hand, recorded in the pull request: `check:playground-local-model`, and the real run below.

## Acceptance criteria

- [x] A listing runs to its final answer against the local model on a desktop with WebGPU, and the replay beside it is unchanged: the real run below. `03-tool-loop.ts` has no replay beside it in its chapter; the playground changes no replay on any page.
- [x] A reader without WebGPU sees a plain message and the scripted model: `check:playground-local-model`'s no-WebGPU scenario, whose run's checks all hold and which never requests the engine worker.
- [x] A page that never opens the playground downloads no WebLLM code and no weights: `check:playground-local-model` asserts from the network log, with the switch on and the panel closed, and without the switch after a scripted run.
- [x] The service-worker test fails if the worker is changed to store a cross-origin request or to delete a cache outside the `manual-` prefix: proved by three mutations of `src/offline/worker.ts`, each reverted (dropping the origin check, storing a cross-origin fetch, deleting every cache but its own on activate).
- [x] No provider key or provider request is involved: a network log shows only the weights' and libraries' hosts. The real run's log holds `127.0.0.1:47181`, `huggingface.co`, `us.aws.cdn.hf.co` and `raw.githubusercontent.com`, and nothing else.

## Tests

Vitest for the adapter, the bridge and the failure states; the service-worker test with the offline worker's fixtures; the header test; a Playwright check with a stub engine.

## Docs to update

`apps/manual/README.md`, ADR 0059 if its protocol notes change, and the book plan's BK25 with the chosen hosting.

## Risks and open questions

- Tool calling may disappoint even after T81a's measurement; the failure states must show that in words.
- The weights' host is the owner's open question 1, and a switch to R2 adds a CORS rule and a custom domain.
- A real-model run needs a GPU, so it is run by hand.

## Outcome

**The real-model run (2026-11-29).** Qwen3 1.7B ran `packages/sdk/examples/03-tool-loop.ts` once through the built playground at `/call-workflow-loop/?local-model=1.7b`, in headed Chrome 158 with WebGPU on the 16 GB M1 Pro that T81a used. The run reused T81a's Chrome profile and its cached weight shards, and first deleted WebLLM's cached config, tokenizer and model library, so those came over the network under the book's own policy.

- **Result:** "Finished against Qwen3 1.7B on this device, in 3 model calls: 5 checks held, 1 not held." The model's last answer was "The weather in Lisbon is 21°C." The check that did not hold, "the run ends on the model's text answer", compares the scripted model's exact text.
- **Time:** 4.4 s from Run to the loaded model, then 4.3 s for the run.
- **Network:** `127.0.0.1:47181` (38 requests), `huggingface.co` (5), `us.aws.cdn.hf.co` (1, the tokenizer's redirect) and `raw.githubusercontent.com` (1, the model library). Chrome logged no content security policy violation.
- **Memory:** 75% free and 8,045 MB of swap before the run, 41% free and 7,989 MB of swap after it, so the guard (abort under 30% free or at 4 GB of swap growth) never fired.

**The high code review's fixes (2026-11-29).** The library now loads from commit `146ed9cd4b4062e967b017fd2291f7106b50599f` of `mlc-ai/binary-mlc-llm-libs`, and each model's record carries sha384 hashes of its library, chat config and tokenizer. Every page is back to `connect-src 'self'`. The engine worker gets its own policy under `/playground/local-model/*`, which adds `https://huggingface.co`, `https://*.hf.co` and `https://raw.githubusercontent.com`. A probe in headless Chrome 143 on the built book confirmed that Chrome applies the worker's own policy: the worker fetched the 1.7B model's config, tokenizer and library, and the page's same fetches were blocked.

The review also raised three notes on the spec, recorded here:

- **The "replay unchanged" criterion holds only vacuously.** `03-tool-loop.ts` has no replay beside it in its chapter, so the real run could not show a replay staying the same. What holds is that the playground changes no replay on any page.
- **Resume is tested with stubs only.** The interrupted download that resumes runs in `test/local-model-engine.test.ts` and `check:playground-local-model` against stand-ins for WebLLM. No real download was interrupted, so WebLLM's own shard cache is trusted, not tested.
- **`check()` reports without throwing in a local run.** The examples' checks assert the scripted model's exact exchange, which a real model is not meant to reproduce. A throw would end the run at the first difference, before the reader sees what the model did, so a local run lists each check as held or not held and goes on.

**The medium code review's fixes (2026-11-29).** A second real run checked the final worker policy and the integrity hashes against real WebLLM. The policy had dropped `worker-src 'self'` and `frame-ancestors 'none'` before the run. The run used the same Mac, Chrome profile, page and listing as the first one, served by `serveBook()` with `public/_headers` on port 47181. It deleted the cached config, tokenizer, `tensor-cache.json` and model library first, so those four crossed the network and the three hashed files passed WebLLM's checks.

- **Result:** "Finished against Qwen3 1.7B on this device, in 3 model calls: 5 checks held, 1 not held." The model's last answer was "The weather in Lisbon is 21°C.", and the check that did not hold is the same exact-text check as in the first run.
- **Time:** 3.9 s from Run to the loaded model, then 4.4 s for the run.
- **Network:** `127.0.0.1:47181` (37 requests), `huggingface.co` (5: the config, the tokenizer, `tensor-cache.json` and two `resolve-cache` redirects), `us.aws.cdn.hf.co` (1, the tokenizer's bytes) and `raw.githubusercontent.com` (1, the library at commit `146ed9cd`). No request failed.
- **Policy:** Chrome logged no content security policy violation. The page had two workers, the editor's TypeScript worker and the engine worker, and the engine worker started none of its own. The policy keeps no `frame-ancestors`, which a worker ignores, and the low review's fix sets `worker-src 'none'`, because a browser checks a worker against `worker-src`, then `child-src`, then `script-src`, never `default-src`.
- **Memory:** 52% free and 5,939 MB of swap before the run, 29% free and 6,784 MB of swap just after it, with Chrome still open. The run took 11 s, so the guard's 30-second check never fired; with Chrome closed, free memory went back to 52%.

**The low code review's fixes (2026-11-29).** The engine worker's policy gains `worker-src 'none'`, because the earlier comments wrongly said `default-src` blocks workers. `NET_ERROR` matches only Chrome's connection codes, so `net::ERR_BLOCKED_BY_CSP` reads as an engine failure. A request aborted while the model loads now rejects with an `AbortError`, as an aborted fetch does. A test shows that `pricedScripted()` says its price note once per frame.

Three limits are known. First, the weight shards and `tensor-cache.json` are pinned to the Hugging Face commit but not hash-checked, because WebLLM 0.2.89's record has an integrity field only for the config, the tokenizer and the library. Second, the reply reaches the example whole: the fetch shim sends its server-sent events only after the model finishes, because the bridge must parse the complete JSON before it knows whether the reply is a tool call or an answer. Third, the two examples that price their calls show `claude-sonnet-5-5`'s illustrative prices in a local run; the run's console says so once, and the model on the device costs nothing.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step. On this Mac, the root `pnpm test` stops at `verify/copilot-sdk`, which needs Linux's `unshare`, so the manual's own suite ran instead: every Vitest file passes when run on its own, though a full run under a load average above 100 timed out in two unrelated book tests
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message (high 10, 9 fixed and 1 explained in 396c353b; medium 7, all fixed in 10844d4a; low 4, all fixed in ebdff1b5)
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description (9 findings, all fixed in 525c65f4)
