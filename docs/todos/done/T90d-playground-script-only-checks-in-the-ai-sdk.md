# T90d: Mark the script-only checks in the AI SDK's examples

| Field | Value |
| --- | --- |
| ID | `T90d` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T90a](../done/T90a-playground-script-only-check-mark.md) |
| Size | L |

## Goal

Since T81d, the AI SDK's listings also run on a local model, and their checks mix the same two kinds of claim as our SDK's. `verify/vercel-ai-sdk/examples/` holds 160 check calls in 17 example files, not counting `lib/`. This todo judges every one of them, and marks or rewrites those that depend on the script, using [T90a](../done/T90a-playground-script-only-check-mark.md)'s mark as it stands. It is size L for the same reason as T90c.

## Context

- [T90a](../done/T90a-playground-script-only-check-mark.md): the marking form it chose and its rule for what counts as script-only.
- [T81d](../done/T81d-playground-local-model-for-more-sdks.md): how the AI SDK's stand-in hands the example a local model.
- [`verify/vercel-ai-sdk/examples/`](../../../verify/vercel-ai-sdk/examples/) and their transcripts in `verify/vercel-ai-sdk/results/transcripts/`.

## Scope

**In scope**

- Every check in `verify/vercel-ai-sdk/examples/` judged, and marked or rewritten where it depends on the script.
- Transcripts re-recorded where a check changed, and the chapter notes on changed checks.

**Out of scope** (and which todo covers it)

- The mark and its rendering: T90a. The loop sentence: T90b.
- The other harnesses: T90c and T90e.
- Changing example code outside a check: listed here, fixed in a later todo if the owner wants one.

## Tasks

- [x] Judge every check and keep a table of the decisions in the pull request: marked, rewritten to hold on any model, or left.
- [x] Mark or rewrite each script-only check, re-record the changed transcripts, and update the chapter notes on changed checks, with their fact-check rows.
- [x] List any listing whose code outside a check depends on the script, so that a local run stops early, and any whose checks are all marked. Say for each whether its chapter needs a sentence about it.
- [x] Run three listings on Qwen3 1.7B by hand, five times each, and record what the reader sees.

## Acceptance criteria

- [x] `pnpm test` passes in `verify/vercel-ai-sdk`, with every check still judged in Node.
- [x] A transcript changes only in its checks' messages and line numbers, apart from the check events that the added and folded checks add or drop.
- [x] In the hand-runs, every marked check reads "Script only", and every unmarked check holds or is explained in the pull request.
- [x] `check:playground`, `check:playground-local-model` and `check:book` pass.

## Tests

The examples' own runs in `pnpm test`.

## Docs to update

The book plan's todo table, and the chapter notes on any changed check.

## Risks and open questions

- T90c can run beside this todo. Both edit the book plan's todo table and may edit the testing chapter, so expect merge conflicts there.

## Outcome

**Of the 160 checks the AI SDK's 17 examples held, we marked 62 as script-only, left 77, rewrote 19 to hold on any model and folded 2 into a neighbour.** The todo's count of 161 included a comment in `12`. The rule is T90a's: a check is script-only when it asserts the scripted model's exact exchange, and a marked check is judged in Node like any other. Each rewrite that replaced an exact value keeps the old exact check beside it, marked, so Node still judges the value and a local run skips it. That adds 16 marked checks and one unmarked one. The code now holds 175 checks: 78 marked, 20 rewritten and 77 left. The two folded checks, in `06` and `10`, only compared `result.text` with the last step's text, which the SDK defines as equal. Transcripts changed only in their checks' messages and line numbers, apart from the check events that the added and folded checks add or drop. The spike's `results.jsonl` holds only our SDK's 19 listings, so no AI SDK check was judged from a measured Qwen3 failure. We judged each check from its code and then ran three listings by hand. The pull request carries the table of all 175 decisions. Four kinds of check were marked:

- **Checks on the script's own replies.** The default step in `02`, its invalid-input block and its exact text, the schema failures in `05`, the step caps and the hasToolCall stop in `07`, the empty answer in `14`, the verdicts and the span counts in `16`, every check in `17` that reads an answer or a query the script wrote, and each exact answer text kept beside a rewrite.
- **Checks on the model's own choice of order id.** `03` and `08` read "A-1" from the model's call. `13` edits `"orderId":"A-1"` in the saved call, so four of its seven checks depend on the model choosing that id. `13` was not touched in the first pass and was re-judged in this round.
- **Checks on the script's usage and prices.** The four token counts, the total of 3,000, the price and the comparison against the uncached rate in `10`, and seven of the eight in `11`.
- **Checks that need several stream chunks.** The local stand-in answers whole, in one chunk, so `06` and `10` mark "several chunks". A real provider streams several.

Rewritten checks drop the scripted word and keep the claim, but they hold in different ways:

- **Answers that must not be empty:** `01` (both), `02`'s last answer, `03` (three), `04`, `08`, `16`'s first, `06`'s join of chunks and `10`'s join of deltas, which must also equal `result.text`. Each fails on an empty answer.
- **A summary that must not be empty:** `09`'s triage record carries a summary. `Output.object` already guarantees a valid category and action, so the exact values moved to a marked check.
- **Checks that read no answer:** `02`'s parsed input (a string city and a unit of C or F), `02`'s step count (at least two steps, one request each), `09`'s last request asking for JSON, and `16`'s step, call and finish-reason checks. An empty answer passes these, but a loop that never calls the tool fails them.
- **A usage report:** `10` requires `inputTokens` and `outputTokens` to be numbers. A local model may report no cache details, so the sum of the three classes is judged only against the script's 3,000.

These rewrites are weaker than the exact checks. `14-weak-check.ts` is the chapter's own warning about that.

`12` was left whole: it runs on its own mock model and fetch function, so no scripted reply enters any of its 15 checks. `15` and `17` are not playable, since they import `node:child_process` and `node:fs`. `15` was left and `17` was marked, so a Node reader sees the same judgment. Some marks can never read Script only in a local run, because the run stops or cannot start first: all 14 in `17`, the judge-section marks in `16` after its first `grade()` throws, and `05`'s two after the unguarded `generateText`.

**Eight listings run code outside a check that needs the scripted exchange.** `02`, `03`, `04` and `08` read `requests[1]`, which throws when the model makes one call. `05` calls `generateText` with an output schema outside any `try`, so a non-JSON reply throws. `09` reads `asks[0].approvalId` and `13` reads `ask.approvalId`, which throw when the model makes no refund call. `16` parses the first judge verdict with `parseVerdict()` outside a check, so a local run stops at its line 156 and never reaches the judge checks. Such a run ends with the playground's "expects the scripted model's exact replies" message. Fixing the lines is outside this todo, which records them as the todo asked. No listing has all its checks marked: `07` has five of six, because "an explicit stopWhen logs no warning" holds on any model, since a local run adds no warning. No chapter needs a sentence for either list, because the testing chapter explains the mark and the report box explains a stopped run. Two chapter sentences changed: `talking-to-a-model.md` names the lines of `01`'s checks, which moved from lines 15 to 19 and 39 to lines 15 to 22 and 42, and `evals-observability-and-release.md` now says the last model call, not the second, ended with an answer.

**Fifteen hand-runs on Qwen3 1.7B matched within each listing, in two sets.** We ran 02, 03 and 10 five times each in headless Chrome, one model run at a time under `tool-calling-guard.mjs`, with the model cached in the profile. The guard never stopped a run. The first set ran before the review rounds. The second reran all three on the build after the medium review's edits, with free memory at the starts of 69%, 54% and 55%.

| Listing | Summary every run, second set | What the reader sees |
| --- | --- | --- |
| `02-tool-loop.ts` | 5 model calls, 3 tool calls, 5 checks held, 8 script only | The default step's two checks, the exact input, the exact step count and text, and the three invalid-input checks read Script only. The model asks about London or Paris, which the rewritten checks accept |
| `03-tool-approval.ts` | 6 model calls, 3 tool calls, all valid, 10 checks held, 4 script only (14 results: `decide()` runs twice, so its two checks report twice, and 12 checks make 14 results) | The exact id and the three exact answer texts read Script only. The approval flow holds |
| `10-streaming-usage.ts` | 1 model call, no tool calls, 2 checks held, 9 script only | The model, offered no tools, answers with a tool-call envelope. "Several deltas (1)", the exact answer, the total of 3,000, the four counts, the price and the comparison read Script only. The join and the reported token counts hold |

The first set ran with the first pass's marks, before the exact checks were added beside the rewrites. It read 7 held and 3 script only for 02, 11 held for 03 and 3 held and 7 script only for 10. In 02 and 03 the unmarked checks that need `execute()` to have run held in every run, so the model made the valid call the prompt asks for. This is our reading, and the raw results are in the session's scratch folder, not committed.

**Checks.** `pnpm test` passes in `verify/vercel-ai-sdk` with all 17 examples run. The manual's Vitest run passes 1,213 tests. The local-model test for `02` and `09` and `scripts/playground-local-model-check.mjs` follow the new messages and counts, and the scenario now reads "5 checks held, 8 script only" for `02`. The fact-check rows are T90d-1 to T90d-11.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
