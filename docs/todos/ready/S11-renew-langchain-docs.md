# S11: Renew our copy of LangChain's docs

| Field | Value |
| --- | --- |
| ID | `S11` |
| Status | `ready` |
| Plan | [SDK references §4](../../plans/sdk-references.md#langchain-a-newer-copy-of-the-docs-and-a-newer-claude-model-added-2026-12-31) |
| Depends on | None |
| ADRs | None |
| Branch | `todo/S11-renew-langchain-docs` |
| PR title | `docs(langchain): renew the copy of the docs and check it again` |
| Size | M without the copied pages and the results |
| PR | — |

## Goal

Check LangChain's docs as they are now, not as they were on 2026-11-17. Since then LangChain has changed 31 of the 44 pages we copied, so our reference judges outdated text. The owner decided on 2026-12-31 to renew it.

## Context

- [The reference's README](../../reference/langchain/README.md#upgrading-the-pinned-version): the steps for an upgrade. This todo does the part about the docs; the packages can stay at their pins.
- [The harness's README](../../../verify/langchain/README.md): what each script does and which results to commit.
- `verify/langchain/scripts/fetch-docs.mjs`: `COMMIT` pins `9d9747d` of `langchain-ai/docs`, and `LANGCHAIN` and `LANGGRAPH` list the 44 pages. The repository has no release tags, so the commit is the only version there is.
- **How old the copy is.** On 2026-12-31 their `main` was 1,031 commits ahead of ours. All 44 pages and the 97 snippets they import still existed under the same paths. Of these, 31 pages and 76 snippets had changed.
- **One known error.** Our copy recommends `streamEvents()` with `version: "v3"`, which LangChain has since deprecated. The live docs carry a notice ([update section](../../reference/langchain/fact-check.md#update-to-langchain1613-2026-12-31)).
- **Why it needs a pull request of its own.** The weekly SDK update can't follow a repository without tags, and the last one (#593) kept the old copy. A newer copy changes most counts in the reference and its fact-check.

## Scope

**In scope:**

- The pinned commit, the copied pages and the harness's results.
- Every count, finding and line number of ours that rests on the copy.

**Out of scope** (name the todo that covers it):

- Newer LangChain packages. The weekly SDK update raises them ([CI §3c](../../plans/ci.md#3c-weekly-sdk-updates-added-2026-11-19)).
- The move to Sonnet 5.6 (`S12`).
- The five sources of the manual that link to the old commit, unless the owner decides to move them (see the open questions).

## Target files

| File | Change |
| --- | --- |
| `verify/langchain/scripts/fetch-docs.mjs` | The new commit and its date, and the page lists if a page moved |
| `docs/reference/langchain/source/` | Written by `fetch-docs` |
| `verify/langchain/results/` | Written by `verify` |
| `docs/reference/langchain/{README,guide,fact-check}.md` | The commit, the counts, the findings and a dated update section |
| `README.md`, `docs/comparison/deep-comparison.md` | The counts they repeat |
| `docs/comparison/feature-table.md`, `scripts/comparison/feature-table.src.md` | The "Docs accuracy" row, in both files |
| `THIRD-PARTY-NOTICES.md` | The commit in the licence record of the copy |
| `docs/comparison/typescript-gaps.md` | Its sources name the old commit. Decide whether that is a dated record of what was compared; if so, leave it |
| `docs/guides/agent-sdk.md`, `.agents/skills/langchain/SKILL.md` | Any advice that rests on a changed page |
| `apps/manual/src/data/sources.json`, and the chapters that cite the five sources, with their logs in `apps/manual/fact-checks/` | Only if the owner decides to move the links: the new links, and each claim that rests on them checked against the new text |

## Steps

- [ ] Get the owner's answers to the open questions below.
- [ ] Choose the newest commit of `langchain-ai/docs` `main` on the day you start. Set `COMMIT` and the date beside it.
- [ ] Run `fetch-docs`. Read the diff of the copied pages, and look for pages that now belong in the lists.
- [ ] Run `verify`, and compare each result with the committed one, block by block.
- [ ] Decide for each new failure whether the docs, the package or our harness is wrong.
- [ ] Commit the results, with the paths rewritten to the `/home/runner/work/...` form of the committed ones. Leave `run-examples.json` out, unless you added an example: then commit only its entry. Then drop what is left with `git restore verify/langchain/results`. Commit before you run the verification below, because its `git restore` discards any change in that folder that isn't committed.
- [ ] Check F1 to F10 and M1 to M3 again. Correct the line numbers they cite, and mark a finding that LangChain has fixed as fixed.
- [ ] Update the texts, and search for the old counts and for `9d9747d`. Leave dated records as they are.
- [ ] Log each changed claim in a fact-check file under `docs/plans/reviews/`.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A listed page has moved or gone | `fetch-docs` points to the new path, or the README says why the page left |
| A page uses a name that only a newer release has | `triage:docs` counts it as ahead of the release, not as an error |
| An example needs a package we don't pin | It counts as a fragment or as skipped, with the reason |
| The results hold paths of the machine that ran them | The paths stay out of the commit ([harness README](../../../verify/langchain/README.md#transcripts-record-each-examples-run-for-the-books-replays)) |

## Acceptance criteria

- [ ] `_manifest.json`, `fetch-docs.mjs` and the README name the same commit.
- [ ] Every count in the target files matches the committed results.
- [ ] The fact-check has an update section that compares the old and the new copy.
- [ ] No current text of ours says that the copy dates from 2026-11-17.

## Tests

The harness's own tiers and its 13 examples. Add an example only if the new pages document a behaviour that none covers.

## Verification

```sh
git diff --exit-code HEAD -- verify/langchain/results # stop here if it fails: commit what you mean to keep
pnpm -C verify/langchain run fetch-docs
pnpm -C verify/langchain run verify
git restore verify/langchain/results/run-examples.json
node scripts/ci/results-drift.mjs
pnpm fact-check-logs
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
git restore verify/langchain/results
```

The drift check compares file paths, so it fails on a local `run-examples.json` although nothing is wrong. `git restore` puts the committed file back.

## Docs to update

The files above, and the plan's todo table.

## Risks and open questions

The owner decides both.

- **Should this wait for `S12`?** Both change the guide, the fact-check and the skill. We recommend doing `S12` first if its pull request is already open, because the counts are then checked once against the newer packages. Otherwise neither has to wait for the other.
- **Should the manual's sources move to the new commit?** Five sources in `apps/manual/src/data/sources.json` link to pages at `9d9747d`. We recommend leaving them: the links keep working, and they show the text that the chapters were checked against. Moving them means checking those chapters again.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim S11`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish S11`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
