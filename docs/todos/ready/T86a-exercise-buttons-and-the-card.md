# T86a: Let a reader open an exercise's file in the playground, and rewrite Chapter 3's exercises

| Field | Value |
| --- | --- |
| ID | `T86a` |
| Status | `ready` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T80b](T80b-playground-editor.md), [T82](T82-playground-more-sdks.md), [T83](T83-playground-google-adk.md) |
| Size | M |

## Goal

Build the mechanism that turns an exercise into work done in the playground, and prove it on one chapter. On 2026-11-28 the owner asked for exactly this: "After this work is done, we'll go through all the exercises in the book, and where the exercises mention a listing, let's add a button to Edit & Run listing next to it (like an inline button within the line), and format those exercises to be in paragraphs if they are long so that they can be readable. In other words, we want the readers to be able to use the playground to do their exercises." This todo is the first half. [T86b](T86b-exercises-rewritten-for-the-playground.md) rewrites the other 18 chapters.

## Context

- The owner reviewed the design on 2026-11-28 (the "Manual playground designs" canvas, boards 6, 6b and 6c; the canvas is private, so this todo restates it). **Scope** below restates that design.
- The Exercises sections of `apps/manual/src/content/chapters/`. A count on 2026-11-28 found 59 exercises in 19 chapters, 3 or 4 in each:
  - 36 name an example file, and 23 name none (paper exercises, calculations and designs).
  - 9 cite a listing as `[[lst:…]]`, and each of those also names a file.
  - 24 run to 100 words or more, and 8 to 150 or more; the longest has 228.
  - 24 of the 36 file exercises name a `verify/` example that runs in a browser: the AI SDK (13), OpenAI Agents (7), LangChain (2) or Google ADK (3).
  - 9 name an example of a harness that runs only in Node: Claude Agent SDK (4), Cloudflare Agents (2), Pi (2) or Copilot (1).
  - 3 name an example of our own packages: `packages/sdk/examples/14-cascade-with-check.ts`, `packages/sdk/examples/15-decision-gate.ts` and `packages/gateway/examples/05-switch-or-stay.ts`.
- [`remark-chapter-contract.ts`](../../../apps/manual/src/markdown/remark-chapter-contract.ts): the Exercises section must be a list and nothing else. New markup must live inside the list items.
- [T80a](T80a-playground-panel.md) (the panel and its "Try it" caption button), [T80b](T80b-playground-editor.md) (the editor), [T79](T79-playground-runner.md) (the bundles and their manifest) and [BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open).
- [`tools.md`](../../../apps/manual/src/content/chapters/tools.md): the chapter this todo rewrites. Its three exercises cover every case: one runnable file with a `[[lst:weather-run]]` reference (OpenAI Agents), one file in Google ADK (T83), and one paper exercise.

## Scope

**In scope**

- **The inline button.** "Edit & run" sits in the line, right after the file or listing it opens. It opens the playground on that file, editable, at the pin of the chapter's tab. A `[[lst:…]]` reference keeps its link and gains the button when the listing's file is runnable.
- **"Run locally" for Node-only files.** A file that runs only in Node (Claude Agent SDK, Copilot, Cloudflare Agents, Pi) gets "Run locally" in place of "Edit & run". It shows the command `pnpm --filter ./verify/<sdk> test` and copies it.
- **No button for paper exercises**, and none without JavaScript or before the playground's manifest loads. The exercise reads in full with no button, so a reader who never opens the playground loses nothing.
- **The paragraph split.** A long exercise splits into short paragraphs, one per step, each labelled in small caps (Predict, Run, Change, Answer), with the exercise's title in bold.
- **The exercise card.** The playground opened from an exercise shows a collapsible card with the exercise's steps and a "Back to the exercise" link. The file is editable and has a "Reset file" button. The results show the reader's own new checks beside the file's own.
- **The wording of "Run `pnpm test`".** It becomes "Press Run", and the clone-and-terminal route moves to one closing line.
- **Chapter 3, `tools.md`**, reworded and split as above.

**Out of scope**

- The other 18 chapters ([T86b](T86b-exercises-rewritten-for-the-playground.md)).
- Running a file that has no bundle. T86a and T86b do not add bundles for the Node-only harnesses; those exercises get "Run locally" and stay as they are. Of the 36 file exercises, 9 can only get that (the Node-only ones above). The 24 for the AI SDK, OpenAI Agents, LangChain and Google ADK wait on T82 and T83, and the 3 for our own packages run on T79's bundles.

## Tasks

- [ ] Choose the markup, by the weighing in **Risks**, and record the choice in `apps/manual/README.md`.
- [ ] Add the markup's plugin. It marks each button with the file's path and the pin of the chapter's tab, and checks the path against the bundle manifest and the Node-only list, so a path that is neither fails `check:book`.
- [ ] Render the button as an inline control that only shows once the manifest has loaded, and make it keyboard-reachable with an accessible name that includes the file's name.
- [ ] Add "Run locally": show the command, copy it, and announce the copy to a screen reader.
- [ ] Build the exercise card in the panel: the steps, "Back to the exercise", "Reset file", and the reader's new checks listed apart from the file's own.
- [ ] Choose the markup for a labelled step that stays inside a list item, so the contract's "a list and nothing else" still holds. Style the small-caps labels in the book's tokens, in both themes.
- [ ] Reword and split the three exercises of `tools.md`, one section at a time, with the fact-checks of **Rewording** below.
- [ ] Add Vitest tests for the plugin (button, no button, "Run locally", unknown path) and a Playwright check for the click, the card, Reset and "Back to the exercise".

## Rewording

Rewording an exercise is book content. It follows the book's writing and fact-check rules ([BK21](../../plans/build-book.md), section by section): each exercise is drafted with `/anthropic-skills:writing`, then every claim it makes about a file, a test, a transcript or an SDK is re-checked against its source before the next exercise starts. The check lands in `apps/manual/fact-checks/`, in the chapter's log. A step that says what a check "will print" or which transcript line changes needs a run that shows it. The writing review with the chapter's voice check ([BK22](../../plans/build-book.md)) comes last, as [AGENTS.md](../../../AGENTS.md#every-piece-of-copy-is-drafted-with-the-writing-skill-and-reviewed-once-the-code-is-done) sets it.

## Acceptance criteria

- [ ] In `tools.md`, the OpenAI Agents file and its `[[lst:weather-run]]` reference each have an "Edit & run" button that opens the playground on `02-function-tool.ts` at the chapter tab's pin, and the Google ADK file has one once T83 has bundled it.
- [ ] The paper exercise has no button.
- [ ] With JavaScript off, and with the manifest request failing, the page shows no button and the exercises read in full.
- [ ] A file that runs only in Node gets "Run locally", which shows and copies `pnpm --filter ./verify/<sdk> test`. A fixture chapter in the tests covers all four Node-only harnesses.
- [ ] The exercise card appears when the playground opens from an exercise and not when it opens from the header, and "Back to the exercise" scrolls to the exercise and returns focus to the button.
- [ ] A new `check()` the reader writes appears in the results beside the file's own checks, and "Reset file" restores the listing's source.
- [ ] `check:book` passes, and fails for an exercise path that is in neither the manifest nor the Node-only list.
- [ ] Every claim in the reworded exercises has a row in `tools.md`'s fact-check log, and the writing review scores each exercise at or above the chapter's other sections.

## Tests

Vitest tests for the plugin; a Playwright check, `check:playground-exercises`, for the button, the card, Reset, the focus return and the no-JavaScript page; the existing `check:book`.

## Docs to update

`apps/manual/README.md` (the exercise markup, the button and the card); [BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) if the markup or the card changes what it says; the `tools.md` fact-check log.

## Risks and open questions

- **Markup: a directive or a rule.** The choice has two sides.
  - A text directive (for example, `:edit-run[path]`) is explicit. The author places each button, and the build fails on a path with no bundle. It costs new markup in 36 exercises and one more syntax for chapter authors to learn.
  - A rule over the paths already in the exercise items needs no new markup and cannot drift from the text. It also adds a button to every path it recognises, including one an exercise mentions only to warn the reader off, and the author has no opt-out unless we add one.
  - We propose the rule, limited to the first mention of each `examples/` file in an exercise item, with the directive as the opt-out and as the way to add a button the rule misses. The owner can overrule this before T86a starts, and T86b uses whichever T86a ships.
- **Exercises that need more than one file.** Some exercises touch `lib/check.ts` or read a `results/` transcript. In the playground the editable file is one example, and the transcript is the panel's result view. T86a lists any exercise this changes, and rewords it rather than leaving a step the reader cannot do.
- **A reader's `check()` against a scripted model.** An exercise that asks the reader to script the model differently needs the playground's scripted model to accept the edit. T80b's editor runs it, but the first reworded exercise is the first test.
- **The panel is not the harness.** The playground bundles an example with a stand-in for `lib/check.ts` (T79). The closing line ("to run it on your machine, clone the repository and run `pnpm --filter ./verify/<sdk> test`") must stay true for the reader who has no browser support.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
