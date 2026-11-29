# Qwen3 1.7B and 4B finish the book's tool loops in a browser; Qwen3 0.6B does not, and WebLLM's `tools` parameter fails for all three

**Status:** the measurement finished on 2026-11-29 and the report applies the owner's rule as written before it. The facts below are as of that date. The fact-check log is [fact-check-tool-calling-on-small-browser-models.md](fact-check-tool-calling-on-small-browser-models.md), and every run is in [`tool-calling-spike-run/results.jsonl`](tool-calling-spike-run/results.jsonl).

[The browser-playground report](browser-playground.md) named one risk for a local model: no source says how reliably a small model calls tools. We therefore ran the 19 runnable tool-using listings of our SDK against Qwen3 0.6B, 1.7B and 4B, five times each, through two WebLLM bridges and Transformers.js in desktop Chrome with WebGPU. Qwen3 1.7B finished 94 of 95 runs and Qwen3 4B finished 81, so both pass the owner's threshold of 80%, and Qwen3 0.6B finished 2 and fails. Both larger models still pass when a call that an example's own gate denied counts against the run. The playground's picker therefore offers only the larger models, Qwen3 1.7B and 4B, and T81b will build the engine on a manual JSON bridge, because WebLLM's own `tools` parameter refused every run.

## The rule was fixed before the first run

The owner confirmed the go/no-go rule on 2026-11-29, before any measurement, and settled two points of it the same day. The rule says a run finishes when the model calls at least one tool, every tool call parses and matches its tool's schema, every tool runs, and the model gives a final answer within the example's step cap. Each cell, one model through one bridge, gets five runs of each listing, which makes 95 runs. A model passes with a bridge when at least 80% of those runs finish, so at most 19 of 95 may fail, and a model passes when it passes with either WebLLM bridge. Transformers.js is a second runtime that the report prints beside the verdict but does not count in it, because the picker's engine is WebLLM ([the todo's rule](../../todos/done/T81a-playground-tool-calling-spike.md#the-gono-go-rule-the-owner-confirmed-it-on-2026-11-29-before-any-measurement)).

The first point is the tool-call requirement. After the smoke run showed Qwen3 0.6B answering without calling any tool, the owner ruled on 2026-11-29 that a run with no tool call fails as `no-tool-call`. Every listing's scripted loop calls a tool, so an answer without a call is a guess at what a tool would return.

The second point is a call that the example's own gate denies, which the owner ruled on 2026-11-29 is not a failure. The denied call did what the example's policy said, so the run is judged on what the model did next. The results below follow that ruling, and the verdict gives the strict count beside it, in which a finished run with a denied call fails.

Three outcomes were fixed for the picker. If Qwen3 0.6B passes, it offers all three models. If 0.6B fails and 1.7B or 4B passes, it offers the larger models that pass. If none passes, the playground keeps the scripted model and treats a local model as an experiment. The summary script applies the threshold in code ([`tool-calling-summary.mjs`](../../../apps/manual/scripts/tool-calling-summary.mjs)), so the verdict below is the script's output, not a reading of the table.

## The harness runs the real SDK examples against a real model through our own fetch seam

The harness bundles each listing the way the playground does, with one more esbuild plugin that swaps in the measuring stand-ins, and loads it in a Chrome page. A local `fetch` shim answers `POST {baseURL}/chat/completions` from the example's model call, hands the request to a bridge, and streams the reply back as OpenAI chunks. The listings therefore run unchanged, with their own system prompt, input, tools and step cap, and only the model is real. The runner ([`tool-calling-spike.mjs`](../../../apps/manual/scripts/tool-calling-spike.mjs)) serves the page on a loopback port, drives a headed Chrome through Playwright, loads one model per cell and appends one JSON line per run. Chrome received no key or secret, and the models are public.

The two WebLLM bridges differ in who writes the tool-call format:

- **`tools`:** WebLLM's `tools` parameter as it stands, with the tool schemas passed as the request's `tools`.
- **`manual`:** the tool schemas go into the system prompt, WebLLM's JSON mode (`response_format` with a JSON schema) constrains each reply to one envelope, either a tool call or a final answer, and the bridge maps the parsed envelope to an OpenAI tool call. Earlier turns are rewritten into the same envelopes, and each tool result comes back in `<tool_response>` tags, which is the wrapping Qwen3's own chat template gives tool results.

A third bridge, `transformers-tools`, passes the tools to Transformers.js's text-generation pipeline, which applies Qwen3's chat template with them and which gained `tools` in 4.2.0.

A classifier decides each run. It reads the example's first loop, its `continueRun()` resumptions and the loops they start, and names every failure mode it sees. It reports the first in a fixed order as the run's outcome, so that a timeout or runtime error outranks a bad call, and a bad call outranks a loop that merely stopped. The modes are `timeout`, `runtime-error`, `unparseable-call`, `unknown-tool`, `schema-mismatch`, `tool-error`, `step-cap`, `no-tool-call` and `no-final-answer`. Following the owner's ruling, a call that an example's own gate denied is not a failure.

The examples' own `check()` assertions do not count toward a run. They assert the scripted model's exact exchange, such as the mock's exact text, and a real model is not meant to reproduce that. A run can therefore finish while those checks fail, and the results file records the checks beside the outcome without using them.

## The measurement ran on one M1 Pro, with versions and revisions pinned

Every run in the file shares one machine and one set of versions. The machine is an Apple M1 Pro with 16 GB of unified memory, running desktop Chrome 158.0.8127.38 in a headed window. The WebGPU adapter reported vendor "apple" and architecture "metal-3". Settings were the same for every run: a limit of 1024 output tokens, thinking off, and 300 seconds per run before a timeout.

| Component | Version |
| --- | --- |
| `@mlc-ai/web-llm` | 0.2.89 |
| `@huggingface/transformers` | 4.3.2 |
| `onnxruntime-web` | 1.31.0-dev.20260914-8d85527a0 |
| `@buildanagent/sdk` | 0.1.0-alpha.49 |
| `esbuild` | 0.28.2 |

Each model loads from a pinned Hugging Face commit, so every run read the same weights.

| Size | WebLLM build (`mlc-ai/`) and revision | Transformers.js build (`onnx-community/`) and revision |
| --- | --- | --- |
| 0.6B | `Qwen3-0.6B-q4f16_1-MLC`, `8c14ce481d4c692769976ad52afea453a102df19` | `Qwen3-0.6B-ONNX`, `79346d370dfae34801d26993fda9ae2372900fd0` |
| 1.7B | `Qwen3-1.7B-q4f16_1-MLC`, `80b3abcec6c3b3f5355dc0cc99cc4fb578f192bc` | `Qwen3-1.7B-ONNX`, `3231b522c6e703b2f9b3cd8ea27426a1289a02f2` |
| 4B | `Qwen3-4B-q4f16_1-MLC`, `a5c9fab855e3ccbdfed2e7e69683d75f30332161` | `Qwen3-4B-ONNX`, `ca652ef636e8b121ff4a1607c37ab578cb866987` |

Transformers.js loaded the ONNX builds at `q4f16` on WebGPU.

## Nineteen listings ran, five times each, which makes 95 runs per cell

The todo counts 21 examples of our SDK that give the model tools and excludes two. `06-tool-failures` is in no chapter listing, so the playground does not bundle it. `11-charge-crash-resume` starts a fake payments server through `node:http`, so it cannot run in a browser. The other 19 ran: `03-tool-loop`, `04-scripted-model`, `05-order-status-tool`, `07-identity-tool`, `07-stop-step-cap`, `08-stop-done-tool`, `09-gate-and-redact`, `09-stop-triage-output`, `10-steering`, `11-approval-resume`, `11-prepare-step`, `11-scripted-turns`, `12-approval-gate`, `12-approval-tamper`, `12-budget`, `12-subagent-as-tool`, `13-triage-agent`, `15-decision-gate` and `17-plan-buffer`.

Seven cells ran, each with 19 listings and 5 runs per listing, so 665 runs in all: the three sizes through `tools` and through `manual`, plus Qwen3 0.6B through Transformers.js.

## Qwen3 1.7B finishes 99% of runs, 4B finishes 85%, and 0.6B finishes 2%

The table gives each cell's finished runs, its failure modes and its median time per run. A time covers one run from the first model call to the classified end, with the model already loaded, and the median counts every run in the cell.

| Model | Bridge | Listings | Runs | Finished | Share | Median per run | Failure modes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Qwen3 0.6B | `manual` | 19 | 95 | 2 | 2% | 0.8 s | `no-tool-call` 93 |
| Qwen3 1.7B | `manual` | 19 | 95 | 94 | 99% | 2.4 s | `tool-error` 1 |
| Qwen3 4B | `manual` | 19 | 95 | 81 | 85% | 5.3 s | `no-tool-call` 9, `tool-error` 5 |
| Qwen3 0.6B | `tools` | 19 | 95 | 0 | 0% | 0.0 s | `runtime-error` 95 |
| Qwen3 1.7B | `tools` | 19 | 95 | 0 | 0% | 0.0 s | `runtime-error` 95 |
| Qwen3 4B | `tools` | 19 | 95 | 0 | 0% | 0.0 s | `runtime-error` 95 |

Qwen3 0.6B answered without calling a tool in 93 of 95 runs. Its two finished runs were both of `13-triage-agent`. Qwen3 1.7B failed once, on `17-plan-buffer`, where a tool refused the model's action ("Invalid action: pack the items."). Qwen3 4B failed on three listings: it never called a tool in all five runs of `08-stop-done-tool` and in four of five of `12-budget`, and in all five runs of `17-plan-buffer` a tool refused its actions ("Invalid action: pack item1."). The 4B model is the slower of the two passing models and the less reliable one.

Every denied call in a finished run came from one listing, `09-gate-and-redact`, whose gate denies every `close_ticket` call by design ("Closing needs a supervisor."). Ten finished WebLLM runs include such a call: all five 1.7B runs of that listing, four of which saw only denied calls, and all five 4B runs.

## WebLLM's `tools` parameter fails for every size because web-llm 0.2.89 lists no Qwen3 model for it

All 285 runs through `tools` failed in under 150 milliseconds, with the same `runtime-error`: `UnsupportedModelIdError`, which says the model "is not supported for ChatCompletionRequest.tools" and lists the models that support function calling. Those are Hermes-2-Pro and Hermes-3 builds of 7B and 8B. The cause is WebLLM's refusal, before any generation, so the cells say nothing about how well a Qwen3 model would use that parameter. The result matches the earlier report's reading of the README, which labels `tools` as work in progress. The manual bridge therefore carries every pass in the verdict.

## The verdict: Qwen3 1.7B and 4B pass, 0.6B fails, and the picker offers the larger two

Applying the threshold of 80% to the WebLLM rows gives the summary script's output:

- **Qwen3 0.6B fails:** 2 of 95 runs finished with the best bridge.
- **Qwen3 1.7B passes:** 94 of 95 runs finished, 99%.
- **Qwen3 4B passes:** 81 of 95 runs finished, 85%.

Counted strictly, with a finished run that included a denied call counted as a failure, the verdict stands. Qwen3 1.7B finishes 89 of 95, 94%, and Qwen3 4B finishes 76 of 95, 80%: exactly 19 failures, the most the threshold allows, and still a pass. Qwen3 0.6B's two finished runs had no denied call, so it stays at 2 of 95.

The picker's outcome is the second of the three fixed ones: it offers only the larger models that pass, Qwen3 1.7B and 4B. Qwen3 0.6B stays out of the picker, which also removes it from the phone sheet, and the owner's rule leaves that change to the owner. The scripted model remains the only choice on a phone, which T84 builds.

## T81b, T81c and T84 follow from the result

The result settles four choices for the todos that wait on it.

First, Qwen3 1.7B is the desktop default, because it is both the most reliable of the passing models (99% against 85%) and the fastest (a median of 2.4 s against 5.3 s). The owner proposed it before the measurement, and the measurement supports it. Second, T81b builds its engine on the manual JSON bridge, whose parser and envelope schema already exist in [`apps/manual/src/playground/local-model/`](../../../apps/manual/src/playground/local-model/) and are unit-tested, and it does not build on WebLLM's `tools` parameter. T81b should re-run the `tools` cells if a later WebLLM release adds Qwen3 to `functionCallingModelIds`. Third, T81c's picker lists Qwen3 1.7B (recommended) and 4B beside the scripted model, with no 0.6B entry. Fourth, T84's phone sheet keeps the scripted model alone, because the one phone-sized candidate, Qwen3 0.6B, fails.

## Transformers.js finished 12 of 70 measured runs for Qwen3 0.6B, then stalled twice

The Transformers.js cell is reported beside the verdict and counts toward nothing in it. Of the cell's 95 recorded runs, 70 were measured: 12 finished, 54 failed as `no-tool-call` and 4 as `unparseable-call` (each of those 4 also had no final answer). That gives a share of 17%, and 11 of 70 strictly, because one finished run of `09-gate-and-redact` included a denied call. The finished runs came from four listings: `09-gate-and-redact`, `11-approval-resume`, `12-approval-gate` and `12-approval-tamper`. The median time per measured run was 0.8 s. The other 25 rows were not measured. They are `runtime-error` rows that say the browser had closed, two from runs of `12-budget` that stalled and 23 from later runs that never started. The summary script leaves such rows out of the share and reports them on their own, as "70 runs measured, 25 not measured".

Each stall followed the same pattern. One run made no progress after the model loaded, and swap grew by 5 GB or more while the run sat. The first, on `12-budget` run 0, was stopped by hand after 8 minutes with swap at 6 GB. The second, on the resumed `12-budget` run 1, was stopped by hand after 20 minutes, while swap had grown from 1.3 GB to 6.8 GB. The runner recorded the 23 remaining runs of the cell as `runtime-error` when that second stop closed the browser. Qwen3 1.7B and 4B were therefore never measured on Transformers.js. The result for 0.6B alone shows the same weakness as the WebLLM manual bridge, which is no tool call, so the run does not change the verdict. We cannot say whether the stalls come from Transformers.js, ONNX Runtime Web or this machine's memory.

## An out-of-memory crash led to a memory guard

The first full attempt, on 2026-11-29, ran the machine out of memory. A kernel watchdog restarted it, with swap and the memory compressor full and Chrome among the busiest tasks. The runner gained these safeguards before the measurement resumed:

- **A fresh Chrome for each cell**, closed when the cell ends, so the model's GPU and WebAssembly memory returns to macOS.
- **A guard before each model load and each run** that reads the free share from `memory_pressure` and the swap in use. It stops cleanly when free memory falls below a floor (3 GB by default) or swap has grown past a limit, and the same command resumes from the results file.
- **An in-run watchdog** that reads memory every 5 seconds during a run and closes Chrome at once on a breach.
- **WebLLM cells first**, so the verdict's cells run before the Transformers.js cell.

The two stalls led to two more changes after the measurement. First, the runner now has its own timeout. The page's timer cannot fire while the page or its GPU is stuck, so the runner waits the run's 300 seconds plus 60 more for a result. When none comes, it closes Chrome, records a `timeout` that says the page stopped responding, and opens a fresh Chrome with the model for the next run. Second, a run whose page or browser closed under it is no longer recorded: the runner reopens Chrome and goes on, and a later resume runs the skipped run again. A resume also reruns the 25 page-closed rows already in the results file, which stays as recorded.

The guard stopped the run four times on swap growth (1.7 GB and 1.2 GB over a 1.0 GB limit, then 3.1 GB and 4.6 GB over 3.0 GB), and the owner raised the swap limit to 3 GB and then to 8 GB. The run notes record each stop and resume. A guard stop leaves the results file as it was, because the file keeps every finished run and a rerun skips them.

## The numbers hold for one machine, one run of five per listing, thinking off and 1024 tokens

Four limits bound the result. First, one machine produced all of it, an M1 Pro with 16 GB: a machine with less memory or a different GPU may load these models more slowly or not at all, and the times are not a promise for readers. Second, each listing ran five times at default sampling, so a share such as 85% carries sampling noise, and the 4B model's failures cluster on three listings. Third, thinking was off and the limit was 1024 output tokens, and the manual bridge turns thinking off anyway because JSON mode leaves no room for a `<think>` block; a model with thinking on might call tools differently. Fourth, 19 listings of our SDK stand in for "the book's tool loops", and the other SDKs' examples (T82 and T83) may behave differently.

The measurement stays out of CI by design, because it needs a GPU and a loaded model. The harness's own unit tests run offline in CI: they cover the fetch shim, both WebLLM bridges, the manual bridge's parser, the Transformers.js parser and the run classifier, against recorded model output ([`apps/manual/test/local-model.test.ts`](../../../apps/manual/test/local-model.test.ts)).

## The three models are Apache-2.0, and the build repositories state no licence of their own

Each Qwen3 model card on Hugging Face states `license: apache-2.0`: [Qwen/Qwen3-0.6B](https://huggingface.co/Qwen/Qwen3-0.6B), [Qwen/Qwen3-1.7B](https://huggingface.co/Qwen/Qwen3-1.7B) and [Qwen/Qwen3-4B](https://huggingface.co/Qwen/Qwen3-4B). The runs used converted builds in other repositories: the `mlc-ai` WebLLM builds and the `onnx-community` ONNX builds. Their model cards state no licence and name the Qwen3 model as their base. The converted weights are derivatives of Apache-2.0 models, but the repositories do not say so, and we did not check their files for a licence. T81c's setup dialog should name the Qwen3 licence and link the original card.

## What to read next

The report settles T81a. T81b builds the engine on the manual bridge, T81c builds the picker for Qwen3 1.7B and 4B, and T84 keeps the phone sheet scripted. Rerun the measurement with `node apps/manual/scripts/tool-calling-spike.mjs` and summarise it with `node apps/manual/scripts/tool-calling-summary.mjs` when WebLLM, a model revision or the SDK changes.
