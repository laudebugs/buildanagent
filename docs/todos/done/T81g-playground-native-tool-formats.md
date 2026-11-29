# T81g: Build a bridge that prompts Qwen3.5 2B and MiniCPM5 2B in their own tool-call formats, proved against each template offline

| Field | Value |
| --- | --- |
| ID | `T81g` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T81f](../done/T81f-playground-more-models.md) |
| Size | M |

## Goal

T81f measured six more WebLLM models on the book's tool loops, and none passed. Its report reads the failures as a format mismatch but did not measure it ([report](../../research/book/more-small-models-for-the-playground.md#each-models-own-template-writes-a-different-tool-call-format-so-the-bridges-json-envelope-is-foreign-to-all-six-our-reading)). The manual JSON bridge asks every model for one JSON envelope, while each model's own chat template writes tool calls in a different format. This todo builds a bridge that prompts two models in their own formats, and proves offline that its prompt matches each official template, as text and as tokens. [T81h](../ongoing/T81h-playground-native-tool-formats-gpu-check.md) then runs the models on the GPU. The owner agreed on 2026-11-29 that no GPU run starts for a model until this offline test passes for it.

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
- An offline Vitest test that renders each official template with `@huggingface/jinja` and compares the result with what the bridge plus WebLLM's conversation template build. It compares them as text. A separate token check compares the token ids, made as WebLLM makes them from the prompt, with the template render's. The owner decided on 2026-11-29 not to commit the tokenizers, about 23 MB in all: the token check downloads each build's `tokenizer.json` at its pinned revision, verifies a pinned SHA-256 and caches it outside the repository, and it runs by hand. The fixtures cover a system prompt, tools, one call, one result and two results in a row, and fix the template variables that change the render: `add_generation_prompt` and, for Qwen3.5, `enable_thinking`.

**Out of scope** (and which todo covers it)

- Any GPU run, and the result: [T81h](../ongoing/T81h-playground-native-tool-formats-gpu-check.md).
- The other four T81f models: a later todo, if T81h shows the format matters.
- Adding any model to the picker, or changing the manual bridge or the playground's default model.

## Tasks

- [x] Find whether WebLLM's own prompt-building code can run in Node without a GPU, so the test checks WebLLM's real wrapping. If it cannot, reproduce the wrapping from `mlc-chat-config.json`, and record in this file's Outcome that the test checks the copy.
- [x] Pin `@huggingface/jinja`, each official template and each model's tokenizer files at recorded revisions, and write the fixtures and the test.
- [x] Build the native bridge for both families, with its parsers, and make the test pass for both models.
- [x] If a model's test cannot pass, for example because its `conv_template` cannot express what the template writes, stop work on that model and record why in the Outcome. T81h then skips it.

## Acceptance criteria

- [x] The offline text test passes for each model it covers, and fails on a fixture changed by one newline.
- [x] `pnpm test` runs the text test with no network and no GPU.
- [x] The token check passes for each model the text test covers, and the Outcome records its output.
- [x] The Outcome says, for each model, whether the test passed and whether it checks WebLLM's own wrapping or a copy of it.
- [x] The parser turns recorded replies in each format, CDATA included, into the same tool calls the manual bridge would produce.

## Tests

The offline template test and the parser tests in `apps/manual/test/`, and the runner's test for the new bridge option.

## Docs to update

BK25's todo table, the usage list in `tool-calling-spike.mjs`'s header for the new `--bridges` value, and `apps/manual/README.md` if it lists the runner's options.

## Risks and open questions

- WebLLM's wrapping tokens may differ from the template's even when the text matches. The token comparison catches that.
- Qwen3.5 2B's `mlc-chat-config.json` lists stop token ids 151643 and 151645, but Qwen3.5's own tokenizer gives `<|im_end|>` the id 248046, so only its `stop_str` stops a reply. The bridge and the test should check how a reply ends.

## Outcome

Both models pass the offline text test and the token check, so T81h may run both. The test checks a copy of WebLLM's wrapping, not WebLLM's own code: web-llm 0.2.89 builds the prompt in `getConversationFromChatCompletionRequest` and `Conversation`, which its bundle does not export. [`webllm-conversation.ts`](../../../apps/manual/spikes/tool-calling/webllm-conversation.ts) copies their text-only path and cites the lines it follows. No model's test failed, so the task for a model that cannot pass was not needed.

The bridge is [`native-bridge.ts`](../../../apps/manual/spikes/tool-calling/native-bridge.ts), and the runner offers it as `--bridges native` for these two models only. To make WebLLM's prompt equal each template's render, the bridge sends tool results as user messages, trims content for Qwen3.5 as its template does, and writes the empty think block where each template writes one. It writes the tool list's JSON with Python's separators. It doubles each `$`, because WebLLM inserts content with `String.replace`. The text test renders with an empty `bos_token`, since WebLLM adds that token itself. Every file is pinned by SHA-256 in [`pins.json`](../../../apps/manual/spikes/tool-calling/native-formats/pins.json). The official templates come from Qwen/Qwen3.5-2B at `15852e8c` and openbmb/MiniCPM5-2B at `42433e90`. The `mlc-chat-config.json` files and the tokenizers come from the mlc-ai builds at the revisions T81f pinned, `dd74e9c8` and `dde85332`.

The constraint is a `structural_tag` that allows free text until the call opens, `<tool_call>` for Qwen3.5 and `<function name="` for MiniCPM5. After that, the call must name a known tool and give its parameters in that tool's schema. It compiles in Node with `@mlc-ai/web-xgrammar` 0.1.27, and its tests accept each template's own calls and reject an unknown tool, a wrongly typed value, or a value outside an enum. A parameter whose schema is an untyped enum or const of strings is written as raw text, as the templates write it, and the grammar still holds it to its choices. It does not use xgrammar's `qwen_xml_parameter` format. Compiled, that format's string rule refuses newlines, `<`, `>` and `&`, all of which Qwen3.5's template allows in a value, and it fixes the order of the parameters.

The offline text test has 46 tests. The token check (`pnpm --filter @buildanagent/manual native-tokens`) found no difference at any piece boundary in six cases per model. Qwen3.5 2B's cases have 707, 772, 823, 835, 845 and 835 tokens, and MiniCPM5 2B's have 643, 694, 732, 741, 744 and 761.

Each template renders a past call's values with Python's Jinja, so a boolean reads `True` and a missing value `None`, while `@huggingface/jinja` writes JSON. The models were trained on Python's spellings, and the book's tools take booleans and arrays, so the bridge writes each past call's values as Python would ([`python-values.ts`](../../../apps/manual/spikes/tool-calling/python-values.ts)). The test's cases give those spellings by hand, and one case holds a boolean, a null, an array, an object and a float for both models. The grammar also accepts `True`, `False` and `None` where a schema allows a boolean or a null.

Two gaps remain. With no tools and no system message, WebLLM inserts its own default system prompt for Qwen3.5, which the book's tool loops never trigger, since they always send tools. MiniCPM5's template writes a past object or array as a Python repr, such as `['late', "vip's"]`, but the grammar holds a new call's values to JSON. So MiniCPM5 may want to write a spelling the grammar refuses, and a test records that refusal.

Four risks carry over to T81h.
- A literal `<tool_call>` or `<function name="` in free text opens a call.
- A call to a tool with parameters must give at least one, and missing required parameters are left to the SDK.
- The triggers are tokens of their own: MiniCPM5's `<function` is special token 18, followed by ordinary text, and Qwen3.5's `<tool_call>` is added token 248058, not marked special. A token trigger may not start the grammar as the plain text does.
- How a reply ends. T81g's risk list asked the bridge and the test to check it, which no offline test can, since it depends on WebLLM's stop handling at run time, so T81h checks it. Qwen3.5 2B's `stop_token_ids` (151643, 151645) are not its `<|im_end|>` (248046), and xgrammar takes its stop tokens from that list, so a reply may end only through `stop_str` while the grammar is active.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
