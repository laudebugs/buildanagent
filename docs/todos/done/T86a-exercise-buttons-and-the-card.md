# T86a: Let a reader open an exercise's file in the playground, and rewrite Chapter 3's exercises

| Field | Value |
| --- | --- |
| ID | `T86a` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T80b](../done/T80b-playground-editor.md), [T82](../done/T82-playground-more-sdks.md), [T83](../done/T83-playground-google-adk.md) |
| Size | M |

## Goal

Build the mechanism that turns an exercise into work done in the playground, and prove it on one chapter. On 2026-11-28 the owner asked for exactly this: "After this work is done, we'll go through all the exercises in the book, and where the exercises mention a listing, let's add a button to Edit & Run listing next to it (like an inline button within the line), and format those exercises to be in paragraphs if they are long so that they can be readable. In other words, we want the readers to be able to use the playground to do their exercises." The owner wrote "After this work is done", so this todo waits for the playground's last piece, the phone sheet (T84). T86a is the first half. [T86b](../ready/T86b-exercises-rewritten-for-the-playground.md) rewrites the other 18 chapters.

## Context

- The owner reviewed the design on 2026-11-28 (the "Manual playground designs" canvas, boards 6, 6b, 6c and 6d; the canvas is private, so this todo restates it). **Scope** below restates that design. A check on 2026-11-30 found three differences, settled as follows. The canvas has no board 6e, although the tray's choice (C with B's download) cites one, so board 6d's C and B are the design. Board 6b still draws the header from before #537, so the card sits under the current header. Board 6b also shows a ✓/→ progress checklist, "(yours)" tags, an "Edited: 2 changes" count, highlighted changed lines and a dimmed set of other exercises; the owner kept the card to what **Scope** lists, so those go to a follow-up. Board 6 labels four steps but not the first one, which only names the file to edit, so a step's label is optional and an exercise's first step may go without.
- The Exercises sections of `apps/manual/src/content/chapters/`. A count on 2026-11-28 found 59 exercises in 19 chapters, 3 or 4 in each:
  - 36 name an example file, and 23 name none (paper exercises, calculations and designs).
  - 9 cite a listing as `[[lst:…]]`, and each of those also names a file.
  - 24 run to 100 words or more, and 8 to 150 or more. Words are whitespace-separated tokens of the item's Markdown, list number included. The longest, Exercise 2 of `retrieval-and-long-term-memory.md`, has 228.
  - 24 of the 36 file exercises name a `verify/` example that runs in a browser. They name 25 files: AI SDK 13, OpenAI Agents 7, LangChain 2 and Google ADK 3. Approvals Exercise 1 names two, one OpenAI Agents file and one AI SDK file.
  - 9 name an example of a harness that runs only in Node: Claude Agent SDK (4), Cloudflare Agents (2), Pi (2) or Copilot (1).
  - 3 name an example of our own packages: `packages/sdk/examples/14-cascade-with-check.ts`, `packages/sdk/examples/15-decision-gate.ts` and `packages/gateway/examples/05-switch-or-stay.ts`. T79 bundles only `packages/sdk` examples, so the gateway file has no playground bundle.
  - 3 name a scratch file the reader creates, which exists nowhere in the repository. They are among the 23 that name no existing file: `zz-recall.ts` (`retrieval-and-long-term-memory.md`), `zz-fork-compact.ts` (`the-session-log-and-context.md`) and `10-haiku-usage.ts` (`talking-to-a-model.md`).
- [`remark-chapter-contract.ts`](../../../apps/manual/src/markdown/remark-chapter-contract.ts): the Exercises section must be a list and nothing else. New markup must live inside the list items.
- [T80a](../done/T80a-playground-panel.md) (the panel and its "Try it" caption button), [T80b](../done/T80b-playground-editor.md) (the editor), [T79](../done/T79-playground-runner.md) (the bundles and their manifest; T86a reaches it through T80b) and [BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open).
- [`tools.md`](../../../apps/manual/src/content/chapters/tools.md): the chapter this todo rewrites. Its three exercises cover three cases: one runnable file with a `[[lst:weather-run]]` reference (OpenAI Agents), one runnable file in Google ADK (T83), and one paper exercise. None is Node-only, none names our own packages and none names a scratch file, so a fixture chapter in the tests covers those cases. No other chapter that T86a rewrites has a Node-only exercise; T86b applies "Run locally" to the real ones.
- **Rewording is book content.** It follows the book's writing and fact-check rules ([BK21](../../plans/build-book.md#bk21-every-section-is-fact-checked-before-the-next-is-drafted-accepted), section by section). Each exercise is drafted with `/anthropic-skills:writing`, and every claim it makes about a file, a test, a transcript or an SDK is re-checked against its source before the next exercise starts. The check lands in the chapter's log in `apps/manual/fact-checks/`. A step that says what a check "will print" or which transcript line changes needs a run that shows it. The writing review with the chapter's voice check ([BK22](../../plans/build-book.md#bk22-lively-writing-varied-openings-distinct-analogies-and-illustrated-analogies-accepted)) comes last, as [AGENTS.md](../../../AGENTS.md#every-piece-of-copy-is-drafted-with-the-writing-skill-and-reviewed-once-the-code-is-done) sets it.

## Scope

**In scope**

- **The inline button.** "Edit & run" sits in the line, right after the file or listing it opens. It opens the playground on that file, editable, at the pin of the chapter's tab. A `[[lst:…]]` reference keeps its link and gains the button when the listing's file is runnable.
- **"Run locally" for Node-only files.** A file with no bundle (the Node-only harnesses Claude Agent SDK, Copilot, Cloudflare Agents and Pi, and the gateway example) gets "Run locally" in place of "Edit & run".
- **A tray for running an exercise on the reader's machine.** On 2026-11-29 the owner chose design C of board 6d, with design B's download for its third route ("we'll go with C, but for download zip, let's combine designs from B"; board 6e on the canvas "Manual playground designs"). Under any exercise that names a file sits a closed disclosure, "Run this exercise on your machine". A switch offers three routes, and the reader's pick is remembered in `localStorage` with a try/catch:
  - "I have a clone": the one command that runs the exercise's example, `pnpm --filter ./verify/<sdk> exec node scripts/run-examples.mjs examples --only <id>`, and how to restore the file with `git checkout`.
  - "Clone only this": a sparse clone of the harness and `scripts/`, an install filtered to the harness, and the same command.
  - "Download zip": a starter zip for the harness, built at deploy time from the files CI runs, then `pnpm install` and `pnpm run example <id>`.
  Every command comes from one generator, and CI runs each route on a fresh checkout, so a command the book prints has worked. Without JavaScript the disclosure lists the three routes one under another, with no Copy. Whether `pnpm install --filter` works on a sparse clone, and the starter's `example` script, are unknown until that CI step runs; a route that fails there is left out, not shown broken.
- **No button for paper exercises**, and none without JavaScript or before the playground's manifest loads. The exercise reads in full with no button, so a reader who never opens the playground loses nothing.
- **The paragraph split.** A long exercise splits into short paragraphs, one per step, each labelled in small caps (Predict, Run, Change, Answer), with the exercise's title in bold. No step runs past 60 words, and T86b applies the same rule.
- **The exercise card.** The playground opened from an exercise shows a collapsible card with the exercise's steps and a "Back to the exercise" link. The file is editable and has a "Reset file" button, which is the editor's Reset button from [T80b](../done/T80b-playground-editor.md) shown in the card. The results show the reader's own new checks beside the file's own.
- **The wording of "Run `pnpm test`".** It becomes "Press Run", and the clone-and-terminal route moves to one closing line. Board 6 of the canvas shows this wording, and the owner saw it on 2026-11-28. The exact words are a proposal, and each chapter's writing review settles them.
- **On a phone: moved to T84 (the owner's choice, 2026-11-30).** T86a ships without the phone sheet, so on a narrow screen the button does what "Try it" does today. [T84](../ready/T84-playground-phone-sheet.md) makes the exercise button open the sheet, where only the scripted model applies and the larger models read "On a computer".
- **Chapter 3, `tools.md`**, reworded and split as above.

**Out of scope**

- The other 18 chapters ([T86b](../ready/T86b-exercises-rewritten-for-the-playground.md)).
- Running a file that has no bundle. T86a and T86b do not add bundles for the Node-only harnesses or for `packages/gateway`; those exercises get "Run locally" and stay as they are. Of the 36 file exercises, 10 get only that: the 9 Node-only ones above and the gateway one, `05-switch-or-stay.ts`, until a todo adds gateway bundles. The other 26 get "Edit & run": the 24 for the AI SDK, OpenAI Agents, LangChain and Google ADK, and the 2 for `packages/sdk`.

## Tasks

- [x] Choose the markup, by the weighing in **Risks**, and record the choice in `apps/manual/README.md`.
- [x] Add the markup's plugin. It marks each button with the file's path and the pin of the chapter's tab, and checks each path against the bundle manifest and the no-bundle list (the Node-only files and the gateway example). A path that exists in the repository and is on neither list fails `check:book`. A path that exists nowhere in the repository, such as a scratch file the reader creates, gets no button and does not fail the build.
- [x] Render the button as an inline control that only shows once the manifest has loaded, and make it keyboard-reachable with an accessible name that includes the file's name.
- [x] Add "Run locally": show the command, copy it, and announce the copy to a screen reader.
- [x] Build the exercise card in the panel: the steps, "Back to the exercise", "Reset file", and the reader's new checks listed apart from the file's own.
- [x] Choose the markup for a labelled step that stays inside a list item, so the contract's "a list and nothing else" still holds. Style the small-caps labels in the book's tokens, in both themes.
- [x] Reword and split the three exercises of `tools.md`, one section at a time, with the fact-checks of **Rewording is book content** in Context.
- [x] Add Vitest tests for the plugin. They cover a button, no button, "Run locally", an existing path on neither list and a path that does not exist.
- [x] Add a Playwright check for the click, the card, Reset and "Back to the exercise".

## Acceptance criteria

- [x] In `tools.md`, the OpenAI Agents file and its `[[lst:weather-run]]` reference each have an "Edit & run" button that opens the playground on `02-function-tool.ts` at the chapter tab's pin, and the Google ADK file has one.
- [x] The paper exercise has no button.
- [x] With JavaScript off, and with the manifest request failing (the Playwright check covers both), the page shows no button and the exercises read in full.
- [x] A file that runs only in Node gets "Run locally", which shows and copies the tray's command for that example (`pnpm --filter ./verify/<sdk> exec node scripts/run-examples.mjs examples --only <id>`), so the check that runs the tray's routes covers it. A fixture chapter in the tests covers all four Node-only harnesses.
- [x] The button is reachable by keyboard and its accessible name includes the file's name. "Run locally" announces the copy to a screen reader.
- [x] In `tools.md`, each step runs to 60 words or fewer, the steps say "Press Run" in place of "run `pnpm test`", and one closing line carries the terminal route.
- [x] The exercise card appears when the playground opens from an exercise and not when it opens from the header, and "Back to the exercise" scrolls to the exercise and returns focus to the button.
- [x] A new `check()` the reader writes appears in the results beside the file's own checks, and "Reset file" restores the listing's source.
- [x] `check:book` passes. It fails for an exercise path that exists in the repository but is in neither the manifest nor the no-bundle list, and it passes for a path that exists nowhere, which gets no button.
- [x] Every claim in the reworded exercises has a row in `tools.md`'s fact-check log, and the writing review scores each exercise at or above the chapter's other sections.

## Tests

Vitest tests for the plugin; a Playwright check, `check:playground-exercises`, for the button, the card, Reset, the focus return and the no-JavaScript page; the existing `check:book`.

## Outcome

T86a shipped on 2026-11-30. These points differ from the plan above.

- **The editor opens on the whole file from an exercise.** An exercise asks for a `check()` or a script that sits outside any listing's lines, such as Chapter 3's first exercise, so the owner's rule of 2026-11-29 (only the listing's lines are editable) cannot hold there. The header's Playground and "Try it" still edit the listing's lines. The editor already described a whole-file listing, so it needed no change beyond a wider line range.
- **A check that fails stops the run.** The playground lists the checks that ran, with the failed one last and the summary "Stopped with an error". An exercise that writes a prediction as a `check()` therefore places it where its failure helps, and says so.
- **The counts changed on a recount (2026-11-30).** Of the 34 exercises that name an existing example file, 23 get "Edit & run" and 11 get "Run locally". Two playground-harness files get "Run locally" because their examples cannot run in a browser: `13-computer-use-approval.ts` (replay only) and `15-write-crash-idempotency.ts` (it imports a Node built-in). Any file with no bundle gets "Run locally", whatever its harness.
- **A build rule keeps the two in step.** A path under a bundled harness that no listing shows fails `check:book`, because the build bundles only the files its listings show. A replay-only example is the one exception.
- **The tray's routes come from `src/exercises/routes.ts`, and `check:exercise-routes` runs them.** Copilot's three routes failed on macOS, because its runner needs Linux's `unshare`, so `routes-omitted.json` leaves them out until a Linux run passes. No CI workflow runs the check yet; add one as a follow-up.
- **The phone sheet moved to T84** (the owner's choice), and the card keeps to what **Scope** lists. The progress ticks, the edit count, the highlighted lines and the dimmed other exercises of board 6b are a follow-up.
- **The starters ship no lockfile.** Only the harness's own packages are pinned, so a reader's install resolves their dependencies on that day, which the starter's README says. A `minimum-release-age` rule failed `pnpm install` for Pi, whose schema package has only recent releases. A lockfile built with each starter is the follow-up.
- **There is no opt-out directive yet.** The rule marks every first-mentioned path; write a path in a code block to avoid a button.

## Docs to update

`apps/manual/README.md` (the exercise markup, the button and the card); [BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) if the markup or the card changes what it says; the `tools.md` fact-check log.

## Risks and open questions

- **Markup: a directive or a rule.** The choice has two sides.
  - A text directive (for example, `:edit-run[path]`) is explicit. The author places each button, and the build fails on a path with no bundle. It costs new markup in 36 exercises and one more syntax for chapter authors to learn.
  - A rule over the paths already in the exercise items needs no new markup and cannot drift from the text. It also adds a button to every path it recognises, including one an exercise mentions only to warn the reader off, and the author has no opt-out unless we add one.
  - We propose the rule, limited to the first mention of each `examples/` file in an exercise item, with the directive as the opt-out and as the way to add a button the rule misses. The owner can overrule this before T86a starts, and T86b uses whichever T86a ships.
- **"Listing" or every example file.** The owner wrote "where the exercises mention a listing". An exercise usually names the listing's file rather than its `[[lst:…]]` reference, so the button goes on both. The rule is broader than the owner's words, and the owner can narrow it.
- **A phone may be read-only.** T84 lets the sheet run listings read-only if the editor does not work on a phone. The button still opens it there, and an exercise step that needs an edit says "On a computer" on a phone.
- **Scratch files.** Three exercises name a file the reader creates (see Context). Each gets no button on that file, and its reworded step says which existing example to copy. The three, re-read in the chapters: `zz-recall.ts` copies the `bm25` function from [[lst:bm25]], whose file is `verify/vercel-ai-sdk/examples/17-keyword-retrieval.ts`, so the step names that file; `zz-fork-compact.ts` copies the setup of `verify/pi/examples/06-compaction.ts`, a Node-only file that gets "Run locally"; and `10-haiku-usage.ts` copies `verify/vercel-ai-sdk/examples/10-streaming-usage.ts`, which gets "Edit & run". The panel edits an example in place, so for that last step "Reset file" replaces the clean-up. T86b rewords all three.
- **The gateway example has no bundle.** `packages/gateway/examples/05-switch-or-stay.ts` gets "Run locally" until a follow-up todo bundles `packages/gateway` examples. Propose that todo when T86a ships, and drop the "Run locally" for the file when it lands.
- **Exercises that need more than one file.** Some exercises touch `lib/check.ts` or read a `results/` transcript. In the playground the editable file is one example, and the transcript is the panel's result view. T86a lists any exercise this changes, and rewords it rather than leaving a step the reader cannot do.
- **A reader's `check()` against a scripted model.** An exercise that asks the reader to script the model differently needs the playground's scripted model to accept the edit. T80b's editor runs it, but the first reworded exercise is the first test.
- **The panel is not the harness.** The playground bundles an example with a stand-in for `lib/check.ts` (T79). The closing line ("to run it on your machine, clone the repository and run `pnpm --filter ./verify/<sdk> test`") must stay true for the reader who has no browser support.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
