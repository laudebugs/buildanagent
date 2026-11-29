# T81a: Measure tool calling on small in-browser models before the playground promises any

| Field | Value |
| --- | --- |
| ID | `T81a` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T79](../done/T79-playground-runner.md) |
| Size | M |

## Goal

Find out whether Qwen3 0.6B, 1.7B and 4B can finish the chapters' multi-step tool loops in a browser, and record a go or no-go for each. The report's main risk is that no source says how reliably such models call tools, so the playground's local model waits on this measurement. The result decides what T81b and T81c build.

## Context

- [`browser-playground.md`](../../research/book/browser-playground.md), "WebLLM is the closest runtime, and tool calls on small models are the main risk". WebLLM's README labels `tools` and `tool_choice` "(WIP)", and its `functionCallingModelIds` list holds only Hermes 2 Pro and Hermes 3 models of 7B and 8B size. The README supports "manual function calling without `tools` or `tool_choice`".
- The Qwen3 model card, which points to Qwen-Agent's tool-calling templates and parsers; we write the equivalent.
- Transformers.js 4.3.2, which added `tools` to its text-generation pipeline in 4.2.0, as a second runtime to try.
- [T79](../done/T79-playground-runner.md): the runner and the `fetch` seam each harness accepts.

## The go/no-go rule (the owner confirmed it on 2026-11-29, before any measurement)

- **What runs.** The 19 runnable examples of our SDK that the playground bundles and that give the model tools (`06-tool-failures` is in no listing, and `11-charge-crash-resume` imports `node:http`, so neither runs in a browser), each with the example's own system prompt, input, tools and step cap, against Qwen3 0.6B, 1.7B and 4B, through each bridge: WebLLM's `tools` parameter, and the manual bridge (schemas in the prompt, WebLLM's JSON mode, the parsed result mapped to a tool call). Transformers.js runs the same listings as a second runtime.
- **What counts as finished.** A run finishes when the model calls at least one tool, every tool call parses and matches its tool's schema, every tool runs, and the model gives a final answer within the example's step cap. The tool-call requirement is the owner's ruling of 2026-11-29, made after the smoke run showed Qwen3 0.6B answering without calling any tool; every listing's scripted loop calls one, so such an answer is a guess and fails as `no-tool-call`. The example's own checks do not count: they assert the scripted model's exact exchange, which a real model is not meant to reproduce.
- **A call the example's own gate denies.** Such a call is not a failure (the owner's ruling, 2026-11-29). The denied call did what the example's policy said, so the run is judged on what the model did next. Counted strictly, as failures, the finished runs with a denied call leave Qwen3 1.7B at 89 of 95 and Qwen3 4B at 76 of 95, which is exactly 19 failures and still a pass.
- **Runs.** 5 runs per listing, per model and bridge, at each model's default sampling settings: 95 runs per cell.
- **Threshold.** A model passes with a bridge when at least 80% of its runs finish: at most 19 of 95 may fail. A model passes when it passes with either WebLLM bridge; Transformers.js is reported beside them, outside the verdict, because the picker's engine is WebLLM.
- **Outcome for the picker.** If Qwen3 0.6B passes, the picker offers all three models. If 0.6B fails but 1.7B or 4B passes, it offers only the larger models that pass. If none passes, the playground keeps the scripted model and treats a local model as an experiment.
- **Where it runs.** Desktop Chrome 158 with WebGPU on an Apple M1 Pro with 16 GB, run by hand: the measurement needs a GPU, so it stays out of CI by design. The harness's unit tests for the `fetch` shim and the tool-call parsing run offline in CI.

## Scope

**In scope**

- A harness that runs each runnable listing of our SDK (the set T79 bundles) against each of Qwen3 0.6B, 1.7B and 4B through WebLLM, in desktop Chrome with WebGPU, and counts the loops that finish: every tool call parsed, every tool run and a final answer returned, within the example's step cap.
- Two bridges, tried in order: WebLLM's `tools` parameter as it stands, and a manual bridge that puts the tool schemas in the prompt, constrains the output with WebLLM's JSON mode and maps the parsed result to a tool call. A Transformers.js run on the same listings.
- A measurement report in `docs/research/book/` (with its own fact-check log) that records the model ids and revisions, the runtime versions, the number of listings and runs per cell, the failure modes and the time per run.
- A go or no-go rule, written before the first run and confirmed by the owner, that the report applies. The report's two outcomes are fixed: if the small models fail, the picker offers only the larger ones, or the playground keeps the scripted model and treats the local model as an experiment.

**Out of scope**

- The engine, the picker and the setup dialog (T81b, T81c), phones (T84) and other harnesses (T82, T83).

## Tasks

- [x] Write the go/no-go rule, including its numeric threshold (the share of runnable listings whose loop must finish, per model) and the number of runs per cell, before measuring; send it to the owner.
- [x] Build the harness over T79's bundles and a `fetch` shim that answers `POST {baseURL}/chat/completions` from the engine. Evidence: `apps/manual/spikes/tool-calling/` and `apps/manual/src/playground/local-model/fetch-shim.ts`.
- [x] Run Qwen3 0.6B, 1.7B and 4B through every runnable listing with each bridge, and record the counts. Evidence: all six WebLLM cells ran 95 runs each, in `docs/research/book/tool-calling-spike-run/results.jsonl` and `summary.txt`.
- [x] Try Transformers.js on the same listings. Tried on Qwen3 0.6B only: 70 runs ran to an outcome (12 finished) before the pass stalled twice and was stopped by hand, so 1.7B and 4B were not measured on it; the stalls are in `run-notes.txt` and [the report](../../research/book/tool-calling-on-small-browser-models.md).
- [x] Check each model's licence and record it (the report checked only Qwen3 1.7B's, Apache-2.0). All three Qwen3 cards state Apache-2.0; the mlc-ai and onnx-community builds state none (fact-check rows T81a-49 to T81a-51).
- [x] Draft the report with `/anthropic-skills:writing`, with a fact-check row for each number. Evidence: [the report](../../research/book/tool-calling-on-small-browser-models.md) and its log.

## Acceptance criteria

- [x] The report gives, for each model and bridge, the listings run, the loops finished and the failure modes, and names the hardware and browser. Evidence: its results table and its section on the machine.
- [x] It applies the go/no-go rule as written beforehand, and states one of three outcomes for the picker: all three models, only the larger ones, or the scripted model only. Evidence: the larger ones only, Qwen3 1.7B and 4B.
- [x] Every figure has a row in its fact-check log, and `pnpm fact-check-logs` passes. Evidence: `docs/research/book/fact-check-tool-calling-on-small-browser-models.md`, 57 rows.
- [x] The three model licences are recorded. Evidence: the report's licence section.
- [x] The spike's code runs offline in CI or stays out of CI by design, and the report says which. Evidence: the measurement stays out of CI, and `apps/manual/test/local-model.test.ts` runs offline.

## Tests

The harness's own unit tests for the `fetch` shim and the tool-call parsing run offline against recorded model output. The measurement runs need a GPU, so they are run by hand and recorded in the report.

## Docs to update

`docs/research/book/` (the report and its log), `AGENTS.md`'s `book/` entry, and the book plan's BK25 with the outcome.

## Risks and open questions

- A 0.6B model may fail every loop, which leaves the picker to the larger models and makes T84's phone sheet scripted-only; the owner decides that change.
- WebLLM and the models change quickly, so the report dates every version.
- The threshold is a judgment; the owner confirms it before the measurement.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step (the manual's 993 Vitest tests and 165 script tests pass)
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message (high 16, 14 fixed and 2 explained in fceed513; medium 10, all fixed in 391904b4; low 3, all fixed in 70acb060)
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description (14 findings, 11 fixed and 3 left as cosmetic, in 75a00d95)

## Outcome

Qwen3 1.7B and 4B pass the owner's rule through the manual JSON bridge: 1.7B finished 94 of 95 runs (median 2.4 s) and 4B finished 81 of 95 (median 5.3 s). Both still pass when a call the example's gate denied counts as a failure (89 and 76 of 95). Qwen3 0.6B fails, with 2 of 95 runs finished and 93 that called no tool. WebLLM's `tools` bridge failed 95 of 95 for every size, because web-llm 0.2.89 refuses models outside `functionCallingModelIds`. The picker's outcome is the larger models only, Qwen3 1.7B and 4B. T81b builds on the manual bridge with 1.7B as the default, T81c's picker lists 1.7B and 4B, and T84's phone sheet keeps the scripted model. Transformers.js finished 12 of the 70 runs it measured for Qwen3 0.6B and stalled twice, which left 25 runs not measured, and it stays outside the verdict. The measurement ran on one M1 Pro with 16 GB, after an out-of-memory crash that added a memory guard to the runner. The details are in [the report](../../research/book/tool-calling-on-small-browser-models.md).
