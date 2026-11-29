# X16: Let the SDK update check follow what pnpm rewrites across the shared lockfile

| Field | Value |
| --- | --- |
| ID | `X16` |
| Status | `done` |
| Plan | [CI §3c](../../plans/ci.md#3c-weekly-sdk-updates-added-2026-11-19) |
| Round / milestone | Round X (CI) |
| Depends on | X1 |
| Size | M (a few hours) |

## Goal

`sdk-updates.yml` opened no pull request for four of its six harness updates in run 46292612232 (2026-11-29). Each `open-pr` job failed in `sdk-updates.mjs check`, which refused the lockfile, though pnpm had written it honestly. pnpm rewrites peer suffixes of other importers, writes long suffixes as hashes, and moves plain dependencies of shared snapshots under the same key. The check compared suffix text and forbade any change to an existing snapshot, so it refused those rewrites. This todo makes the check compare what each importer installs and keeps the rule it exists for: an update may change only its harness's pins and what pnpm derives from them.

## Context

- [CI §3c](../../plans/ci.md#3c-weekly-sdk-updates-added-2026-11-19): the check's rules and why the patch can't be trusted.
- `scripts/ci/sdk-updates.mjs` `lockfileProblems` and `scripts/ci/sdk-updates.test.mjs`.
- Run 46292612232's failed logs (`gh run view 46292612232 --log-failed`) and its `update-<harness>` artifacts, which hold each update's patch.
- pnpm 10.34.9's `createPeerDepGraphHash`, which hashes a peer suffix longer than 1000 characters.

## Scope

**In scope**

- Replace the suffix comparison with a walk of main's snapshots and the update's, side by side, from each importer other than the updated harness.
- Keep every refusal the tests cover, and add tests for the 2026-11-29 rewrites and for tampered variants of them.
- Dry-run the check against the six patches of run 46292612232.
- Update CI §3c and the fact-check log.

**Out of scope** (and which todo covers it)

- Applying the SDK updates themselves: the follow-up pull request that bumps every harness.
- `.github/workflows/sdk-updates.yml`, which needs no change.

## Tasks

- [x] Reproduce the four failures offline from the run's patches.
- [x] Rewrite the importer and snapshot rules in `lockfileProblems` as a side-by-side walk.
- [x] Update the existing tests whose messages changed, and add the new ones.
- [x] Dry-run all six patches, and the 2026-11-23 patch, with the new check.
- [x] Update CI §3c and log the new claims in `docs/plans/reviews/fact-check-ci.md`.

## Acceptance criteria

- [x] `node --test scripts/ci/*.test.mjs` passes.
- [x] The six patches of run 46292612232 pass `sdk-updates.mjs check`; the old check refuses four.
- [x] A tampered patch that hides a version change behind a new peer hash, moves another harness's dependency outside the updated harness's resolution, rewrites a package's integrity or adds a package to a workspace tool is refused.

## Tests

`scripts/ci/sdk-updates.test.mjs`: the describe block "lockfileProblems on what pnpm rewrites across the workspace" holds the honest 2026-11-29 shape, thirteen tampered variants and the registry check of a peer's release. The earlier blocks keep every refusal they had, with messages updated for the walk.

## Docs to update

CI plan §3c, its todo table, and `docs/plans/reviews/fact-check-ci.md`.

## Risks and open questions

A workspace tool's optional peer may now move to a newer release that no bump names, if the updated harness resolves it and the peer's declared range admits it. A tampered patch chooses that resolution, so the check asks the registry whether the release has the lockfile's integrity, isn't deprecated and is at least seven days old. Within those limits a tampered patch could still pick any release in the range, so a compromised release of a shared package such as `undici`, older than a week, would get in; it would get into a hand update the same way.

## Definition of done

- [x] Claimed: the first commit created this file in `ongoing/` (Status `ongoing`); the todo never sat in `ready/`, because it was written when the work started
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
