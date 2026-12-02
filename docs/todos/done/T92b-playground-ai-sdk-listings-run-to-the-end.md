# T92b: Keep the AI SDK's listings running to the end on any model

| Field | Value |
| --- | --- |
| ID | `T92b` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-12-01 |
| Depends on | [T90d](../done/T90d-playground-script-only-checks-in-the-ai-sdk.md) |
| Size | M |

## Goal

T90d listed eight AI SDK listings whose code outside a check needs the scripted exchange. On a local model that skips the tool call or answers in prose, each one threw and the playground reported "Its code expects the scripted model's exact replies". This todo guards each such read, so the listing runs to its end on any model, and a check reports the step the model skipped.

## Context

- [T90d](../done/T90d-playground-script-only-checks-in-the-ai-sdk.md), its paragraph "Eight listings run code outside a check": the eight listings and the read in each.
- [`apps/manual/test/local-listing.ts`](../../../apps/manual/test/local-listing.ts): the stand-in bridge that runs a listing as the playground's build bundles it.
- [`apps/manual/src/playground/local-model/manual-bridge.ts`](../../../apps/manual/src/playground/local-model/manual-bridge.ts): the envelope that lets a model answer instead of calling the tool, even when the request forces a tool.

## Scope

**In scope**

- `02`, `03`, `04`, `05`, `08`, `09`, `13` and `16` in `verify/vercel-ai-sdk/examples/`, their transcripts, and the fact-check rows that quote their lines or events.
- The README row that counts the capstone's code lines.

**Out of scope**

- The other harnesses: T92a and T92c.

## Tasks

- [x] Run every playable AI SDK listing through the stand-in bridge with a model that never calls a tool, and with one that answers in prose, to find each read that throws.
- [x] Guard each read with a check that a model doing what the prompt asks passes, and keep `{ script: true }` on checks that only the script passes.
- [x] Re-record the transcripts and update the fact-check rows and the README row that moved.
- [x] Hand-run every changed listing on Qwen3 1.7B in the playground.

## Acceptance criteria

- [x] `pnpm test` passes in `verify/vercel-ai-sdk`. The transcripts change only in line numbers and three added check events.
- [x] No listing throws on either stand-in model.
- [x] `pnpm -C apps/manual test`, `check:book` and `packages/sdk/test/capstone.test.ts` pass.

## Tests

The examples' own runs in `pnpm test`, and a scratch run through `test/local-listing.ts`'s `runListing()` with the two stand-in models, kept out of the pull request.

## Docs to update

The book plan's todo table and result paragraph, the fact-check rows on `05`'s lines and `09`'s replay, and `packages/sdk/README.md`'s capstone row.

## Risks and open questions

None.

## Outcome

**All eight listings now run to their end on a model that never calls a tool and on one that answers in prose.** Before the change, each of the eight threw on a model that never calls a tool, and `05`, `09` and `16` also threw on prose. The scripted run keeps its exchange: the transcripts change only in line numbers and in five added check events, one each in `04`, `05` and `16` and two in `09`. Each guard records a check and lets the rest of the listing run:

| Listing | The read that threw | The guard |
| --- | --- | --- |
| `02-tool-loop.ts` | `requests[1].prompt` | `requests[1]?.prompt`, and the check "the tool result is sent back to the model" also needs the tool message to exist |
| `03-tool-approval.ts` | `requests[1].prompt`, then `JSON.stringify(undefined).includes` | the same guard on "the model sees an execution-denied result" |
| `04-prepare-step.ts` | `generateText` throws `ToolChoiceViolationError` when the model answers instead of making the forced call; then `requests[1]` | a `try` around the region that catches only that error, and a new check, "step 0: the model makes the forced search call"; the step-1 check needs a second request, and the answer check needs an answer |
| `05-structured-output.ts` | `generateText` throws `NoObjectGeneratedError` on a reply that does not parse, in the first and the third block | a `try` around the region that catches only that error, and a new check, "the reply parses into result.output"; the third block's call moves inside its `try` |
| `08-mcp-tools.ts` | `requests[1].prompt` inside a marked check's argument | `requests[1]?.prompt`, as in `02` and `03` |
| `09-triage-agent.ts` | `asks[0].approvalId`; `agent.generate` throws `NoObjectGeneratedError` on a reply cut off before it fits the schema; reading `output` throws `NoOutputGeneratedError` when turn 2 ends on another tool call | a new check, "turn 1 paused at a refund, so turn 2 has an approval to send", and turn 2 runs only when it holds; each turn catches only those two errors, and a new check, "turn 2 ends in a triage record that fits the schema", reports the second |
| `13-approval-tamper.ts` | `ask.approvalId` | `approve()` returns an error that says the run did not pause, so the callers' unmarked checks read Not held |
| `16-tracing-and-judge.ts` | `parseVerdict()` throws on the first judge reply | `gradeOrUndefined()` catches only `JudgeOutputError`, and a new check, "the judge's first answer parses into a verdict" |

The stand-in bridge (`test/local-listing.ts`'s `runListing()`) ran each listing against two models. The first answers every request and never calls a tool, with a valid triage object where the request asks for one. The second answers every request with "Looks good to me!".

| Listing | Never calls a tool: held / not held / script only | Answers in prose |
| --- | --- | --- |
| `02` | 2 / 3 / 8 | 2 / 3 / 8 |
| `03` | 6 / 4 / 4 | 6 / 4 / 4 |
| `04` | 3 / 4 / 1 | 3 / 4 / 1 |
| `05` | 3 / 0 / 3 | 2 / 1 / 3 |
| `08` | 2 / 1 / 2 | 2 / 1 / 2 |
| `09` | 3 / 3 / 0 | 3 / 3 / 0 |
| `13` | 0 / 5 / 4 | 0 / 5 / 4 |
| `16` | 3 / 8 / 15 | 3 / 8 / 15 |

**Sixteen hand-runs on Qwen3 1.7B, two of each listing, all reached the end, and each pair matched.** They ran in headless Chrome under `tool-calling-guard.mjs`, one model run at a time, on port 47292 with a fresh profile that downloaded the model once. The guard stopped the first attempts at `08`, `09`, `13` and `16` when another session's model run took free memory below 25%, and the driver's first attempt at `04` never found its listing's button. All five ran again once the other run ended, with free memory at their starts between 43% and 66%.

| Listing | Summary, both runs |
| --- | --- |
| `02` | 5 model calls, 3 tool calls, ending in an answer. 5 checks held, 8 script only |
| `03` | 6 model calls, 3 tool calls, all valid, ending in an answer. 10 checks held, 4 script only |
| `04` | 2 model calls, 1 tool call, valid, ending in an answer. 7 checks held, 1 script only |
| `05` | 3 model calls, 1 tool call, ending on a tool call. 3 checks held, 3 script only |
| `08` | 2 model calls, 1 tool call, valid, ending in an answer. 3 checks held, 2 script only |
| `09` | 2 model calls, 1 tool call, valid, ending in an answer. 8 checks held, 1 not held, 2 script only |
| `13` | 5 model calls, 3 tool calls, ending in an answer. 5 checks held, 4 script only |
| `16` | 11 model calls, 1 tool call, valid, ending in an answer. 5 checks held, 6 not held, 15 script only |

In `09` the model asked for the refund without a lookup, so "step 1 looks up the order" read Not held, and turn 2 ran. In `16` the judge's first reply did not parse, so the run that used to stop there reported "the judge's first answer parses into a verdict" and "the verdict keeps the judge's reason" as Not held and went on to the end. The other four Not held checks in `16` read the span tree, which T90d left unmarked. `02` and `03` read as T90d's second set did. After the review's fixes, one more run of `09` read "2 model calls, 1 tool call, valid, ending in an answer. 9 checks held, 1 not held, 2 script only": the new check on the triage record held. The `04` runs above predate its new check on the forced call, which the model made in both.

**Checks.** `pnpm test` passes in `verify/vercel-ai-sdk`. The manual's Vitest run passes 1,271 tests, and `check:book` and `check:playground-local-model` pass. `packages/sdk/test/capstone.test.ts` passes after the README's AI SDK row moved from 60 to 80 code lines. The review's harness ran all 17 examples against seven stand-in models, among them a model that keeps calling one tool, and every run reached its end. With the testing chapter's second exercise applied, the capstone now fails at "turn 2 ends in a triage record that fits the schema", and fact-check row 82 says so. No chapter sentence quotes a line of the eight listings, so no chapter changed. Four fact-check rows on `05` and one on `09`'s replay follow the moved lines and events.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
