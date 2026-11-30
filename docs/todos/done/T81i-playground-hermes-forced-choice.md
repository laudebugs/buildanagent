# T81i: Screen a Hermes-format bridge with a forced choice on SmolLM3 3B and Qwen3 0.6B

| Field | Value |
| --- | --- |
| ID | `T81i` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T81h](../done/T81h-playground-native-tool-formats-gpu-check.md) |
| Size | M |

## Goal

T81h found that prompting two models in their own tool-call formats helped MiniCPM5 2B and hurt Qwen3.5 2B, which on the native bridge answered in prose where the JSON bridge had made it choose. Our reading is that two things matter: a format the model was trained on, and a reply that must commit to calling or answering. The owner asked on 2026-11-29 to try both together on one or two models. This todo builds a bridge for the most common trained format, Hermes-style `<tool_call>{json}</tool_call>`, in which each reply must be either tool calls only or a plain answer with no call. It proves the prompt offline against each template, as T81g did, then screens two Hermes-format models on the GPU, as T81h did.

The two models are SmolLM3 3B (Apache-2.0, 2,053 MB), the strongest untested Hermes-format model in WebLLM 0.2.89, and Qwen3 0.6B (Apache-2.0, 1,403 MB), which finished 2 of 95 on the JSON bridge in T81a and is small enough for T84's phone sheet.

## Context

- [T81g](../done/T81g-playground-native-tool-formats.md): the native bridge, its offline text test and token check, and the copy of WebLLM's conversation wrapping, all of which this todo reuses.
- [T81h](../done/T81h-playground-native-tool-formats-gpu-check.md): the screen, the go rule and the committed guard, [`tool-calling-guard.mjs`](../../../apps/manual/scripts/tool-calling-guard.mjs).
- The official templates: `chat_template.jinja` in [HuggingFaceTB/SmolLM3-3B](https://huggingface.co/HuggingFaceTB/SmolLM3-3B) and [Qwen/Qwen3-0.6B](https://huggingface.co/Qwen/Qwen3-0.6B). Both ask for `<tool_call>\n{"name": …, "arguments": …}\n</tool_call>`.
- The WebLLM builds: `mlc-ai/SmolLM3-3B-q4f16_1-MLC` and `mlc-ai/Qwen3-0.6B-q4f16_1-MLC`, with their libraries at the spike's pinned library commit.

## Scope

**In scope**

- A `hermes` family in the native bridge: the template's own tools block and tool results, the template's own call format, and a forced choice. A reply is either one or more tool calls with nothing but whitespace around them, or a plain answer that holds no call.
- `--bridges native` for the two models, with their pins.
- The offline text test and the token check extended to both models.
- The 19-run screen of both models under the guard, and the full 95-run measurement, under T81a's rule, for a model that finishes at least 16, the go rule the owner gave the go-ahead for in T81h.
- The result, with its fact-check rows.

**Out of scope** (and which todo covers it)

- Adding any model to the picker: the owner's decision after the result.
- The playground's own bridge, which stays the manual JSON bridge.

## Tasks

- [x] Pin both templates and both builds' `mlc-chat-config.json`, and add the `hermes` family to the native bridge with its forced choice.
- [x] Extend the offline text test and the token check to both models, and make both pass.
- [x] Run the token check, then the screen for both models under the guard.
- [x] Run the full measurement for any model that finishes at least 16 of 19. Not needed: neither model met the go rule.
- [x] Write the result with its fact-check rows: each model's finished runs against its JSON-bridge figure where one exists, and its failure modes.

## Acceptance criteria

- [x] The offline text test and the token check pass for both models before the first GPU run.
- [x] The screen's file holds 19 measured runs for each model.
- [x] The result names each model's finished runs and failure modes, and says whether the forced choice was the reason for any change, as a reading.

## Tests

The offline text test and grammar tests in `apps/manual/test/native-formats.test.ts`, and the runner's tests.

## Docs to update

T81f's report or the new result, its fact-check log, BK25 and the plan's todo table, and `AGENTS.md`'s `book/` entry if a new report file is added.

## Risks and open questions

- SmolLM3's template also offers a Python-style tool format; the bridge uses only its JSON one.
- A forced choice may push a model into a malformed call where it would have answered. The screen's failure modes will show it.

## Outcome

Neither model met the go rule of 16 finished runs of 19, so neither got the full measurement, and the picker keeps Qwen3 1.7B and 4B. On the Hermes bridge with its forced choice, SmolLM3 3B finished 14 runs, with 2 timeouts (both with no model request recorded), 2 answers where a call belonged and 1 tool error. Qwen3 0.6B finished 9, with 9 answers where a call belonged and 1 tool error; it had finished none of the same listings' first runs on the manual bridge, and 2 of 95 over T81a. SmolLM3's two answers came on the two tersest listings, `07-stop-step-cap` ("Loop.") and `08-stop-done-tool` ("Answer."), where it asked for a clearer request.

On our reading, a trained format together with a forced choice helped Qwen3 0.6B far beyond its own earlier runs, and SmolLM3 3B beat every T81f model, though SmolLM3 has no earlier measurement of its own. The forced choice has a cost too: a model that opens with a sentence can no longer call, as Qwen3 0.6B did once on `05-order-status-tool`. Qwen3 0.6B's 47% beats three of the four T81f models under 2 GB but not MiniCPM5 2B (52%). Nineteen runs are a screen only. By the owner's decision of 2026-11-29 to wrap up, the model search pauses here: desktop readers already have a model that passes, and the best phone-sized result, Qwen3 0.6B's 9 of 19, is on our judgement far from usable. Two follow-ups remain open as proposals: rewriting the book's terse listing prompts and tool descriptions, and a full measurement of SmolLM3 3B if a second desktop model becomes a priority. The bridge stays in the spike for either.

Both models passed the offline text test and the token check before the screen. The guard ran the screen from 70% free memory and never stopped it.

Evidence: [the report's section](../../research/book/more-small-models-for-the-playground.md#with-a-trained-format-and-a-forced-choice-smollm3-3b-finished-14-of-19-and-qwen3-06b-9-of-19-so-neither-gets-the-full-measurement), its fact-check rows T81i-1 to T81i-28, [`results-hermes-check.jsonl`](../../research/book/tool-calling-spike-run/results-hermes-check.jsonl) and [`summary-hermes-check.txt`](../../research/book/tool-calling-spike-run/summary-hermes-check.txt).

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
