# T86b: Rewrite the exercises of the other 18 chapters for the playground

| Field | Value |
| --- | --- |
| ID | `T86b` |
| Status | `ready` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T86a](T86a-exercise-buttons-and-the-card.md) |
| Size | L |

## Goal

Make every exercise in the book something the reader can do in the playground. T86a ships the button, "Run locally", the exercise card and Chapter 3. This todo applies them to the other 18 chapters, so that, as the owner asked on 2026-11-28, "the readers [can] use the playground to do their exercises".

## Context

- [T86a](T86a-exercise-buttons-and-the-card.md): the markup, the design and the counts (59 exercises in 19 chapters; 36 name an example file, 24 of those for harnesses that run in a browser and 9 for Node-only ones; 8 run to 150 words or more).
- The chapters' Exercises sections and their fact-check logs in `apps/manual/fact-checks/`.
- [BK21 and BK22](../../plans/build-book.md): the section-by-section fact-check and the voice check.

## Scope

**In scope**

- Reword and split every exercise in the 18 other chapters: 56 exercises, of which 34 name a file and 22 name none. Long exercises split into labelled steps with a bold title; a file exercise gets its button; "Run `pnpm test`" becomes "Press Run"; the clone-and-terminal route moves to one closing line.
- "Run locally" for the 9 Node-only exercises, none of which is in Chapter 3.
- Paper exercises keep their text and get only the bold title, and a split if they run long. They get no button.
- A list in the pull request of every exercise whose steps changed in meaning, not only in layout.

**Out of scope**

- Bundles for the Node-only harnesses, and any change to the mechanism (T86a).
- New exercises. This todo rewords existing ones.

## Tasks

- [ ] For each chapter, in the outline's order: draft each exercise with `/anthropic-skills:writing`, run the file in the playground and in the harness, confirm each claim against the result, and write the fact-check rows before the next exercise.
- [ ] Add the markup of T86a to each exercise item, and check that `check:book` accepts the chapter.
- [ ] Record, for each chapter, the exercises left without a button and why (paper, no bundle, or a harness that runs only in Node).
- [ ] Run the writing review on each chapter's changed copy and fix the findings.

## Acceptance criteria

- [ ] Every exercise that names a runnable file has an "Edit & run" button, and every one that names a Node-only file has "Run locally".
- [ ] No step runs past 60 words, and each step has its label.
- [ ] No exercise says "run `pnpm test`" in its steps; the closing line carries the terminal route.
- [ ] `check:book`, `check` and `pnpm --filter @buildanagent/manual test` pass.
- [ ] Each chapter's fact-check log has a row for every claim the rewording touched.

## Tests

The T86a plugin tests already cover the markup. Add a Vitest test that counts, per chapter, the exercises with a file path and a button, so a new exercise with an unmarked path fails the build.

## Docs to update

Each chapter's fact-check log; the chapter index if the exercise count changes.

## Risks and open questions

- **Size.** 56 exercises, each fact-checked and each run, make this the largest of the three playground todos. If review drags, split it by part of the book and chain the pieces; the owner asked for two todos, so it ships as one until that happens.
- **A reworded step can change what an exercise teaches.** A step that said "predict, then run" may lose its prediction when the reader runs it at once. Each step keeps the prediction first, and a chapter whose exercise cannot do that is listed for the owner.
- **Bundles lag.** If T82 or T83 leaves a harness unbundled, its exercises get "Run locally" for now and gain the button when the bundle lands; a build rule keeps the two lists in step.
- **Exercises that need a real model or a key.** None is known today, but if the reword finds one, it cannot run in the playground. It gets no button and says so.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
