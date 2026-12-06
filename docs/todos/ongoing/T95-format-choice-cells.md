# T95: Add the format-by-choice cells to the tool-calling spike

| Field | Value |
| --- | --- |
| ID | `T95` |
| Status | `ongoing` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-12-06 |
| Depends on | [T81i](../done/T81i-playground-hermes-forced-choice.md), [T93](../done/T93-smollm3-full-measurement.md) |
| Size | M |

## Goal

When a small model fails to call a tool, is the prompt format to blame, or the forced choice between a call and an answer? The spike cannot say, because the native bridge changed both at once: Qwen3.5 2B and MiniCPM5 2B got their own format with a lazy trigger, and SmolLM3 3B its own format with a forced choice. This todo adds a choice axis to the spike, so each of three models runs in four cells: the JSON envelope or the native format, crossed with a forced or a lazy choice. Each of the 12 model-cell pairs then runs with one command. The experiment is run for webllm-bridge's todo M0, and its hypotheses and decision rules were fixed before any run ([hypotheses.md](https://github.com/laudebugs/webllm-bridge/blob/docs/m0-format-choice/docs/research/format-choice-experiment/hypotheses.md)). This todo builds and tests the cells offline; it runs no model.

## Context

- [T81g](../done/T81g-playground-native-tool-formats.md) and [T81i](../done/T81i-playground-hermes-forced-choice.md): the native bridge, its lazy trigger for the XML families, the Hermes forced choice and the offline template test this todo extends.
- [T93](../done/T93-smollm3-full-measurement.md): SmolLM3 3B's full run on the native-forced cell, the one SmolLM3 pair measured so far.
- [`manual-bridge.ts`](../../../apps/manual/src/playground/local-model/manual-bridge.ts): the JSON envelope, which forces the choice through JSON mode.

## Scope

**In scope**

- `--choice forced|lazy` on the runner for the manual and native bridges, with each bridge's own choice as the default, so every earlier command runs the cell it always ran, under the same name and run keys.
- native-forced for Qwen3.5 and MiniCPM5, and native-lazy for SmolLM3 (and Qwen3 0.6B).
- envelope-lazy, a new bridge, for every model the manual bridge runs.
- The envelope, both choices, on SmolLM3 3B.
- The format and the choice on every results line, and a summary row per choice.

**Out of scope** (and which todo covers it)

- Running any cell on the GPU: webllm-bridge's M0.
- Escaping `$` in the envelope bridges' messages, which no listing needs (see Risks), and the same gap in the playground's own manual bridge, a follow-up.

## Tasks

- [x] Generalise the Hermes forced choice to any family's call trigger, and give each family both choices.
- [x] Write the lazy envelope bridge: its protocol, constraint and parser.
- [x] Find why the manual bridge did not fit SmolLM3's build, and frame its envelope as SmolLM3's template does.
- [x] Add `--choice` to the runner, record the cell on every line, and split the summary by choice.
- [x] Test every new constraint, parser path and prompt offline, and dry-run all 12 pairs.

## Acceptance criteria

- [x] With no `--choice`, every cell keeps its name, spec and constraint; a test pins the Hermes forced constraint to the one T81i and T93 measured, byte for byte.
- [x] Each of the 12 pairs has its own cell name, and `--dry-run` prints its pinned model and 95 pending runs.
- [x] The manual app's typecheck and tests, and `pnpm check`, pass.

## Tests

`apps/manual/test/native-formats.test.ts` (choice defaults, the forced XML choices and SmolLM3's lazy one compiled by xgrammar 0.1.27, and SmolLM3's framed envelope against its official template), the new `apps/manual/test/lazy-envelope.test.ts`, and the runner's and summary's `node --test` suites.

## Docs to update

The book plan's todo table.

## The cells and their commands

Each command adds `--out <file>`; the runs and listings options work as before.

| Model | envelope-forced | envelope-lazy | native-forced | native-lazy |
| --- | --- | --- | --- | --- |
| `qwen3.5-2b` | `--bridges manual` | `--bridges manual --choice lazy` | `--bridges native --choice forced` | `--bridges native` |
| `minicpm5-2b` | `--bridges manual` | `--bridges manual --choice lazy` | `--bridges native --choice forced` | `--bridges native` |
| `smollm3-3b` | `--bridges manual` | `--bridges manual --choice lazy` | `--bridges native` | `--bridges native --choice lazy` |

Naming the default choice, as in `--bridges manual --choice forced`, runs the same cell. A cell whose choice is not its bridge's own adds the choice to its name, such as `webllm-native-forced/Qwen3.5-2B-q4f16_1-MLC`. Every line records `cell.format` (`envelope` or `native`) and `cell.choice`.

- **native-forced** reuses the Hermes shape: an answer that never holds the family's trigger, or calls with only whitespace around them. The answer regex, hand-written for `<tool_call>` before, is now generated for any trigger whose first character occurs once (`answerWithout()`); a test checks that it writes the old regex for `<tool_call>`. Qwen3.5's trigger is `<tool_call>` and MiniCPM5's `<function name="`. Each forced call is the family's own lazy tag less its opening, so a call is held to a known tool and its parameters' types as before.
- **native-lazy for SmolLM3** is a `triggered_tags` on `<tool_call>` whose tags hold the Hermes call body.
- **envelope-lazy** (`spikes/tool-calling/lazy-envelope-bridge.ts`) is the manual bridge's prompt with one protocol paragraph changed. Its constraint is a `triggered_tags` on `{"type": "tool_call"`, with one tag per tool that fixes the name and holds the arguments to the tool's schema, and `stop_after_first`, so the reply ends after one call, as the protocol asks. Past calls are written as the constraint spells them, and past answers as their text. A reply holding a JSON object whose `type` is `tool_call`, in any spacing or key order, is a call when it has a string `name` and an object of `arguments`, with the text around it as the content, and is unparseable otherwise, never the answer; any reply without `"type": "tool_call"` is the answer. A call cut off by the output limit is unparseable, as both other bridges read one.

The manual bridge's protocol (envelope-forced):

```text
You can call tools. Reply with exactly one JSON object and nothing else.
To call a tool: {"type": "tool_call", "name": "<tool name>", "arguments": {<arguments that match the tool's parameters>}}
To give your final answer to the user: {"type": "answer", "text": "<your answer>"}
Use a tool whenever the request needs information or an action that a tool provides, and never guess what a tool would
return. Call one tool at a time. The result of a call comes back in <tool_response> tags. Answer once you have what
you need.
```

The lazy protocol (envelope-lazy), which changes the first and third lines only:

```text
You can call tools. To call one, reply with exactly one JSON object and nothing else.
To call a tool: {"type": "tool_call", "name": "<tool name>", "arguments": {<arguments that match the tool's parameters>}}
To give your final answer to the user: reply with the answer as plain text, not JSON.
Use a tool whenever the request needs information or an action that a tool provides, and never guess what a tool would
return. Call one tool at a time. The result of a call comes back in <tool_response> tags. Answer once you have what
you need.
```

## Why the envelope did not fit SmolLM3 3B, and the framing that fixes it

WebLLM wraps each message with the build's `conv_template` and never runs the Jinja template. SmolLM3's build gets three things wrong for the manual bridge, which the native bridge already corrects for its own prompt:

1. The build's `system_template` hard-codes `Reasoning Mode: /think` and no `Today Date` line. The official template with thinking off writes `Reasoning Mode: /no_think` and the date.
2. WebLLM's `enable_thinking: false`, which the manual bridge sends, writes `<think>\n\n</think>\n\n` into the reply header, where SmolLM3's template writes one newline after the block.
3. With thinking off, the template writes that empty think block before every past assistant turn, and the manual bridge writes none.

So a SmolLM3 envelope cell is framed (`framing: "smollm3"` in the cell's spec): the engine loads with the native bridge's SmolLM3 `conv_config`, and `smolLm3Framed()` writes the manual bridge's system prompt as the custom instructions under the template's metadata header and adds the empty think block to each past assistant turn. The envelope's text is unchanged, the same as on every other model. A test checks that the framed prompt equals the official template's render, character for character, with one exception: without tools, the template never ends its system turn, because its `<|im_end|>` sits inside its tools branch. The envelope lists its tools in the system prompt rather than through the template's `tools`, so the framed prompt ends the turn, as the template does whenever tools are given.

## Known differences between the cells

- envelope-lazy writes past calls in the spaced form, `{"type": "tool_call", "name": …}`, because its trigger needs that spelling; envelope-forced keeps the manual bridge's compact `JSON.stringify` form.
- MiniCPM5's forced answer may not hold `<function name="`, while its parser treats `<function name=` as the start of a call. Its lazy cell has the same pair, so the two MiniCPM5 native cells read replies alike.

## Risks and open questions

- The envelope bridges do not escape `$` in a message, which WebLLM reads as a replacement pattern; the native bridge does. On 2026-12-06 none of the 19 listings sent a `$` to the model: the only ones in their sources are comments and check messages in `12-budget`, and the SDK's budget reason, which holds `$`, ends the run rather than reaching the model. So the format comparison is not confounded, and the code is unchanged. The playground's own manual bridge has the same gap; fixing it there is a follow-up. The framed SmolLM3 test uses requests without `$`.
- The token check (`pnpm --filter @buildanagent/manual native-tokens`) was not run for the framed SmolLM3 envelope, because it needs the tokenizers, which are not committed. Run it before the first GPU run.
- The forced choice for Qwen3.5 contradicts its own template, which invites text before a call. That is the cell's purpose.

## Definition of done

- [x] Claimed: the todo was filed in `ongoing/` in the first commit (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, the manual's `typecheck` and `pnpm --filter @buildanagent/manual test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
