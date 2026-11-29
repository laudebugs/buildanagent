# T81f: Measure nine more WebLLM models on the book's tool loops before the picker offers any

| Field | Value |
| --- | --- |
| ID | `T81f` |
| Status | `ongoing` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T81a](../done/T81a-playground-tool-calling-spike.md) |
| Size | M |

## Goal

The picker offers only Qwen3 1.7B and 4B, because T81a measured nothing else. On 2026-11-29 the owner asked to "look at other models too … for a new pr", then added four more after a web search. This todo measures the nine models below on the book's tool loops under T81a's rule, unchanged, and records each one's licence and download size. It ends with a recommendation of which models, if any, the picker should add, so the owner can decide from measured results.

The nine models, all in WebLLM 0.2.89's `prebuiltAppConfig`, in run order (smallest `vram_required_MB` first):

| Key | WebLLM id | VRAM (MB) |
| --- | --- | --- |
| `gemma3-1b` | `gemma3-1b-it-q4f16_1-MLC` | 711 |
| `llama3.2-1b` | `Llama-3.2-1B-Instruct-q4f16_1-MLC` | 879 |
| `lfm2.5-1.2b` | `LFM2.5-1.2B-Instruct-q4f16_1-MLC` | 1,001 |
| `minicpm5-2b` | `MiniCPM5-2B-q4f16_1-MLC` | 1,586 |
| `qwen3.5-0.8b` | `Qwen3.5-0.8B-q4f16_1-MLC` | 1,629 |
| `smollm2-1.7b` | `SmolLM2-1.7B-Instruct-q4f16_1-MLC` | 1,774 |
| `qwen3.5-2b` | `Qwen3.5-2B-q4f16_1-MLC` | 2,245 |
| `hermes3-3b` | `Hermes-3-Llama-3.2-3B-q4f16_1-MLC` | 2,264 |
| `ministral3-3b` | `Ministral-3-3B-Instruct-2512-BF16-q4f16_1-MLC` | 2,864 |

Qwen3.5 0.8B matters most for T84: Qwen3 0.6B failed T81a, so the phone sheet has no local model yet, and Qwen3.5 0.8B is the smallest model in the list that WebLLM marks `low_resource_required`.

## Context

- [T81a](../done/T81a-playground-tool-calling-spike.md) and its [report](../../research/book/tool-calling-on-small-browser-models.md): the rule, the harness and Qwen3 1.7B's 94 of 95, the result to beat.
- `apps/manual/scripts/tool-calling-spike.mjs`: the runner, its memory guard and its resume logic. `MORE_MODELS` holds this todo's nine entries.
- `apps/manual/src/playground/local-model/manual-bridge.ts`: the manual JSON bridge every run goes through.
- `apps/manual/scripts/model-sizes.ts`: how the playground measures a download; `--more` measures this todo's models.
- WebLLM 0.2.89's `prebuiltAppConfig` and `functionCallingModelIds`: the entries, VRAM figures and libraries, and the list that refuses every model here for the `tools` bridge.

## The rule (T81a's, unchanged)

- **What runs.** The 19 runnable listings of our SDK that offer the model tools, each with its own system prompt, input, tools and step cap.
- **Runs.** 5 runs per listing, 95 per model, at each model's default sampling settings.
- **What counts as finished.** The model calls at least one tool, every call parses and matches its tool's schema, every tool runs, and the model answers within the step cap. A call the example's own gate denies is not a failure (the owner's ruling, 2026-11-29); the strict count is reported beside the share.
- **Threshold.** A model passes when at least 80% of its runs finish: at most 19 of 95 may fail.
- **Bridge.** Only the manual JSON bridge. WebLLM's `tools` parameter refuses every model outside `functionCallingModelIds`, which lists only Hermes 2 Pro and Hermes 3 at 7B and 8B, so Hermes 3 3B uses the manual bridge too.

## Scope

**In scope**

- The harness entries for the nine models, with each weights revision and the library commit pinned, and their results in `docs/research/book/tool-calling-spike-run/results-more-models.jsonl`. T81a's `results.jsonl` stays untouched.
- Each model's licence, what it obliges the book to do, and its measured download size.
- The 95 runs of each model, one model at a time, smallest first, on the same M1 Pro with 16 GB.
- A report with its own fact-check log, and a recommendation for the picker.

**Out of scope**

- Adding any model to the picker. A follow-up todo does that once the owner decides from these results.
- Transformers.js, and WebLLM's `tools` parameter, for the reasons above.

### Considered, not measured

- **Granite 4.1 3B** (`ibm-granite/granite-4.1-3b`, Apache-2.0): WebLLM 0.2.89 has no prebuilt entry for it, and `mlc-ai/binary-mlc-llm-libs` has no library, so the playground could not load it without a build of our own.
- **Salesforce xLAM** (`xLAM-2-1b-fc-r`, `xLAM-2-3b-fc-r`, `Llama-xLAM-2-8b-fc-r`): their cards state CC-BY-NC-4.0, which forbids commercial use, so the book cannot offer them to every reader.
- **LFM2.5 1.2B Thinking**: the owner's table named it, but no MLC build of it exists as of 2026-11-29. Hugging Face lists GGUF, MLX and ONNX builds, and mlc-ai publishes only the Instruct and 350M variants, so this todo measures `LFM2.5-1.2B-Instruct` in its place.

## Phase 1 findings (2026-11-29, no model loaded)

### Pins and sizes

Each revision is the mlc-ai repository's head commit, read from the Hugging Face API on 2026-11-29. Every library loads from `mlc-ai/binary-mlc-llm-libs` at `5b7251f3bdce957be2a7bf73a6f6c560d9874df4` (main on 2026-11-29). The playground's own pin, `146ed9cd`, predates the MiniCPM5 and LFM2.5 libraries. `pnpm --filter @buildanagent/manual model-sizes -- --more` measured the downloads into `docs/research/book/tool-calling-spike-run/more-models-sizes.json`: the files WebLLM fetches plus the library. Every model's `tensor-cache.json` names exactly the shards its repository holds.

| Key | Revision | Download | Thinking switch |
| --- | --- | --- | --- |
| `gemma3-1b` | `0f6103ed635931ff91a95db543365f0a77cbfb7d` | 603 MB | none |
| `llama3.2-1b` | `2a37b0a5ecb622d51ddc2fac74de0b95872affd7` | 711 MB | none |
| `lfm2.5-1.2b` | `5ee9872852480fda71940dbc384ef11bd48347d1` | 669 MB | none |
| `minicpm5-2b` | `dde85332796a9d8c050290f0b3aae524159a3bb4` | 1.43 GB | `enable_thinking` |
| `qwen3.5-0.8b` | `0ec138972555613c1d7812a821778ad0398c8790` | 444 MB | `enable_thinking` |
| `smollm2-1.7b` | `84f57f8580a9d8d623266b600ad4273bb9fd84c1` | 972 MB | none |
| `qwen3.5-2b` | `dd74e9c8a20c4546df85c844103bff87b6dcacad` | 1.08 GB | `enable_thinking` |
| `hermes3-3b` | `3fde29351cd71c23c361a0fb468748b0ec8dcfce` | 1.82 GB | none |
| `ministral3-3b` | `eebad8da4ac64947d8dc9507007fc0279bf52454` | 1.95 GB | none |

Qwen3.5 0.8B downloads less than Qwen3 1.7B (986 MB) but asks for 1,629 MB of VRAM, so its VRAM, not its download, decides whether a phone can run it.

### The manual bridge sent Qwen3's thinking switch to every model

The bridge sent `enable_thinking: false` on every request, and WebLLM 0.2.89 answers that flag by writing `<think>\n\n</think>\n\n` into the reply's prefix, whatever the model's template (`llm_chat` in web-llm's `lib/index.js`). For Qwen3 that block is what the template itself writes. For a model without a thinking switch, the prompt would end in text its template never produces. The bridge therefore takes `thinkingSwitch` (default true, so the playground's Qwen3 models are unchanged), and each entry sets it from the model's own chat template:

- **Qwen3.5 0.8B and 2B** need thinking off, as Qwen3 does. Their template writes `<think>\n\n</think>\n\n` unless `enable_thinking` is true, so they think only when asked. WebLLM's `qwen2` conversation template writes no block of its own, so the bridge's flag is what reproduces the template's default.
- **MiniCPM5 2B** thinks by default, and its template writes the same empty block for `enable_thinking: false`, so the flag stays.
- **The other six** have no switch, so the bridge sends none.

### Licences

| Key | Licence | The book may let readers download and run it | Extra terms in the dialog |
| --- | --- | --- | --- |
| `gemma3-1b` | [Gemma Terms of Use](https://gemma.ai/resources/terms/), last modified 2026-04-01, and its Prohibited Use Policy | Yes ⚠️ | Yes: the Terms and the Prohibited Use Policy |
| `llama3.2-1b` | [Llama 3.2 Community License](https://huggingface.co/meta-llama/Llama-3.2-1B-Instruct) and its Acceptable Use Policy | Yes ⚠️ | Yes: the licence, the AUP and "Built with Llama" |
| `lfm2.5-1.2b` | LFM Open License v1.0 ([LICENSE](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct/blob/main/LICENSE)) | Yes | Yes: the revenue threshold |
| `minicpm5-2b` | Apache-2.0 | Yes | No, as for Qwen3 |
| `qwen3.5-0.8b` | Apache-2.0 | Yes | No, as for Qwen3 |
| `smollm2-1.7b` | Apache-2.0 | Yes | No, as for Qwen3 |
| `qwen3.5-2b` | Apache-2.0 | Yes | No, as for Qwen3 |
| `hermes3-3b` | Llama 3.2 Community License ⚠️ (its card says `llama3`) | Yes ⚠️ | Yes: as for Llama 3.2 1B |
| `ministral3-3b` | Apache-2.0 | Yes | No, as for Qwen3 |

What each restrictive licence asks:

- **Gemma.** A distributor must pass on the Prohibited Use Policy as an enforceable provision, give recipients a copy of the Terms, mark modified files and ship a Notice file. Google may also restrict use "remotely or otherwise", and the Terms set no revenue or user threshold. ⚠️ The reader fetches the weights from Hugging Face, not from the book, so whether the book "distributes" Gemma is a legal reading for the owner. The R2 option of BK25's open question 1 would make the book a distributor. The original repository is gated behind Google's terms, while `mlc-ai/gemma3-1b-it-q4f16_1-MLC` is ungated and carries no README or licence.
- **Llama 3.2.** A product that makes the Llama Materials available must provide a copy of the licence and "prominently display 'Built with Llama'". Copies it distributes must carry the Notice "Llama 3.2 is licensed under the Llama 3.2 Community License, Copyright © Meta Platforms, Inc. All Rights Reserved." Use must follow the Acceptable Use Policy. Licensees with more than 700 million monthly active users need Meta's own licence, and the EU restriction covers only Llama 3.2's multimodal models. ⚠️ Whether the playground "makes available" the weights is the same legal reading as for Gemma. Neither mlc-ai repository carries a licence file, and the original is gated.
- **Hermes 3 3B.** Nous Research fine-tuned Llama 3.2 3B, so the Llama 3.2 licence governs it as a derivative, although its card's licence tag reads `llama3` and its repository has no licence file. ⚠️ The licence also asks a derived model's name to begin with "Llama", and "Hermes-3-Llama-3.2-3B" does not, which is Nous Research's matter.
- **LFM Open License v1.0.** Apache-2.0's terms plus section 5: commercial use is licensed only for an entity whose annual revenue is under $10 million, and the threshold does not bind a qualifying non-profit's non-commercial use. The book is free, but a reader at a larger company who uses the model commercially is unlicensed, so the dialog should say so. The mlc-ai build ships the licence and points to section 5.

The four Apache-2.0 models need what Qwen3 has now: the licence's name and a link to the original card. Of their mlc-ai builds, only MiniCPM5's carries the licence, as T81a found for the Qwen3 builds.

### Harness changes

- `scripts/tool-calling-spike.mjs`: `MORE_MODELS` (the nine pins, VRAM and thinking switches), `MORE_LIBRARY_COMMIT`, `--models more`, which runs them smallest first, and a `--dry-run` that builds the harness and prints each cell's pins and pending runs without starting Chrome. The Qwen3 sizes keep their defaults and T81a's results file. T81f's models default to the manual bridge and to `results-more-models.jsonl`. A set that mixes the two needs `--out`, and the runner refuses the `tools` bridge for T81f's models.
- `spikes/tool-calling/engines.ts`: a cell may pin its library's commit and set the thinking switch, and the record keeps both.
- `src/playground/local-model/manual-bridge.ts`: the `thinkingSwitch` option, default true.
- `scripts/tool-calling-summary.mjs`: a pass or fail for each of T81f's models under the same 80% rule, with no picker outcome of its own.
- `scripts/model-sizes.ts`: `--more`.

## Tasks

- [x] Read each model's card and licence, and its mlc-ai build's card; record the licence, the book's obligations and the dialog's extra terms.
- [x] Measure each build's download at a pinned revision, with its library.
- [x] Add the nine models to the harness with their revisions pinned and their own results file, and test it offline.
- [x] Order the runs by `vram_required_MB`, smallest first.
- [ ] Run the nine models, one at a time, smallest first, with `--min-free-gb 3`, the `--max-swap-gb` the coordinator sets, and a separate sampler of `memory_pressure -Q` and `sysctl vm.swapusage` every 5 seconds that stops everything if free memory drops under 25% or swap grows by more than 4 GB.
- [ ] Summarise the results with `tool-calling-summary.mjs`, and draft the report and its fact-check log with `/anthropic-skills:writing`.
- [ ] Recommend which models, if any, the picker should add, and which one, if any, T84's phone sheet could offer.

## Acceptance criteria

- [ ] `results-more-models.jsonl` holds 95 measured runs for each model that loads, or a `load-error` row that says why it did not; T81a's `results.jsonl` is unchanged.
- [ ] The report gives each model's finished runs, strict count, failure modes, median time per run, licence, download size and VRAM, and names the machine and browser.
- [ ] Every figure has a row in the report's fact-check log, and `pnpm fact-check-logs` passes.
- [ ] The recommendation names the picker's candidates, and the dialog's extra terms for each.

## Tests

`node --test apps/manual/scripts/tool-calling-spike.test.mjs` checks each of the nine entries against WebLLM 0.2.89's prebuilt entry (id, repository, library and VRAM), checks the run order and checks the defaults and refusals of the model sets. The summary's test covers the per-model verdict, and `test/local-model.test.ts` covers the bridge's `thinkingSwitch`. The runs need a GPU, so they run by hand and stay out of CI, as T81a's did.

## Docs to update

The new report and its fact-check log in `docs/research/book/`, `AGENTS.md`'s `book/` entry, and BK25 with the outcome.

## Risks and open questions

- Whether the book "distributes" or "makes available" Gemma or Llama weights that a reader fetches from Hugging Face is a legal reading. The owner decides it before the picker offers either.
- Gemma 3's system prompt has no turn of its own in WebLLM's `gemma3_instruction` template: the text sits before the first user turn, which may weaken the bridge's protocol on that model.
- WebLLM's entry for LFM2.5 sets `max_history_size: 1`, and the engine resets the chat before each request anyway, so no run should depend on it.
- The machine once rebooted from a model run; the runner's memory guard and the separate sampler both stop the run before memory runs out.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
