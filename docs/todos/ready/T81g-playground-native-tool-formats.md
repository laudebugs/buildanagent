# T81g: Try each model's own tool-call format on Qwen3.5 2B and MiniCPM5 2B, matched to its template before any GPU run

| Field | Value |
| --- | --- |
| ID | `T81g` |
| Status | `ready` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T81f](../done/T81f-playground-more-models.md) |
| Size | M |

## Goal

T81f measured six more WebLLM models on the book's tool loops, and none passed. Its report reads the failures as a format mismatch, without having measured it ([report](../../research/book/more-small-models-for-the-playground.md)). The manual JSON bridge asks every model for one JSON envelope, while each model's own chat template writes tool calls in a different format. This todo tests that reading on the two models closest to the 80% bar: Qwen3.5 2B, which finished 48 of 95, and MiniCPM5 2B, which finished 49. It adds a bridge that prompts each of them in its own trained format, in two layers. First, an offline test proves that the prompt the bridge builds matches the model's official template. Second, a short GPU check shows whether the native format helps, before any full measurement. The owner agreed on 2026-11-29 that no full run starts until the offline test passes for that model.

## Context

- [T81f's report](../../research/book/more-small-models-for-the-playground.md), its section on each template's format, and [T81a's rule](../done/T81a-playground-tool-calling-spike.md#the-gono-go-rule-the-owner-confirmed-it-on-2026-11-29-before-any-measurement).
- [`apps/manual/src/playground/local-model/manual-bridge.ts`](../../../apps/manual/src/playground/local-model/manual-bridge.ts): today's bridge, its JSON envelope and its `thinkingSwitch` option.
- The two official templates, `chat_template.jinja` in [Qwen/Qwen3.5-2B](https://huggingface.co/Qwen/Qwen3.5-2B) and [openbmb/MiniCPM5-2B](https://huggingface.co/openbmb/MiniCPM5-2B). Qwen3.5 writes `<tool_call><function=name><parameter=name>value</parameter></function></tool_call>`. MiniCPM5 writes `<function name="name"><param name="name">value</param></function>`. Both put tool results in a user turn inside `<tool_response>` tags.
- Each mlc-ai build's `mlc-chat-config.json`: WebLLM wraps messages with this `conv_template`, not the Jinja template. Qwen3.5 2B's sets `"use_function_calling": false` and has only user and assistant roles.
- web-llm 0.2.89's `ResponseFormat` accepts `structural_tag` (`lib/openai_api_protocols/chat_completion.d.ts`). Its grammar engine, `@mlc-ai/web-xgrammar` 0.1.27, offers `triggered_tags`, `tag` and a `qwen_xml_parameter` format (`lib/structural_tag.d.ts`).
- [`@huggingface/jinja`](https://www.npmjs.com/package/@huggingface/jinja): renders a Jinja chat template in JavaScript. Version 0.5.13 was published on 2026-11-12, as of 2026-11-29.
- T81f's two `GrammarMatcherInitError` runs: WebLLM's grammar engine failed to start for `json_object` twice. `structural_tag` uses the same engine.

## Scope

**In scope**

- A native-format bridge for the two families, beside the manual bridge, behind an option the spike can choose. The playground keeps the manual bridge.
- Layer 1, offline: a Vitest test that renders each official template with `@huggingface/jinja` over fixed conversations and compares the result with what the bridge plus WebLLM's conversation template build. It compares them as text, and as token ids with each model's tokenizer. The fixtures cover a system prompt, tools, one call, one result and two results in a row.
- Layer 2, on the GPU: each model runs the 19 listings once through the native bridge, one model at a time, under T81f's memory guard.
- A full 95-run measurement under T81a's rule, unchanged, for a model whose short check meets the owner's go rule.
- A short report section or addendum to T81f's report, with its fact-check rows.

**Out of scope** (and which todo covers it)

- The other four T81f models: a later todo, if this one shows the format matters.
- Adding any model to the picker: the owner's decision after the result.
- Changing the manual bridge or the playground's default model.

## Tasks

- [ ] Find whether WebLLM's own prompt-building code can run in Node without a GPU, so layer 1 tests WebLLM's real wrapping. If it cannot, reproduce the wrapping from `mlc-chat-config.json`, say so in this file's Outcome, and test the copy against one prompt captured from a real run.
- [ ] Pin `@huggingface/jinja` and each model's tokenizer files, and write the layer-1 fixtures and test.
- [ ] Build the native bridge for both families: the tools block and the tool results as each template writes them, the `structural_tag` constraint, and the parser for each call format. Make layer 1 pass for both models.
- [ ] Ask the owner to confirm the go rule for the short check before it runs. Proposed: a model goes on to 95 runs if at least 15 of its 19 runs finish, the 80% bar.
- [ ] Run the short check for both models, then the full measurement for any model that meets the go rule.
- [ ] Write the result, with its fact-check rows, and recommend whether the remaining four models deserve the same test.

## Acceptance criteria

- [ ] Layer 1 passes for Qwen3.5 2B and MiniCPM5 2B, as text and as tokens, and fails on a fixture changed by one newline.
- [ ] `pnpm test` runs layer 1 offline, with no network and no GPU.
- [ ] The short check's 19 runs per model are recorded in their own results file. Any full run is recorded beside it with 95 measured runs.
- [ ] The result names each model's finished runs against its manual-bridge figure, 48 or 49 of 95.

## Tests

Layer 1 in `apps/manual/test/`, the bridge's parser over recorded replies, and the runner's tests for the new bridge option.

## Docs to update

T81f's report or a short addendum, its fact-check log, BK25 and the plan's todo table, and `AGENTS.md`'s `book/` entry if a new report file is added.

## Risks and open questions

- WebLLM's wrapping tokens may not match the template's exactly, even with the right text. Layer 1's token comparison catches that before any GPU time is spent.
- `structural_tag` may fail to start as `json_object` did twice in T81f. Record any such run with its raw message.
- A small model may still answer where a tool call belongs. If both models stay near 50%, the format reading is weakened, and the report should say so.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
