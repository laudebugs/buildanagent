# S12: Move our LangChain examples and snippets to Sonnet 5.6

| Field | Value |
| --- | --- |
| ID | `S12` |
| Status | `ready` |
| Plan | [SDK references §4](../../plans/sdk-references.md#langchain-a-newer-copy-of-the-docs-and-a-newer-claude-model-added-2026-12-31) |
| Depends on | None |
| ADRs | None |
| Branch | `deps/sdk-langchain` (the weekly update's own branch) |
| PR title | `chore(deps): update LangChain to <version>` |
| Size | S without the lockfile and the results |
| PR | — |

**Dependency note:** The weekly SDK update triggers this todo. Start it when `sdk-updates.yml` opens a pull request that raises `@langchain/anthropic` to 1.6.11 or later, and do the work in that pull request. Version 1.6.11 came out on 2026-12-22, so the scheduled run of 2027-01-04 is the first that can bring it.

## Goal

Name a current Claude model in our LangChain texts. They name `claude-sonnet-4-6` only because our pinned LangChain can't get a typed result from Sonnet 5.6 with a plain schema. The next update removes that reason. The owner decided on 2026-12-31 to move to `claude-sonnet-5-6` in that update.

## Context

- [Finding F10](../../reference/langchain/fact-check.md): with our pin, `@langchain/anthropic` 1.6.10, a plain `responseFormat` forces a tool call on Sonnet 5.6. Anthropic's docs say that the model rejects such a call. From 1.6.11 on, LangChain's profile of the model lists native structured output, so LangChain should send Anthropic's own output format.
- `verify/langchain/examples/13-claude-schema-request.ts` records both requests offline. Its checks for Sonnet 5.6 expect the forced call, so **it fails on purpose at this update**.
- The update job still opens the pull request when the harness's `verify` fails, and reports the failure in the description ([CI §3c](../../plans/ci.md#3c-weekly-sdk-updates-added-2026-11-19)).
- **Why this isn't part of `S11`.** This work has to land with the package update, because the example fails without it and the snippets would be wrong before it. `S11` renews the docs in a pull request of its own and waits for no release.

## Scope

**In scope:**

- The model in our LangChain snippets, and the advice around them.
- Example 13 and F10, which describe the old behaviour.

**Out of scope** (name the todo that covers it):

- The rest of the update's review, which every weekly pull request gets ([CI §3c](../../plans/ci.md#3c-weekly-sdk-updates-added-2026-11-19)).
- The copied pages under `docs/reference/langchain/source/`, which are LangChain's text (`S11`).

## Target files

| File | Change |
| --- | --- |
| `.agents/skills/langchain/SKILL.md` | The setup's model and its comment, and the gotchas on typed results and on retired models |
| `docs/reference/langchain/guide.md` | The model in §2 and §3, the reason given in §2, and the gotcha in §7 |
| `docs/reference/langchain/fact-check.md` | F10 and the update section |
| `verify/langchain/examples/13-claude-schema-request.ts` | The checks for Sonnet 5.6, and the header |
| `verify/langchain/results/run-examples.json` | Example 13's entry, which the update job commits as failed |
| `verify/langchain/README.md` | The section on the Claude request example |
| `docs/plans/reviews/` | A fact-check file for the update, with a row for each changed claim |

## Steps

- [ ] Get the owner's answer to the open question below.
- [ ] Claim the todo on the update's branch.
- [ ] Run example 13 and confirm that it fails for Sonnet 5.6 because the request changed as F10 predicts. Stop and report any other failure.
- [ ] Read the installed profiles again. List the Claude models for which a plain schema still forces a tool call.
- [ ] Change the example's checks for Sonnet 5.6: a plain schema now sends an output format, no tool and no `tool_choice`. Keep the checks for Sonnet 5.5 if its request is unchanged.
- [ ] Run `verify`, then commit only example 13's entry in `run-examples.json`, with its path rewritten to the `/home/runner/work/...` form of the other entries. Then drop what is left with `git restore verify/langchain/results`. Commit before you run the verification below, because its `git restore` discards any change in that folder that isn't committed. The harness's README says to restore the whole file, but then the entry would stay failed and CI's drift check would fail.
- [ ] Move the snippets to `claude-sonnet-5-6`. Check on Anthropic's model page that the model is still served.
- [ ] Rewrite the texts that explain why we stayed on Sonnet 4.6, and say from which version the plain schema works.
- [ ] Log each changed claim in the update's fact-check file under `docs/plans/reviews/`.
- [ ] Search for `claude-sonnet-4-6` outside `source/` and dated records, and account for each match.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The update brings `@langchain/anthropic` 1.6.10 or older | The snippets stay on Sonnet 4.6, and this todo stays in `ready/` |
| A reader has an older `@langchain/anthropic` | The skill and the guide name 1.6.11 as the minimum, and `providerStrategy()` as the way without it |
| Sonnet 5.5 still gets a forced call | The gotcha stays, for the models it still concerns |

## Acceptance criteria

- [ ] The skill's setup and the guide's snippets name `claude-sonnet-5-6`.
- [ ] Example 13 passes, its committed result says so, and its checks show that a plain schema forces no tool call on Sonnet 5.6.
- [ ] F10 says what changed and in which version.

## Tests

Example 13. The other examples use LangChain's `fakeModel()` and name no Claude model.

## Verification

```sh
git diff --exit-code HEAD -- verify/langchain/results # stop here if it fails: commit what you mean to keep
pnpm -C verify/langchain run verify
git restore verify/langchain/results/run-examples.json
node scripts/ci/results-drift.mjs
# must print true: the committed entry of example 13 has passed
git show HEAD:verify/langchain/results/run-examples.json |
  jq -e '.[] | select(.id == "13-claude-schema-request") | .outcome == "ran" and .exit == 0'
pnpm fact-check-logs
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
git restore verify/langchain/results
```

The drift check compares file paths, so it fails on a local `run-examples.json` although nothing is wrong. `git restore` puts the committed file back, and the `jq` line then checks the entry that the drift check no longer tests.

## Docs to update

The files above, and the plan's todo table.

## Risks and open questions

- **Our proof stays offline.** Example 13 shows what LangChain sends. That Sonnet 5.6 accepts it rests on Anthropic's docs.
- **Should example 13 keep its Sonnet 4.6 case?** The owner decides. The example already tests Sonnet 5.6. It uses Sonnet 4.6 for a different question: what LangChain sends when an older model has manual extended thinking. We recommend keeping that one case, because F10 and the guide still make that claim, and replacing the model would leave it untested.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim S12`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish S12`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
