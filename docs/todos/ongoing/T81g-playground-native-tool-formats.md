# T81g: Build a bridge that prompts Qwen3.5 2B and MiniCPM5 2B in their own tool-call formats, proved against each template offline

| Field | Value |
| --- | --- |
| ID | `T81g` |
| Status | `ongoing` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T81f](../done/T81f-playground-more-models.md) |
| Size | M |

## Goal

T81f measured six more WebLLM models on the book's tool loops, and none passed. Its report reads the failures as a format mismatch but did not measure it ([report](../../research/book/more-small-models-for-the-playground.md#each-models-own-template-writes-a-different-tool-call-format-so-the-bridges-json-envelope-is-foreign-to-all-six-our-reading)). The manual JSON bridge asks every model for one JSON envelope, while each model's own chat template writes tool calls in a different format. This todo builds a bridge that prompts two models in their own formats, and proves offline that its prompt matches each official template, as text and as tokens. [T81h](../ready/T81h-playground-native-tool-formats-gpu-check.md) then runs the models on the GPU. The owner agreed on 2026-11-29 that no GPU run starts for a model until this offline test passes for it.

The two models are Qwen3.5 2B, which finished 48 of 95 runs on the manual bridge, and MiniCPM5 2B, which finished 49. The report names them because most of their failures were answers where a tool call belonged, which is the failure the format reading explains. Ministral 3 3B finished more runs, 54, but it failed mostly by stopping at an approval pause, so it does not test the reading.

## Context

- [T81f's report](../../research/book/more-small-models-for-the-playground.md) and [T81a's rule](../done/T81a-playground-tool-calling-spike.md#the-gono-go-rule-the-owner-confirmed-it-on-2026-11-29-before-any-measurement).
- [`apps/manual/src/playground/local-model/manual-bridge.ts`](../../../apps/manual/src/playground/local-model/manual-bridge.ts): today's bridge, its JSON envelope and its `thinkingSwitch` option.
- The two official templates, `chat_template.jinja` in [Qwen/Qwen3.5-2B](https://huggingface.co/Qwen/Qwen3.5-2B) and [openbmb/MiniCPM5-2B](https://huggingface.co/openbmb/MiniCPM5-2B):
  - Qwen3.5 writes `<tool_call><function=name><parameter=name>` with each value on its own lines, then `</parameter></function></tool_call>`.
  - MiniCPM5 writes `<function name="name"><param name="name">value</param></function>`. It wraps a value that holds `<`, `&` or a newline in `<![CDATA[...]]>`, and writes an empty `<think>` block into earlier assistant turns.
  - Both put tool results in a user turn inside `<tool_response>` tags.
- Each mlc-ai build's `mlc-chat-config.json`: WebLLM wraps messages with this `conv_template`, not with the Jinja template. Qwen3.5 2B's file sets `"use_function_calling": false`, and its `roles` holds only user and assistant, though `role_templates` has a `tool` entry.
- web-llm 0.2.89's `ResponseFormat` accepts `structural_tag` (`lib/openai_api_protocols/chat_completion.d.ts`). Its grammar engine, `@mlc-ai/web-xgrammar` 0.1.27, offers `triggered_tags`, `tag` and `qwen_xml_parameter` formats (`lib/structural_tag.d.ts`).
- [`@huggingface/jinja`](https://www.npmjs.com/package/@huggingface/jinja) renders a Jinja chat template in JavaScript. In November 2026, its latest version was 0.5.13, published 2026-11-12.

## Scope

**In scope**

- A native-format bridge for the two families, beside the manual bridge. The runner's `--bridges` option gains a value for it, `native`, and its existing `--out` option names the results file. The playground keeps the manual bridge.
- Each family's tools block and tool results as its template writes them, a `structural_tag` constraint, and a parser for each call format, CDATA included.
- An offline Vitest test that renders each official template with `@huggingface/jinja` and compares the result with what the bridge plus WebLLM's conversation template build. It compares them as text, and as token ids made as WebLLM makes them from the prompt. The fixtures cover a system prompt, tools, one call, one result and two results in a row, and fix the template variables that change the render: `add_generation_prompt` and, for Qwen3.5, `enable_thinking`.

**Out of scope** (and which todo covers it)

- Any GPU run, and the result: [T81h](../ready/T81h-playground-native-tool-formats-gpu-check.md).
- The other four T81f models: a later todo, if T81h shows the format matters.
- Adding any model to the picker, or changing the manual bridge or the playground's default model.

## Tasks

- [ ] Find whether WebLLM's own prompt-building code can run in Node without a GPU, so the test checks WebLLM's real wrapping. If it cannot, reproduce the wrapping from `mlc-chat-config.json`, and record in this file's Outcome that the test checks the copy.
- [ ] Pin `@huggingface/jinja`, each official template and each model's tokenizer files at recorded revisions, and write the fixtures and the test.
- [ ] Build the native bridge for both families, with its parsers, and make the test pass for both models.
- [ ] If a model's test cannot pass, for example because its `conv_template` cannot express what the template writes, stop work on that model and record why in the Outcome. T81h then skips it.

## Acceptance criteria

- [ ] The offline test passes for each model it covers, as text and as tokens, and fails on a fixture changed by one newline.
- [ ] `pnpm test` runs it with no network and no GPU.
- [ ] The Outcome says, for each model, whether the test passed and whether it checks WebLLM's own wrapping or a copy of it.
- [ ] The parser turns recorded replies in each format, CDATA included, into the same tool calls the manual bridge would produce.

## Tests

The offline template test and the parser tests in `apps/manual/test/`, and the runner's test for the new bridge option.

## Docs to update

BK25's todo table, the usage list in `tool-calling-spike.mjs`'s header for the new `--bridges` value, and `apps/manual/README.md` if it lists the runner's options.

## Risks and open questions

- WebLLM's wrapping tokens may differ from the template's even when the text matches. The token comparison catches that.
- Qwen3.5 2B's `mlc-chat-config.json` lists stop token ids 151643 and 151645, but Qwen3.5's own tokenizer gives `<|im_end|>` the id 248046, so only its `stop_str` stops a reply. The bridge and the test should check how a reply ends.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
