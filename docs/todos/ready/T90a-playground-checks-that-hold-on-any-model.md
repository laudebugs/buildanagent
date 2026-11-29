# T90a: Mark the checks that only the script can pass, so a local run shows them as skipped, not failed

| Field | Value |
| --- | --- |
| ID | `T90a` |
| Status | `ready` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T81d](../done/T81d-playground-local-model-for-more-sdks.md) |
| Size | M |

## Goal

A reader who runs a listing on the playground's default model, Qwen3 1.7B, sees a column of "Not held" checks even when the model did the job. T81a measured it: Qwen3 1.7B finished the agent loop in 94 of 95 runs, but only 30 of those 94 held every check the listing makes ([`results.jsonl`](../../research/book/tool-calling-spike-run/results.jsonl), manual bridge). The checks mix two kinds of claim. Some hold on any model, such as "the model is offered the tool by name". Others hold only because the script forces them, such as "the first call was invalid" in `05-order-status-tool.ts`, whose script sends a bad argument on purpose. This todo marks the second kind in our SDK's and the AI SDK's examples, which are the two harnesses whose listings run on a local model today. In a local run the playground then shows those checks as "Script only", skipped, and puts one line about the loop above the list. The owner chose this approach on 2026-11-29 from three a review proposed, with the loop line borrowed from the second.

## Context

- [`apps/manual/src/playground/shims/local-frame.ts`](../../../apps/manual/src/playground/shims/local-frame.ts): the shared `check()` that reports without throwing in a local run. Our SDK's and the AI SDK's stand-ins both use it.
- [`apps/manual/src/scripts/playground-dom.ts`](../../../apps/manual/src/scripts/playground-dom.ts): `renderRun()` labels each check "Held", "Failed" or "Not held", and `renderModel()` adds the note "The checks below were written for the scripted model's exact replies".
- [`apps/manual/src/playground/host.ts`](../../../apps/manual/src/playground/host.ts): `PlaygroundCheck` and `ModelReport`, what the frame tells the page about a run.
- [`packages/sdk/examples/lib/check.ts`](../../../packages/sdk/examples/lib/check.ts) and [`verify/vercel-ai-sdk/examples/lib/check.ts`](../../../verify/vercel-ai-sdk/examples/lib/check.ts): the Node `check()`. Its `check` region is a listing in [the testing chapter](../../../apps/manual/src/content/chapters/testing-offline-and-a-first-agent.md) (`#check-helper-ours`, `#check-helper`).
- [`scripts/transcripts/events.ts`](../../../scripts/transcripts/events.ts): the transcript recorder reads checks from the `ok - ` lines, so the printed line must stay the same.
- [X16](../done/X16-live-run-flow-differences.md): it rewrote two capstones' order- and count-dependent checks so they hold on any model, the same move at a smaller scale.
- [T81a](../done/T81a-playground-tool-calling-spike.md) and [`classify.ts`](../../../apps/manual/spikes/tool-calling/classify.ts): the rule for a finished loop, which the loop line restates for one run.

## Scope

**In scope**

- A way for an example to mark a check as script-only, in our SDK's and the AI SDK's `lib/check.ts` and their playground stand-ins. The two candidate forms are a sibling function, `checkScript(cond, msg)`, and an option, `check(cond, msg, { script: true })`. The first task picks one and says why.
- In Node, and in a playground run on the scripted model, a script-only check behaves exactly like `check()`: it prints `ok - <msg>` and throws when it fails.
- In a local run, a script-only check is reported as skipped and its condition is not judged. `PlaygroundCheck` carries the kind, and `renderRun()` shows "Script only" in muted text in place of "Held" or "Not held".
- Above the checks in a local run, one line on the loop, such as "Qwen3 1.7B made 3 model calls and 2 tool calls, and gave a final answer." It is built from what the frame's bridge already records, not from each harness's loop.
- `renderModel()`'s note is reworded to match.
- Every check in `packages/sdk/examples/` (181 calls in 28 files) and `verify/vercel-ai-sdk/examples/` (161 in 17) is judged and marked where it depends on the script. Where a check can be rewritten to hold on any model without losing the lesson, as X16 did, it is rewritten instead.
- The testing chapter's text on `check()`, and any chapter note that explains a check this todo marks or rewrites.

**Out of scope** (and which todo covers it)

- OpenAI Agents and LangChain: [T90b](T90b-playground-checks-for-agents-and-langchain.md), after T81e gives them local runs.
- Google ADK: T83 builds its playground, and its examples get the same marks there.
- Counting held checks in the T81a or T81f verdicts: the rule stays as the owner confirmed it.
- Keeping chosen script steps scripted in a local run, the third proposal: the owner did not choose it.

## Tasks

- [ ] Pick the marking form, a sibling function or an option, and record the choice and the reason in this file's Outcome. Weigh how the listing reads in the book, since the `check` region is shown.
- [ ] Add it to both `lib/check.ts` files and both stand-ins, with `test/playground.test.ts`'s parity check updated to match.
- [ ] Carry the kind through the frame's `check` message to `PlaygroundCheck`, and render "Script only" in `renderRun()`.
- [ ] Count the model calls, tool calls and final answer from the bridge's replies into `ModelReport`, and render the loop line.
- [ ] Judge every check in the two harnesses' examples. Mark it, rewrite it to hold on any model, or leave it, and keep a table of the decisions in the pull request.
- [ ] Re-record any transcript whose check message changed (`pnpm test` in each harness), and commit it with the change.
- [ ] Update the testing chapter's text on `check()` and every note on a changed check, with its fact-check rows.
- [ ] Run one listing with a script-only check on Qwen3 1.7B by hand, and record what the reader sees.

## Acceptance criteria

- [ ] `pnpm test` passes in `packages/sdk` and `verify/vercel-ai-sdk`, with every check, script-only ones included, still judged in Node.
- [ ] A transcript changes only where a check's message changed.
- [ ] In a local run of `05-order-status-tool.ts`, its script-only checks read "Script only" and no check reads "Not held" unless the model really broke something a check on any model tests.
- [ ] On the scripted model, the playground shows every check as "Held", as today.
- [ ] `check:playground`, `check:playground-local-model` and `check:book` pass.

## Tests

- Vitest in `apps/manual/test/`: a script-only check on the scripted model throws on failure, and in a local run it reports skipped without judging its condition; `renderRun()` shows the three labels; the loop line counts calls from recorded bridge replies.
- `check:playground-local-model`: a listing against the stub engine shows at least one "Script only" check.
- The examples' own runs in `pnpm test`.

## Docs to update

- The book plan's BK25 todo paragraph and its todo table.
- `apps/manual/README.md`, on what a local run shows.
- The testing chapter and its fact-check log.

## Risks and open questions

- Some listings depend on the script throughout, such as `04-scripted-model.ts` and `07-stop-step-cap.ts`, so every check in them may end up script-only. The reader then sees only skipped checks, and the loop line becomes the run's whole result. That outcome is honest, but such a listing may need a sentence saying so.
- The marking form changes a listing the book shows, so the chapter must explain it where `check()` first appears.
- A check judged "holds on any model" may still fail on a weak model now and then. The label then reads "Not held", which is correct, but the pull request should note how often it happened in the hand-run.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
