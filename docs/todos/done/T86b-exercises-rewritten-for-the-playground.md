# T86b: Rewrite the exercises of the other 18 chapters for the playground

| Field | Value |
| --- | --- |
| ID | `T86b` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T86a](../done/T86a-exercise-buttons-and-the-card.md) |
| Size | L |

## Goal

Make every exercise in the book something the reader can do in the playground. T86a ships the button, "Run locally", the exercise card and Chapter 3. T86b applies them to the other 18 chapters, so that, as the owner asked on 2026-11-28, "the readers [can] use the playground to do their exercises".

## Context

- [T86a](../done/T86a-exercise-buttons-and-the-card.md): the markup, the design and every count of the whole book, in its Context. T86b states only its own figures.
- The chapters' Exercises sections and their fact-check logs in `apps/manual/fact-checks/`.
- [BK21](../../plans/build-book.md#bk21-every-section-is-fact-checked-before-the-next-is-drafted-accepted) and [BK22](../../plans/build-book.md#bk22-lively-writing-varied-openings-distinct-analogies-and-illustrated-analogies-accepted): the section-by-section fact-check and the voice check.

## Scope

**In scope**

- Reword and split every exercise in the 18 other chapters: 56 exercises, of which 34 name a file and 22 name none. Long exercises split into labelled steps with a bold title, and a file exercise gets its button. "Run `pnpm test`" becomes "Press Run" and the clone-and-terminal route moves to one closing line, with the wording and its status as T86a sets them.
- "Run locally" for every exercise whose file has no playground bundle: the Node-only harnesses and `packages/gateway/examples/05-switch-or-stay.ts` (T86a's Context counts them). None is in Chapter 3.
- The three exercises that name a scratch file the reader creates (`zz-recall.ts`, `zz-fork-compact.ts`, `10-haiku-usage.ts`). Each names the existing example to copy, as T86a's Risks set out.
- Paper exercises keep their text and get only the bold title, and a split if they run long. They get no button.
- A list in the pull request of every exercise whose steps changed in meaning, not only in layout.

**Out of scope**

- Bundles for the Node-only harnesses, and any change to the mechanism (T86a).
- New exercises. T86b rewords existing ones.

## Tasks

- [x] For each chapter, in the outline's order: draft each exercise with `/anthropic-skills:writing`, run the file in the playground and in the harness, confirm each claim against the result, and write the fact-check rows before the next exercise.
- [x] Add the markup of T86a to each exercise item, and check that `check:book` accepts the chapter.
- [x] Record, for each chapter, the exercises left without a button and why (paper, no bundle, or a harness that runs only in Node).
- [x] Run the writing review on each chapter's changed copy and fix the findings.

## Acceptance criteria

- [x] Every exercise that names a runnable file has an "Edit & run" button, and every one that names a file with no bundle has "Run locally".
- [x] No step runs past 60 words (T86a's rule), and each exercise split into steps labels every step. A paper exercise keeps only its bold title.
- [x] No step of an exercise with an "Edit & run" button says "run `pnpm test`"; it says "Press Run", and the closing line carries the terminal route. An exercise with "Run locally" keeps its command, and a paper exercise has no run step.
- [x] `check:book`, `check` and `pnpm --filter @buildanagent/manual test` pass.
- [x] Each chapter's fact-check log has a row for every claim the rewording touched.

## Tests

The T86a plugin tests already cover the markup. Add a Vitest test that counts, per chapter, the exercises with a file path and a button, so a new exercise with an unmarked path fails the build.

## Docs to update

Each chapter's fact-check log; the chapter index if the exercise count changes.

## Risks and open questions

- **Size.** 56 exercises, each fact-checked and each run, make this the largest of the three playground todos. T86b stays one todo of size L because the work is one pass of the same edit across the chapters, and a split would repeat the setup and the review of that edit. The owner's one request ("a new todo") is already split into T86a and T86b by size, so that each can be reviewed as one pull request. If review of T86b drags, split it by part of the book and chain the pieces.
- **A reworded step can change what an exercise teaches.** A step that said "predict, then run" may lose its prediction when the reader runs it at once. Each step keeps the prediction first, and a chapter whose exercise cannot do that is listed for the owner.
- **Bundles lag.** If T82 or T83 leaves a harness unbundled, its exercises get "Run locally" for now and gain the button when the bundle lands; a build rule keeps the two lists in step.
- **Exercises that need a real model or a key.** None is known today, but if the reword finds one, it cannot run in the playground. That exercise gets no button and says so.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

- Four Sonnet agents reworded the 18 chapters' exercises in four groups of four or five chapters, one worktree each, and the branches merged into this one. Every exercise has its bold title on its own line, labelled steps, and a closing line that carries the terminal route. A paper exercise keeps its text under the bold title.
- The build puts 47 buttons in the 19 chapters. An exercise whose file imports `node:` modules or belongs to a Node-only harness gets "Run locally". The chapters' fact-check logs hold one row for each claim a rewording touched.
- A listing of a helper under `examples/lib/` no longer gets a button (the gateway chapter linked `lib/rates.ts`).
- The glossary pop-ups and `{checked=row-N}` markers count toward the 60-word limit, so a few steps split into shorter ones.
- The Vitest test of the Tests section is `test/exercise-paths.test.ts`: it reads each chapter's Exercises section and fails on a path in code that names an example the repository lacks, because a mistyped path would leave its exercise with no button and no error. The button itself comes from the plugin, so a count per chapter would only repeat the plugin tests.
- Review fixes: the counter for the 60-word rule now counts the text of separate elements as separate words (T86a's counter ran words together), nine chapter logs' tallies were brought up to date, and `agents-people-can-watch` 2 now runs in the terminal, because `13-computer-use-approval.ts` is replay-only and has no bundle.
- Reviews: the high review had 13 findings, the medium 8 and the low 8, each fixed or explained in its commit. Two Sonnet agents then ran the writing review on the 18 Exercises sections, and their fixes changed wording only.
