# T90a: Add a script-only mark for checks, and show marked checks as skipped in a local run

| Field | Value |
| --- | --- |
| ID | `T90a` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-29 |
| Depends on | [T81d](../done/T81d-playground-local-model-for-more-sdks.md) |
| Size | M |

## Goal

A reader who runs a listing on the playground's default model, Qwen3 1.7B, sees a column of "Not held" checks even when the model did the job. T81a measured the gap. Qwen3 1.7B finished the agent loop in 94 of 95 runs, but only 30 of those 94 held every check the listing makes (manual bridge, in [`results.jsonl`](../../research/book/tool-calling-spike-run/results.jsonl)).

The checks mix two kinds of claim. Some hold on any model, such as "the model is offered the tool by name" in `05-order-status-tool.ts`. Others hold only because the script forces them, such as "the failed call comes back to the model as an error result" in the same file, whose script sends a bad argument on purpose. This todo adds a mark for the second kind and shows a marked check as "Script only" in a local run, proved on `05-order-status-tool.ts`. The owner also asked for one line about the loop, above the checks, and [T90b](../ongoing/T90b-playground-loop-line.md) adds it. [T90c](../ready/T90c-playground-script-only-checks-in-our-sdk.md), [T90d](../ready/T90d-playground-script-only-checks-in-the-ai-sdk.md) and [T90e](../ready/T90e-playground-script-only-checks-in-agents-and-langchain.md) mark the other examples. The owner chose this approach on 2026-11-29 from three options that a review proposed.

## Context

- [`apps/manual/src/playground/shims/local-frame.ts`](../../../apps/manual/src/playground/shims/local-frame.ts): the `check()` that reports without throwing in a local run, because only it can see the frame's model (`frameModel()`). It imports `frame-check.ts`, so the skip branch belongs here. All four stand-ins re-export it, since T81d and T81e.
- [`apps/manual/src/playground/shims/frame-check.ts`](../../../apps/manual/src/playground/shims/frame-check.ts): its `PlaygroundSink.check(ok, message)` type, and [`apps/manual/public/playground/frame.js`](../../../apps/manual/public/playground/frame.js), whose sink posts `{ type: "check", ok, message }` to the page. [`host.ts`](../../../apps/manual/src/playground/host.ts) rebuilds `PlaygroundCheck` from those two fields. All three must carry the kind.
- [`apps/manual/src/scripts/playground-dom.ts`](../../../apps/manual/src/scripts/playground-dom.ts): `renderRun()` counts every check as held or not held in its summary sentence, labels each check "Held", "Failed" or "Not held", and `renderModel()` adds a note, which T90a rewords to "Checks written for the scripted model's exact replies are marked Script only and skipped; the rest are judged".
- [`apps/manual/test/playground.test.ts`](../../../apps/manual/test/playground.test.ts): `COPIES` checks that `frame-check.ts`'s `check()` matches each harness's `lib/check.ts`. T90a adds a test that `local-frame.ts`'s `check()` takes the same arguments, since it is not a copy.
- [`packages/sdk/examples/lib/check.ts`](../../../packages/sdk/examples/lib/check.ts) and the other three harnesses' `lib/check.ts`: the Node `check()`. Our SDK's and the AI SDK's `check` regions are listings in [the testing chapter](../../../apps/manual/src/content/chapters/testing-offline-and-a-first-agent.md) (`#check-helper-ours`, `#check-helper`), with `book:note fail` and `book:note ok` anchors on the throw and the print, and the chapter's text describes what each line does.
- [`scripts/transcripts/events.ts`](../../../scripts/transcripts/events.ts): the Node transcript recorder reads each check from its `ok - ` line and records its message and its line number.
- [X16](../done/X16-live-run-flow-differences.md): it rewrote two capstones' order- and count-dependent checks so they hold on any model, the same move at a smaller scale.

## Scope

**In scope**

- A mark for a script-only check in the four harnesses' `lib/check.ts`, `frame-check.ts` and `local-frame.ts`, so the parity test keeps them identical. Only `local-frame.ts` skips a marked check; `frame-check.ts` runs only on the scripted model and judges it like any check. All four stand-ins already use `local-frame.ts`'s `check()`, since T81d and T81e. The two candidate forms are a sibling function, `checkScript(cond, msg)`, and an option, `check(cond, msg, { script: true })`.
- In Node, in the live run and in a playground run on the scripted model, a marked check behaves exactly like `check()`: it prints `ok - <msg>` and throws when it fails.
- In a local run, `local-frame.ts` does not judge a marked check. It prints `ok - <msg> # SKIP script only`, TAP's skip form, and reports the check to the page as skipped.
- The kind carried through `PlaygroundSink`, `frame.js`, `host.ts` and `PlaygroundCheck`. `renderRun()` shows a fourth label, "Script only", in muted text, and its summary counts skipped checks apart: "4 checks held, 3 script only".
- `renderModel()`'s note reworded to match.
- `05-order-status-tool.ts`'s checks marked, with the testing chapter's region, notes and text on `check()` updated.

**Out of scope** (and which todo covers it)

- The line on the loop above the checks: T90b.
- Marking the other examples: T90c (our SDK), T90d (the AI SDK) and T90e (OpenAI Agents and LangChain, whose stand-ins switch to `local-frame.ts`'s `check()` there).
- Example code outside a check that depends on the script, such as a read of `adapter.calls[1]` that throws when the model made fewer calls. Such a run still stops with `renderRun()`'s "Its code expects the scripted model's exact replies" message. T90c to T90e list the listings where it happens.
- Google ADK: T83 builds its playground, and its examples take the mark there.
- Treating marked checks differently in the live run: a later todo, if the owner wants one.
- Counting held checks in the T81a or T81f verdicts: the rule stays as the owner confirmed it.

## Tasks

- [x] Pick the marking form and record the choice and the reason in this file's Outcome. Weigh how the `check` region reads in the book, and whether the formatter wraps the option form onto several lines.
- [x] Add the mark to the four `lib/check.ts` files, `frame-check.ts` and `local-frame.ts`. Update `COPIES` to compare the new code, and add a test of `local-frame.ts`'s skip branch, which `COPIES` does not cover.
- [x] Carry the kind through `PlaygroundSink`, `frame.js` and `host.ts` to `PlaygroundCheck`, and render "Script only" and the separate count in `renderRun()`. `05-order-status-tool.ts` reaches the local model through `scripted()`, which `sdk-check.ts` turns into the local adapter in a local run.
- [x] Mark `05-order-status-tool.ts`'s script-only checks, rewriting any that can hold on any model without losing the lesson, and re-record its transcript.
- [x] Update the testing chapter's `check` regions, their `book:note` anchors and the text on `check()`, with fact-check rows in the chapter's log.
- [x] Run `05-order-status-tool.ts` on Qwen3 1.7B by hand five times, and record what the reader sees.

## Acceptance criteria

- [x] `pnpm test` passes in all four harnesses, with every check, marked ones included, still judged in Node.
- [x] A transcript changes only in its checks' messages and line numbers.
- [x] In the five hand-runs of `05-order-status-tool.ts`, every marked check reads "Script only", the summary counts them apart, and every unmarked check holds or is explained in the pull request.
- [x] On the scripted model, the playground shows every check of `05-order-status-tool.ts` as "Held", as today.
- [x] `check:playground`, `check:playground-local-model` and `check:book` pass.

## Tests

- Vitest in `apps/manual/test/`: a marked check on the scripted model throws on failure; in a local run it prints the skip line and reports skipped without judging its condition; `renderRun()` shows the four labels and counts skipped checks apart.
- `check:playground-local-model`: `05-order-status-tool.ts` against the stub engine shows at least one "Script only" check.
- The examples' own runs in `pnpm test`.

## Docs to update

- The book plan's BK25 todo paragraph and its todo table.
- `apps/manual/README.md`, on what a local run shows.
- The testing chapter and its fact-check log.

## Risks and open questions

- The mark changes a listing the book shows, so the testing chapter must explain it where `check()` first appears.
- A check left unmarked can still fail on a weak model, sometimes. The label then reads "Not held", which is correct.

## Outcome

**The form is an option, `check(cond, msg, { script: true })`.** Its type is `_mark?: { script: boolean }`, identical in the `lib/check.ts` of our SDK, the AI SDK, OpenAI Agents, LangChain and Google ADK (the last added when T83 merged, since the parity test compares it too) and in `frame-check.ts`, and `local-frame.ts` names it `mark`, since it reads it. The option beat a sibling function for two reasons. No example file needs an import change, where a sibling `checkScript` would have touched about 70 files across four harnesses. And when Biome wraps a call, it puts `{ script: true }` on a line of its own, so the message literal stays whole and the listing's `checkLine()` lookup still finds it. The type is `boolean`, not the literal `true`, because the book's code colouring read a literal `true` in a type position as a type. The leading underscore satisfies `noUnusedParameters`, since Node ignores the mark.

**In a local run, `local-frame.ts` skips a marked check.** It prints `ok - <message> # SKIP script only` and reports the check as skipped, through `frame.js`, `host.ts` and `PlaygroundCheck.skipped`. The results then show a muted "Script only" label and count those checks apart: "3 checks held, 7 script only". Node, the live run and a playground run on the scripted model judge a marked check like any other. All four stand-ins already took their `check()` from `local-frame.ts`, since T81d and T81e, so T90e's task of switching two of them is already done.

**`05-order-status-tool.ts` has ten checks.** Two hold on any model and are left: the tool is offered by name, and its Zod schema becomes a JSON Schema with a required string `orderId`. One was rewritten to hold on any model: "execute() ran, and only for valid calls" now checks that `execute()` ran at least once and that every id it ran with is a string, where it asserted the scripted run's single id. The first rewrite, "execute() ran only for valid calls", held even when `execute()` never ran, so the message now says both. Seven are marked: the failed call comes back as an error result, the error names the field by its JSON Pointer path, it repeats the arguments sent, it tells the model not to invent a result, the retry's result is ordinary, the function's text goes back, and three model calls in all. The recorded transcript changed only in that one message and in line numbers.

**Five hand-runs on the real Qwen3 1.7B matched, on the final build.** The runs were first made before the first review round and repeated on the book built from commit `1e9f4157`, which reworded the one check below and changed nothing else a reader sees. Both sets agreed. In the built book, in headed Chrome with WebGPU, each run of `05-order-status-tool.ts` read "Finished against Qwen3 1.7B on this device, in 2 model calls: 3 checks held, 7 script only." The three unmarked checks held and the seven marked ones read "Script only", in every run, with the model's answer "Order A-1 has been shipped." Our reading: the model sent a valid call at once, because the check "execute() ran, and only for valid calls" held in every run and now requires `execute()` to have run, and it never made the script's bad first call, so the seven skipped checks would have read Not held. The first set's first run took 61 seconds, mostly the 986 MB download, and the others about 5 seconds; the repeat took about 5 to 6 seconds a run, with the model cached. A memory sampler, a copy of the committed guard kept outside the repository, never stopped either set. The sampler read 53% free memory at the start of the first set, with a lowest reading of 36%, and 55% at the start of the repeat, with a lowest of 32%.

**Checks.** The manual's Vitest tests (1,175) and script tests (184) pass, as do `check:book`, `check:unused`, `pnpm check`, both typechecks and the `verify/` harnesses' tests. `check:playground` runs 58 examples, and `check:playground-local-model`, run with `--channel chrome`, passes 12 of 12 scenarios, including a new one for 05. One test in `packages/sdk` fails on this Mac and on `main` alike: `docs-check.test.ts` expects an environment without macOS's `__CF_USER_TEXT_ENCODING`, which CI's runners do not have. The prose is in the testing chapter, its two fact-check logs and the README.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
