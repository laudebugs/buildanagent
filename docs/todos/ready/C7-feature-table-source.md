# C7: Make the feature table and its source agree again

| Field | Value |
| --- | --- |
| ID | `C7` |
| Status | `ready` |
| Plan | [SDK comparison §4](../../plans/sdk-comparison.md#4-todos) |
| Depends on | None |
| ADRs | None |
| Branch | `todo/C7-feature-table-source` |
| PR title | `fix(comparison): make the feature table and its source agree` |
| Size | S |
| PR | — |

**Dependency note:** The owner answers the first open question below before the work starts.

## Goal

Make it safe to update the feature table. `docs/comparison/feature-table.md` is meant to be generated from `scripts/comparison/feature-table.src.md`. Today the generator would delete rows from the published table, so every update edits both files by hand. The owner decided on 2026-12-31 that this mismatch gets a todo.

## Context

- `scripts/comparison/build-feature-table.py` reads the source, turns short tokens such as `{C§14}` into links, and overwrites the published table.
- **What differs, as of 2026-12-31.** We ran the generator in a copy of `main` at `28593777`. Its output differs from the published table in one sentence and four rows; everything else is the same, byte for byte.

  | Place | Published table | What the generator writes |
  | --- | --- | --- |
  | Sentence under the title | "Each cell links to the guide section, fact-check, research report or TypeScript gap report section" | The same without "research report" |
  | "Voice and realtime" | Present | Missing |
  | "A2A (agent-to-agent)" | Present | Missing |
  | "Cross-session state" and "Long-term memory" | Two rows | One older row, "Memory" |

- **Why.** Two pull requests on 2026-11-19 changed only the published table. #56 split the "Memory" row and added "research report" to the sentence, and #67 added the other two rows.
- **Why nobody noticed.** No script in `package.json` and no workflow runs the generator or compares the two files.
- **What the generator lacks.** Its tokens cover a guide's section, a whole fact-check page and a section of the gap report. They don't cover research reports or single sections of a fact-check. The four rows hold 17 links of the first kind and 5 of the second. The generator copies an ordinary Markdown link unchanged, so the source can hold these links without a new token.
- **The cost.** Later updates, such as #592 and #595, edited the published table by hand, and their changes to the voice and A2A rows never reached the source.
- `C6` adds a Strands column "through its generator". Running the generator today would delete the rows.

## Scope

**In scope:**

- The repair that the owner chooses, and a check or a deletion that keeps the files from drifting apart again.

**Out of scope** (name the todo that covers it):

- The Strands column (`C6`).
- The facts in the cells. The published table is the correct one.

## Target files

These depend on which of the three ways the owner chooses ([described below](#risks-and-open-questions)).

| File | Ways 1 and 2 | Way 3 |
| --- | --- | --- |
| `scripts/comparison/feature-table.src.md` | The sentence and the four rows | Deleted |
| `scripts/comparison/build-feature-table.py` | New tokens (way 2 only) | Deleted |
| `scripts/ci/feature-table.test.mjs` | (new) The check that the table is current | No change |
| `scripts/ci/markdown-links.mjs` and its test | No change | The exception for `.src.md` files removed |

## Steps

- [ ] Get the owner's answer to the first open question.
- [ ] Run the generator in a copy and compare again. List any difference that isn't in the table above.
- [ ] Make the repair without changing the published table.
- [ ] For ways 1 and 2, add the check: a test that copies the files the generator reads into a temporary folder, runs the generator there and compares its output with the published table. CI already runs every `scripts/ci/*.test.mjs`. See the test fail on a changed row before you restore the row.
- [ ] Say in the comparison plan how to edit the table from now on.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Ways 1 and 2: someone edits only the published table | The check fails and names the command to run |
| Ways 1 and 2: someone edits only the source | The check fails and names the command to run |
| Ways 1 and 2: a guide's heading changes, and a generated link with it | The check fails until the table is generated again |
| A cell holds braces that aren't a token, such as `/a2a/{assistant_id}` | The braces stay as written |

## Acceptance criteria

- [ ] The published table is the same, byte for byte, before and after the repair.
- [ ] Ways 1 and 2: the generator writes exactly the published table, and CI fails when it wouldn't.
- [ ] Way 3: no file mentions the generator or its source, except dated records and done todos.

## Tests

Ways 1 and 2: a test for each of the first three edge cases, in a temporary copy. Way 3: the link check's own tests, without the removed exception.

## Verification

```sh
python3 scripts/comparison/build-feature-table.py # ways 1 and 2 only
git diff --exit-code origin/main -- docs/comparison/feature-table.md
node --test scripts/ci/*.test.mjs
# way 3 only: must find nothing
git grep -n -e build-feature-table -e 'feature-table\.src' -- . ':!docs/todos/done' ':!docs/plans/reviews' ':!docs/todos/*/C7-*'
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

The [comparison plan](../../plans/sdk-comparison.md), `C6`'s goal, context and steps, and `S11`'s target files, if the generator goes away, and `AGENTS.md` if CI gains a check.

## Risks and open questions

**How should the two files be repaired?** The owner decides.

1. **Copy the rows into the source as they are, and add a CI check.** We tried the copy on 2026-12-31: with the sentence and the four rows pasted in, links included, the generator writes the published table byte for byte. The pasted rows keep their long links, so a renamed heading means fixing those by hand.
2. **Do the same, but teach the generator the missing links first.** Research reports and sections of a fact-check get short tokens too. The source then stays readable, and one place holds each address.
3. **Delete the source and the generator, and edit the published table directly.** One file can't disagree with itself. Every link is then written out in full by hand, including those of the Strands column. The link check still catches a broken one.

**Recommendation: way 2.** Every future edit happens in one readable file, and CI catches a forgotten step. Eight cells repeat one address of the voice report and seven repeat one of the A2A report, so tokens pay off at once.

**Should `C6` wait for this todo?** We recommend yes: add `C7` to its `Depends on`. Until the owner answers, `C6` carries a warning instead.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim C7`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish C7`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
