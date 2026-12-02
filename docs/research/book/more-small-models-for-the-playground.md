# None of six more small WebLLM models passes the book's tool loops on the JSON bridge, and the best, Ministral 3 3B, finishes 54 of 95

**Status:** the measurement finished on 2026-11-29 under T81a's rule, unchanged. Every fact below is dated to that day. The fact-check log is [fact-check-more-small-models-for-the-playground.md](fact-check-more-small-models-for-the-playground.md), and every run is in [`tool-calling-spike-run/results-more-models.jsonl`](tool-calling-spike-run/results-more-models.jsonl).

The playground's picker offers two local models, Qwen3 1.7B and 4B, because [T81a](tool-calling-on-small-browser-models.md) found only those two that pass. Qwen3 0.6B failed, so the phone sheet has no local model at all. We therefore ran six more WebLLM models in desktop Chrome with WebGPU: LFM2.5 1.2B, MiniCPM5 2B, Qwen3.5 0.8B, SmolLM2 1.7B, Qwen3.5 2B and Ministral 3 3B. Each ran 95 times through the 19 tool-using listings of our SDK. All six fail the owner's 80% rule, finishing between 0 and 54 of 95 runs, so the picker keeps Qwen3 1.7B and 4B. Most failures are one mistake: an answer where a tool call belonged. We read that as a sign that the bridge's JSON format is foreign to these models, and a follow-up todo can test the reading.

## The rule is T81a's, unchanged

The six models ran under the rule the owner confirmed for T81a on 2026-11-29, before that measurement's first run ([T81a's rule](../../todos/done/T81a-playground-tool-calling-spike.md#the-gono-go-rule-the-owner-confirmed-it-on-2026-11-29-before-any-measurement)). Each model ran the 19 runnable listings of our SDK that offer the model tools, five times each, which makes 95 runs per model at the model's default sampling settings. A run finishes when the model calls at least one tool, every call parses and matches its tool's schema, every tool runs, and the model answers within the example's step cap. A model passes when at least 80% of its runs finish, so at most 19 of 95 may fail.

Two of the owner's rulings from 2026-11-29 carry over. First, a run that answers without calling any tool fails as `no-tool-call`, because every listing's scripted loop calls one, so such an answer is a guess at what a tool would return. Second, a call that the example's own gate denies is not a failure: the denied call did what the example's policy said, so the run is judged on what the model did next. The verdict gives the strict count beside the share, in which a finished run with a denied call fails.

Every run went through the manual JSON bridge, the one T81b's engine uses. WebLLM's `tools` parameter refuses every model outside `functionCallingModelIds`. In web-llm 0.2.89 that list holds only Hermes 2 Pro and Hermes 3 builds of 7B and 8B, so none of the six could use the parameter. T81a's summary script applies the threshold in code, and its per-model verdict for this file is the script's output, not a reading of the table ([`tool-calling-summary.mjs`](../../../apps/manual/scripts/tool-calling-summary.mjs)).

## Six models ran, each from a pinned revision, smallest VRAM first

The six models are WebLLM 0.2.89 prebuilt builds from mlc-ai's Hugging Face repositories. Each loaded its weights from the repository's head commit on 2026-11-29, read from the Hugging Face API. Each loaded its compiled library from `mlc-ai/binary-mlc-llm-libs` at commit `5b7251f3bdce957be2a7bf73a6f6c560d9874df4`, main on that day, in place of the prebuilt entry's main branch. The playground's own library pin, `146ed9cd`, predates the MiniCPM5 and LFM2.5 libraries, so it could not serve every model here. The VRAM column is the prebuilt entry's `vram_required_MB`, and the models ran in that order, smallest first. The download is what WebLLM fetches on a first load: the repository's chat config, tensor cache, tokenizer and weight shards, plus the library. `model-sizes.ts --more` measured it into [`more-models-sizes.json`](tool-calling-spike-run/more-models-sizes.json).

| Model | WebLLM id (`mlc-ai/`) | Revision | VRAM | Download | Licence |
| --- | --- | --- | --- | --- | --- |
| LFM2.5 1.2B Instruct | `LFM2.5-1.2B-Instruct-q4f16_1-MLC` | `5ee9872852480fda71940dbc384ef11bd48347d1` | 1,001 MB | 669 MB | LFM Open License v1.0 |
| MiniCPM5 2B | `MiniCPM5-2B-q4f16_1-MLC` | `dde85332796a9d8c050290f0b3aae524159a3bb4` | 1,586 MB | 1.43 GB | Apache-2.0 |
| Qwen3.5 0.8B | `Qwen3.5-0.8B-q4f16_1-MLC` | `0ec138972555613c1d7812a821778ad0398c8790` | 1,629 MB | 444 MB | Apache-2.0 |
| SmolLM2 1.7B Instruct | `SmolLM2-1.7B-Instruct-q4f16_1-MLC` | `84f57f8580a9d8d623266b600ad4273bb9fd84c1` | 1,774 MB | 972 MB | Apache-2.0 |
| Qwen3.5 2B | `Qwen3.5-2B-q4f16_1-MLC` | `dd74e9c8a20c4546df85c844103bff87b6dcacad` | 2,245 MB | 1.08 GB | Apache-2.0 |
| Ministral 3 3B Instruct | `Ministral-3-3B-Instruct-2512-BF16-q4f16_1-MLC` | `eebad8da4ac64947d8dc9507007fc0279bf52454` | 2,864 MB | 1.95 GB | Apache-2.0 |

The playground's Qwen3 1.7B downloads 986 MB and asks for 2,037 MB of VRAM. Qwen3.5 0.8B downloads the least of the six but asks for more VRAM than LFM2.5 or MiniCPM5, so its memory, not its download, decides whether a phone can hold it.

The manual bridge turns thinking off only for a model whose chat template has a thinking switch. WebLLM 0.2.89 answers `enable_thinking: false` by writing an empty `<think>` block into the start of the reply, whatever the model's template. The bridge therefore takes a `thinkingSwitch` option, true by default, so the playground's Qwen3 models are unchanged. Qwen3.5 and MiniCPM5 have the switch, and their templates write the same empty block when thinking is off, so they keep the flag. LFM2.5, SmolLM2 and Ministral 3 have none, so the bridge sends none to them.

## All six models fail: LFM2.5 finishes none, and Ministral 3 finishes the most with 54 of 95

Ministral 3 3B finished 54 of 95 runs (57%), MiniCPM5 2B 49 (52%), Qwen3.5 2B 48 (51%), Qwen3.5 0.8B 7 (7%), SmolLM2 1.7B 2 (2%) and LFM2.5 1.2B none. The threshold is 76 of 95, and Qwen3 1.7B, T81a's best, finished 94. The strict count, which also fails a finished run that had a call the example's gate denied, lowers four of the six by one to five runs. [`tool-calling-summary.mjs`](../../../apps/manual/scripts/tool-calling-summary.mjs) printed the verdict for every model: fails with the manual bridge.

| Model | Finished | Share | Strict | Median s | Main failures |
| --- | --- | --- | --- | --- | --- |
| LFM2.5 1.2B Instruct | 0 | 0% | 0 | 1.0 | `no-tool-call` 95 |
| MiniCPM5 2B | 49 | 52% | 44 | 3.1 | `no-tool-call` 44, `tool-error` 2 |
| Qwen3.5 0.8B | 7 | 7% | 7 | 2.1 | `no-tool-call` 84, four modes once each |
| SmolLM2 1.7B Instruct | 2 | 2% | 1 | 1.1 | `no-tool-call` 93 |
| Qwen3.5 2B | 48 | 51% | 43 | 4.1 | `no-tool-call` 35, `tool-error` 4, `unparseable-call` 3 |
| Ministral 3 3B Instruct | 54 | 57% | 51 | 12.4 | `no-final-answer` 25, `step-cap` 8, `no-tool-call` 4, `timeout` 4 |

The median is seconds per run over every measured run that recorded a duration, finished or not: all 95 for four models, and 94 for each Qwen3.5 model, whose timeout recorded none. For comparison, Qwen3 1.7B's median was 2.4 seconds and Qwen3 4B's 5.3. Ministral 3 is the slowest, at more than twice Qwen3 4B's median. The three models that finish under 10% of their runs are fast, and we read that as the effect of most of their runs ending after a single reply.

## Five of the six fail by answering where a tool call belonged, and Ministral 3 fails by stopping at an approval

Across the six models, 355 of the 410 failed runs are `no-tool-call`. In every one of the 355, the raw reply was the bridge's `answer` envelope, a finished answer in the JSON shape the bridge asked for. The model was therefore not failing at JSON. Each model chose to answer where the listing's scripted loop calls a tool. LFM2.5 did so in all 95 runs, SmolLM2 in 93, Qwen3.5 0.8B in 84, MiniCPM5 in 44 and Qwen3.5 2B in 35.

Ministral 3's failures differ, because it called tools. Its 41 failed runs are 25 `no-final-answer`, 8 `step-cap`, 4 `no-tool-call` and 4 `timeout`. Of the 25 runs with no final answer, 19 ended `awaiting_approval`: the model called a tool the example's gate holds for a person. In 6 of the 19 the example never approves, so the run ends there by design. In the other 13 the example approved and resumed the run, one to three times. Each resumed loop ended `awaiting_approval` again, because Ministral called a gated tool again. The other six runs with no final answer ended `no_progress` (2) or `budget` (4). The 8 step-cap runs used up their listing's step cap without answering.

Two runs, one on each Qwen3.5 model, failed before the model wrote a token. WebLLM threw `GrammarMatcherInitError: Failed to initialize the grammar matcher for response format `json_object`: Aborted(). Build with -sASSERTIONS for more info.` on Qwen3.5 0.8B's first run of `13-triage-agent` and on Qwen3.5 2B's first run of `12-approval-gate`. Neither run produced a completion token. The classifier records both as `runtime-error`, and under T81a's rule they count as failures. We do not know the cause, and we did not retry them.

## Each model's own template writes a different tool-call format, so the bridge's JSON envelope is foreign to all six (our reading)

The manual bridge asks every model for one JSON envelope, `{"type": "tool_call", "name": ..., "arguments": ...}` or `{"type": "answer", ...}`, and constrains the reply with WebLLM's `json_object` mode. The envelope is no model's trained tool format. The chat template on each original model card shows the format its makers trained for, and the six differ.

| Model | Tool-call format in its chat template |
| --- | --- |
| SmolLM2 1.7B Instruct | none: the template has no tools section |
| Qwen3 1.7B (T81a, for comparison) | `<tool_call>{"name": ..., "arguments": ...}</tool_call>` |
| MiniCPM5 2B | `<function name="f"><param name="p">value</param></function>` |
| Ministral 3 3B | `[TOOL_CALLS]f[ARGS]{json}` |
| LFM2.5 1.2B | `<|tool_call_start|>[f(p=value)]<|tool_call_end|>` |
| Qwen3.5 (0.8B and 2B) | `<tool_call><function=f><parameter=p>value</parameter></function></tool_call>`, with no JSON object |

WebLLM does not render those templates either. It builds the prompt from the conversation template in each build's `mlc-chat-config.json`, and all six builds set `use_function_calling` to false. Qwen3.5 2B's config lists only a user and an assistant role. WebLLM 0.2.89's `ResponseFormat` also offers `structural_tag`, which constrains tag-delimited spans and leaves the text outside them free, but our bridge does not use it.

The one comparison we have supports that reading. T81a's Transformers.js route renders Qwen3's own template with the tools, and it finished 12 of 70 measured runs on Qwen3 0.6B, against 2 of 95 on the manual bridge. The two routes differ in more than the format, and 25 Transformers.js runs went unmeasured, so the comparison suggests the format matters without showing it does.

## One M1 Pro ran every run, with the versions T81a used

The machine is the one T81a used: an Apple M1 Pro with 16 GB of unified memory. It ran desktop Chrome 158.0.8127.38 in a headed window, and the WebGPU adapter reported vendor "apple" and architecture "metal-3". Every run recorded `@mlc-ai/web-llm` 0.2.89, `@buildanagent/sdk` 0.1.0-alpha.49 and `esbuild` 0.28.2, and the same settings: 1024 output tokens, thinking off where the model's template has a switch, and 300 seconds per run before a timeout. The runs started between 14:25 and 16:10 Eastern time on 2026-11-29.

The machine ran short of memory during the measurement. A memory sampler, a separate script kept outside the repository, stopped the measurement twice, at 15:16 during Qwen3.5 2B's cell and at 15:33 during Ministral 3's, and the runner and its Chrome ignored the first stop signal until we killed them by hand. The sampler sent SIGKILL from then on. The runner resumed after each stop and skipped the runs already recorded. Before the second resumption the owner closed other apps. Three runs, two on Qwen3.5 0.8B and one on Qwen3.5 2B, were recorded as not measured because the page closed under them, and each was rerun; the summary counts the rerun. The file holds 573 rows for 570 runs. Because memory pressure can slow a run, treat the median seconds as indicative.

## Five of the six are Apache-2.0, and LFM2.5's licence adds one term the dialog must show

Each licence comes from the original model's card on Hugging Face, read through the Hugging Face API on 2026-11-29. Five cards state Apache-2.0: [openbmb/MiniCPM5-2B](https://huggingface.co/openbmb/MiniCPM5-2B), [Qwen/Qwen3.5-0.8B](https://huggingface.co/Qwen/Qwen3.5-0.8B), [HuggingFaceTB/SmolLM2-1.7B-Instruct](https://huggingface.co/HuggingFaceTB/SmolLM2-1.7B-Instruct), [Qwen/Qwen3.5-2B](https://huggingface.co/Qwen/Qwen3.5-2B) and [mistralai/Ministral-3-3B-Instruct-2512-BF16](https://huggingface.co/mistralai/Ministral-3-3B-Instruct-2512-BF16). For these five, the setup dialog needs what it shows for Qwen3 today: the licence's name and a link to the original card. Of their mlc-ai builds, only MiniCPM5's ships a licence file, as T81a found for the Qwen3 builds.

[LiquidAI/LFM2.5-1.2B-Instruct](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct) is under the LFM Open License v1.0. Its text follows Apache-2.0's, with one addition in section 5: commercial use is licensed only for an entity whose annual revenue stays under the "Threshold" of $10 million, and the threshold does not bind a qualifying non-profit's non-commercial use. On our reading, which is not legal advice, the book is within the licence because it is free, but a reader at a larger company who uses the model commercially is not. The dialog would therefore need one extra line that names that limit and links the licence. The mlc-ai build ships the licence file and its card points to section 5.

## Seven more models were considered and not measured

- **Gemma 3 1B, Llama 3.2 1B and Hermes 3 3B.** All three are in WebLLM 0.2.89's prebuilt list, but the owner decided on 2026-11-29, "let's not consider those with legal questions". Gemma 3 comes under Google's Gemma Terms of Use and its Prohibited Use Policy. Llama 3.2, and Hermes 3 3B as a fine-tune of Llama 3.2 3B, come under the Llama 3.2 Community License, with its Acceptable Use Policy and its "Built with Llama" display.
- **Granite 4.1 3B** ([ibm-granite/granite-4.1-3b](https://huggingface.co/ibm-granite/granite-4.1-3b), Apache-2.0). WebLLM 0.2.89 has no prebuilt entry for it, and `binary-mlc-llm-libs` has no library, so the playground could not load it without a build of our own.
- **Salesforce xLAM** (`xLAM-2-1b-fc-r`, `xLAM-2-3b-fc-r` and `Llama-xLAM-2-8b-fc-r`). Their cards state CC-BY-NC-4.0, which forbids commercial use, so the book could not offer them to every reader.

The owner's first table also named LFM2.5 1.2B Thinking, but we found no MLC build of it as of 2026-11-29: Hugging Face lists GGUF, MLX and ONNX builds, and mlc-ai publishes only the Instruct and 350M variants of LFM2.5. The measurement therefore used LFM2.5 1.2B Instruct.

## The picker adds none of the six, and a follow-up should test each model's own tool format

The picker keeps Qwen3 1.7B as its default and Qwen3 4B, and adds none of these six. No model here beats Qwen3 1.7B's 94 of 95, and the two closest to 50%, MiniCPM5 2B and Qwen3.5 2B, would still fail about one run in two. With no candidate, the setup dialog needs no new terms. If a later todo adds LFM2.5, the dialog needs the one extra line on its licence's revenue limit; the other five need only what it shows for Qwen3 today.

T84's phone sheet also gets no local model from this set. WebLLM marks four of the six `low_resource_required`: LFM2.5, Qwen3.5 0.8B, SmolLM2 and Ministral 3. The three that ask for under 2 GB of VRAM finished 0, 7 and 2 of 95, and Ministral 3 asks for 2,864 MB. The phone sheet stays on the scripted model.

On our reading of the formats above, the failures point at the bridge more than at the models, so we recommend one follow-up todo, filed after this report merges. It would try a bridge that prompts each family in its own trained format and constrains the reply with `structural_tag`, in two layers. The first is an offline test that renders each official chat template with `@huggingface/jinja` and compares it, as text and as tokens, with what the bridge plus WebLLM build. The second is a small GPU check on MiniCPM5 2B and Qwen3.5 2B, the two closest to 50%, before any full run. The owner decides whether to file it. T81h has since run that check, and [its result](#the-native-bridge-finished-13-of-19-for-minicpm5-2b-and-6-of-19-for-qwen35-2b-so-neither-gets-the-full-measurement) is that neither model reaches the bar, so the picker and the phone sheet stay as they are.

## The native bridge finished 13 of 19 for MiniCPM5 2B and 6 of 19 for Qwen3.5 2B, so neither gets the full measurement

T81h ran the 19 tool-using listings once per model on T81g's native bridge, and neither model reached the owner's go rule of 16 finished runs. MiniCPM5 2B finished 13 and Qwen3.5 2B finished 6, so neither goes on to the 95-run measurement. On this screen, neither reaches the 80% that T81a's rule asks. [T81g's bridge](../../todos/done/T81g-playground-native-tool-formats.md) prompts each model in its own template's tool-call format, and it uses WebLLM's `structural_tag` to hold a call to its tool's schema while leaving free text allowed. T81g's offline checks showed that its prompt equals each official template's render, as text and as tokens, and the token check passed again on this branch. The owner confirmed the rule on 2026-11-29: a model goes on if at least 16 of 19 runs finish, since 80% of 19 is 15.2. This run is a screen only, and 19 runs are noisy.

| Model | Native bridge, 19 runs | Failures on the native bridge | Median seconds | Manual bridge, 95 runs (T81f) | Manual bridge, first run of each listing |
| --- | --- | --- | --- | --- | --- |
| MiniCPM5 2B | 13 finished (68%) | no-tool-call 5, tool-error 1 | 5.2 | 49 (52%) | 9 of 19 |
| Qwen3.5 2B | 6 finished (32%) | no-tool-call 13 | 5.7 | 48 (51%) | 11 of 19 |

The native format helped MiniCPM5 2B but left it 3 runs short of the bar. It finished 13 of 19 against 9 of 19 for the same listings' first runs on the manual bridge, and 12 of 19 if the finished run whose call the approval gate denied counts as a failure. Five of its six failures are replies in prose, one of which asks the user for the refund amount. The sixth, on `17-plan-buffer`, wrote its call in the native format and then failed in the tool, which rejected its actions ("Invalid action: pack Hammock."). On our reading, a gain of four runs in 19 may be within a screen's noise, since no repeat of the screen measures the spread.

The native format hurt Qwen3.5 2B. It finished 6 of 19 against 11 of 19 on the manual bridge's first runs, and all 13 failures are no-tool-call replies. None of those 13 contains a `<tool_call>`, `<function` or `<parameter` tag in any exchange. The model answers in prose or asks a clarifying question, and it never starts a call.

Our reading is that T81f's format reading holds for at most one model of two. One possible reason, which we did not measure, is that the manual bridge's JSON mode forces every reply to be a tool call or an answer envelope, while the native bridge leaves free text open until the model writes its call tag, and Qwen3.5 2B used that freedom to answer. With 19 runs per model, the share for either model could move on a 95-run measurement.

The machine and the settings are T81f's. On every row, Chrome, web-llm, the SDK and esbuild have the versions T81f recorded, the WebGPU adapter reports vendor "apple" and architecture "metal-3", and the limits are 1024 tokens, thinking off and 300 seconds. All 38 runs started between 18:16 and 18:24 Eastern time on 2026-11-29. The committed guard, `apps/manual/scripts/tool-calling-guard.mjs`, started at 81% free memory and never stopped the run.

The picker keeps Qwen3 1.7B and 4B and adds neither model. The other four models from this report do not get the native-format test, because the two models the format reading fits best did not reach it. Ministral 3 3B finished more runs on the manual bridge, 54 of 95. Only 4 of its 41 failures were answers where a call belonged, and its largest single mode, 19 of the 41, was stopping at an approval pause, which a call format does not explain. Our proposal is to file no further bridge work: no model here comes near Qwen3 1.7B's 94 of 95. The one open number is whether MiniCPM5 2B's 13 of 19 would hold on 95 runs, and the rule does not call for that run. Until the owner decides otherwise, the picker and the phone sheet stay as they are.

## With a trained format and a forced choice, SmolLM3 3B finished 14 of 19 and Qwen3 0.6B 9 of 19, so neither gets the full measurement

T81h found that the native format alone helped MiniCPM5 2B and hurt Qwen3.5 2B, which answered in prose where the JSON bridge had forced it to choose. On 2026-11-29 the owner asked us to try a trained format together with a forced choice, on one or two models. T81i screened two models on a bridge that combines both. SmolLM3 3B finished 14 of 19 runs and Qwen3 0.6B 9, short of the go rule's 16, so neither goes on to the 95-run measurement.

T81i adds a Hermes family to the native bridge, in [`native-bridge.ts`](../../../apps/manual/spikes/tool-calling/native-bridge.ts). Both models' templates teach the Hermes format, `<tool_call>` followed by `{"name": …, "arguments": …}` and `</tool_call>`. The forced choice is a `structural_tag`: a reply is either one or more tool calls with nothing but whitespace around them, or a plain answer with no call. SmolLM3's template writes an empty think block with one newline after it, where WebLLM writes two. For SmolLM3 the engine therefore overrides two settings of WebLLM's conversation template: the reply header's separator and the system turn. The offline text test (80 tests) passes for both models, and the token check passes in every case, so WebLLM gives each model the token ids of its template's render.

The two models are SmolLM3 3B (Apache-2.0, 2,053 MB of VRAM in WebLLM 0.2.89) and Qwen3 0.6B (Apache-2.0, 1,403 MB). T81a measured Qwen3 0.6B at 2 of 95 on the manual bridge, and SmolLM3 has no earlier measurement. Each model ran the 19 tool-using listings once, under the committed guard, `apps/manual/scripts/tool-calling-guard.mjs`, which started at 70% free memory and never stopped the run.

| Model | Hermes bridge, 19 runs | Failures | Median seconds | Manual bridge, first run of each listing |
| --- | --- | --- | --- | --- |
| SmolLM3 3B | 14 finished (74%) | timeout 2, no-tool-call 2, tool-error 1 | 9.1 | not measured |
| Qwen3 0.6B | 9 finished (47%) | no-tool-call 9, tool-error 1 | 6.3 | 0 of 19 |

SmolLM3 3B came 2 runs short of the bar, and its failures are spread across three modes. Two runs timed out (`07-identity-tool` and `12-budget`), and both recorded no model request, which suggests each stalled before the model answered. One possible cause is WebLLM compiling the forced choice's grammar, which we did not examine. One call failed in the tool: on `17-plan-buffer` the model wrote the action "pack the items", which the tool rejected. The remaining two, `07-stop-step-cap` and `08-stop-done-tool`, are no-tool-call replies, and in both the model asked for clarification instead of calling; the `08` reply also opens with a stray `</think>`. Two of SmolLM3's finished runs are untidy without failing: on `12-subagent-as-tool` a nested call's reply leaked a `<|im_start|>user` turn marker, and on `15-decision-gate` the answer reports a made-up lookup result in call-shaped JSON. Those two prompts are the only ones in the 19 whose input is one word: the system prompt "Keep pinging." with the input "Loop.", and "Ping the service, then answer." with "Answer."

Qwen3 0.6B finished 9 of 19, against 0 of 19 on the same listings' first runs on the manual bridge, and 2 of 95 over the whole T81a measurement. Nine of its 10 failures are no-tool-call replies, and the tenth, on `17-plan-buffer`, is a rejected action. The model could now call a tool in about half the listings, but it still answered where a call belonged in nine. One of those nine is a cost of the forced choice itself. On `05-order-status-tool` the model began with a sentence saying it would look the order up. Once a reply has started as text, the grammar allows only an answer, so the call it then wrote did not count: it was JSON inside the answer, after a stray word, with a closing `</tool_call>` and no opening tag.

Our reading is that committing to call-or-answer helps as much as the format, though it traps a model that opens with a sentence. SmolLM3 3B's 74% is above every T81f model, the best being Ministral 3 3B's 57% on 95 runs. SmolLM3 has no earlier measurement of its own, so that gain is relative to other models only. Qwen3 0.6B's 47% is far above its own 0 of 19 on the manual bridge and above three of the four T81f models under 2 GB of VRAM (0%, 7% and 2%). Qwen3 0.6B stays below the fourth, MiniCPM5 2B, at 52% over 95 runs and 13 of 19 on T81h's screen. With the native format alone (T81h), one of two models got worse. The cause of that drop is a reading, not a measurement, because the screen has no run of the format without the forced choice on these two models. The comparison also sets 19 runs against 95, and 19 runs are a screen only.

The picker stays Qwen3 1.7B and 4B. The model search pauses here, by the owner's decision of 2026-11-29 to wrap up: desktop readers already have a working model, and the best phone-sized result, Qwen3 0.6B's 9 of 19, is on our judgement far from usable. Two follow-ups would be worth it later, both proposals. The first is rewriting the book's terse listing prompts and tool descriptions: 2 of SmolLM3's 5 failures came on the two shortest prompts, though we did not test that the prompts caused them. The second is a full 95-run measurement of SmolLM3 3B, if a second desktop model becomes a priority. The native bridge stays in the spike for that.

## On the full 95 runs, SmolLM3 3B finished 54, so it fails T81a's rule and stays far behind Qwen3 1.7B and 4B

The owner asked for SmolLM3 3B's full measurement anyway, to know where it stands against the picker's two models, and T93 ran it. Its screen had finished 14 of 19, 2 short of the go rule. On the full 95 runs, SmolLM3 3B finished 54 (57%), and T81a's rule asks for 76. The numbers therefore fall short of the rule: [`tool-calling-summary.mjs`](../../../apps/manual/scripts/tool-calling-summary.mjs) prints "fails with webllm-native". Qwen3 1.7B finished 94 of 95 on the manual bridge and Qwen3 4B 81, so SmolLM3 3B trails them by 40 and 27 runs. The runs are in [`results-smollm3-full.jsonl`](tool-calling-spike-run/results-smollm3-full.jsonl), and the script's output is in [`summary-smollm3-full.txt`](tool-calling-spike-run/summary-smollm3-full.txt).

| Model | Bridge | Finished of 95 | Share | Strict | Median s | Failures |
| --- | --- | --- | --- | --- | --- | --- |
| Qwen3 1.7B (T81a) | manual JSON | 94 | 99% | 89 | 2.4 | `tool-error` 1 |
| Qwen3 4B (T81a) | manual JSON | 81 | 85% | 76 | 5.3 | `no-tool-call` 9, `tool-error` 5 |
| SmolLM3 3B (T93) | Hermes, forced choice | 54 | 57% | 52 | 12.3 | `no-tool-call` 25, `timeout` 11, `unparseable-call` 3, `runtime-error` 1, `unknown-tool` 1 |

The strict column also fails a finished run that had a call the example's gate denied, as the summary script prints beside the share under T81a's rule. SmolLM3 3B had two such runs, both on `09-gate-and-redact`. It is also the slowest of the three: its median of 12.3 seconds is five times Qwen3 1.7B's and more than twice Qwen3 4B's. It asks WebLLM for 2,053 MB of VRAM, about as much as Qwen3 1.7B's 2,037 MB and less than Qwen3 4B's 3,432 MB. By coincidence, its 54 of 95 equals Ministral 3 3B's count on the manual bridge, the best of T81f's six models.

### Five listings account for most of the 41 failures

SmolLM3 3B's failures cluster by listing. It finished all five runs of seven listings: `03-tool-loop`, `04-scripted-model`, `05-order-status-tool`, `11-approval-resume`, `12-approval-gate`, `12-approval-tamper` and `15-decision-gate`. It finished none of five others, which together hold 25 of the 41 failures:

- **`07-stop-step-cap` and `08-stop-done-tool`, the two one-word inputs ("Loop." and "Answer.").** All ten runs answered without a call. Eight were prose, in which the model said it could not run loops or asked what the task was, and two wrote a bare call object, described below.
- **`12-budget`.** Four runs answered a refund question from general knowledge, and the fifth timed out.
- **`07-identity-tool`.** Two runs answered in prose and two timed out. In the fifth, the prompt grew to 5,486 tokens, past the build's context window of 4,096, and WebLLM threw `ContextWindowSizeExceededError`.
- **`17-plan-buffer`.** Three runs opened a `plan` call whose action strings decayed into a repeated `@a` until the reply ran out, so the call never closed (`unparseable-call`). A fourth asked which items to pack, and the fifth timed out.

The 25 `no-tool-call` runs split two ways. In 19 the model wrote prose: it declined, asked for more detail or answered from what it knew, and one of the 19 quotes a call as an example. In the other 6, the model wrote its call as a bare object with a `name` and `arguments`, with no `<tool_call>` tag, so the forced choice counted the reply as an answer. Four of those 6 open with a stray `</think>`, and three of the four go on to leak an `<|im_start|>user` turn marker, which the screen saw once. Two failures fit neither group: one `unknown-tool`, a call to `web_search` on `11-prepare-step` in a step that offered no tools, and the `runtime-error` above.

Eleven runs timed out at the 300-second limit, against 2 of 19 on the screen. Three of the eleven recorded no model request, as both of the screen's timeouts did. The other eight stalled after the model had replied at least once, and five of them end on a complete `<tool_call>`. We did not find the cause of either kind of stall, so the timeouts are a measured failure without an explanation.

### The screen's 74% did not hold, which shows how noisy 19 runs are

The screen's 14 of 19 overstated the model. Three listings that finished on the screen's single run finished at most two of five here: `09-gate-and-redact` 2, `11-scripted-turns` 1 and `12-subagent-as-tool` 1. In the other direction, no listing that failed on the screen finished any of its five runs. The full measurement fell 22 runs short of the bar, where the screen fell 2 short. For this model, then, the go rule of 16 of 19 sorted it correctly: the screen's small miss foretold a large one.

### One M1 Pro ran every run, and the runner's own memory check stopped it once

The machine, the model's revision (`f7d3b5969099d8b4ed0f8c9fc5fb2fc71ad00df0`) and its library at `binary-mlc-llm-libs` commit `5b7251f3` are the screen's. Two versions changed since the screen: Chrome is 158.0.8127.89, and the SDK is 0.1.0-alpha.51. The WebGPU adapter reports vendor "apple" and architecture "metal-3", and the settings are the screen's: 1024 output tokens, thinking off and 300 seconds per run. The 95 runs started between 22:17 and 23:55 Eastern time on 2026-12-01, one model on the GPU at a time.

The committed guard, `apps/manual/scripts/tool-calling-guard.mjs`, sampled memory every 5 seconds and never stopped the run. It started at 61% free memory and, on the resumption, at 59%. The runner's own check stopped the run once, after 42 runs, because swap had grown by 1.4 GB, over its 1 GB limit. The same command resumed from the results file, and no run was lost or recorded as not measured. Because the machine was swapping, treat the medians as indicative.

### These numbers give no case for adding SmolLM3 3B to the picker

On T81a's rule, SmolLM3 3B fails: 54 of 95 is 22 runs short of 76, and the strict count is 52. It is slower than both picker models, and it finishes fewer runs than either. Adding it to the picker is the owner's decision, and these numbers give no reason to make it. The picker therefore keeps Qwen3 1.7B and 4B unless the owner decides otherwise. If a second desktop model becomes a priority again, our reading is that the five listings SmolLM3 3B never finished are the place to start, since two of them are the terse prompts the screen already pointed to.
