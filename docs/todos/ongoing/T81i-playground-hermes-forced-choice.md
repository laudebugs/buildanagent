# T81i: Screen a Hermes-format bridge with a forced choice on SmolLM3 3B and Qwen3 0.6B

| Field | Value |
| --- | --- |
| ID | `T81i` |
| Status | `ongoing` |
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

- [ ] Pin both templates and both builds' `mlc-chat-config.json`, and add the `hermes` family to the native bridge with its forced choice.
- [ ] Extend the offline text test and the token check to both models, and make both pass.
- [ ] Run the token check, then the screen for both models under the guard.
- [ ] Run the full measurement for any model that finishes at least 16 of 19.
- [ ] Write the result with its fact-check rows: each model's finished runs against its JSON-bridge figure where one exists, and its failure modes.

## Acceptance criteria

- [ ] The offline text test and the token check pass for both models before the first GPU run.
- [ ] The screen's file holds 19 measured runs for each model.
- [ ] The result names each model's finished runs and failure modes, and says whether the forced choice was the reason for any change, as a reading.

## Tests

The offline text test and grammar tests in `apps/manual/test/native-formats.test.ts`, and the runner's tests.

## Docs to update

T81f's report or the new result, its fact-check log, BK25 and the plan's todo table, and `AGENTS.md`'s `book/` entry if a new report file is added.

## Risks and open questions

- SmolLM3's template also offers a Python-style tool format; the bridge uses only its JSON one.
- A forced choice may push a model into a malformed call where it would have answered. The screen's failure modes will show it.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
