# X23: Add Electron to the weekly update job

| Field | Value |
| --- | --- |
| ID | `X23` |
| Status | `ready` |
| Plan | [CI §3c](../../plans/ci.md#3c-weekly-sdk-updates-added-2026-11-19) |
| Depends on | None |
| ADRs | None |
| Branch | `todo/X23-weekly-electron-updates` |
| PR title | `ci: update the Electron pin weekly` |
| Size | M (200-400) |
| PR | — |

## Goal

Let the weekly job propose newer Electron releases too. A CI job tests the check runner in real Electron, but nothing raises its pin: Dependabot proposes only security fixes, and `sdk-updates.yml` covers `verify/` only. Without this todo, the tests keep running in an old Electron while the apps of our users move on.

## Context

- [CI §3i](../../plans/ci.md#3i-the-check-runner-is-tested-in-a-real-electron-app-added-2026-12-27): the job that runs the tests, and the pin in the root's `devDependencies`.
- [CI §3c](../../plans/ci.md#3c-weekly-sdk-updates-added-2026-11-19): how the weekly job plans, checks and opens an update, and why the job that runs new releases gets no write access.
- `scripts/ci/sdk-updates.mjs`: `plan`, `apply` and `check` know only `verify/<harness>`. `check` lets the root importer change nothing but peers, so it refuses a new Electron today.

**What the owner decided on 2026-12-27:** a small todo adds Electron to the weekly update job.

## Scope

**In scope:**

- Planning an Electron release that is at least seven days old, as for the other pins ([AGENTS.md](../../../AGENTS.md#coding-standards), "Versions").
- Opening its pull request the way §3c describes: a checked patch, a commit that GitHub signs, and a person's review.
- A check that allows only the Electron pin and the lockfile lines that the update needs.

**Out of scope** (name the todo that covers it):

- The other packages in the root's `devDependencies`. No todo covers them.
- Making the Electron job a required check. The owner sets that in GitHub.

## Target files

| File | Change |
| --- | --- |
| `scripts/ci/sdk-updates.mjs` | Plan, apply and check the Electron pin |
| `scripts/ci/sdk-updates.test.mjs` | Tests |
| `.github/workflows/sdk-updates.yml` | Steps that assume a `verify/` harness |
| `docs/plans/ci.md` | §3c and §3i |

## Steps

- [ ] Get the owner's answers to the questions below.
- [ ] Plan the Electron pin from the root `package.json`.
- [ ] Teach `apply` and `check` that pin, and keep every other line of the root `package.json` as it is on `main`.
- [ ] Adapt the workflow's steps, and keep write access away from the job that runs the new release.
- [ ] Add the tests, and update §3c and §3i.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The newest release is less than seven days old | The plan takes the newest one that is old enough, or none |
| The newest release is a prerelease | The plan skips it, because the pin is stable |
| The patch also changes a script or another pin in the root `package.json` | `check` refuses it |
| No newer release | No pull request |
| Electron's plan fails, for example on a registry error | The harnesses' updates still open |

## Acceptance criteria

- [ ] With a newer release that is old enough, a run opens one pull request that changes only the Electron pin and the lockfile.
- [ ] CI's Electron job runs on that pull request.
- [ ] The updates of the `verify/` harnesses work as before.

## Tests

Offline cases in `scripts/ci/sdk-updates.test.mjs`, one for each edge case above, against its fake registry. The tests there that read the workflow must still pass.

## Verification

```sh
node --test scripts/ci/sdk-updates.test.mjs
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

CI plan §3c, §3i and §4, and `docs/plans/reviews/fact-check-ci.md`.

## Risks and open questions

The owner decides each question below before the start.

- **Does the job take a new major version by itself?** Electron 46 could change how an app starts as plain Node, and the harness README names Electron 45. A: the job proposes it like any other release. B: the job stays on the pinned major, and a person moves to the next one.
- **What may an Electron update change in the lockfile?** The root holds the tools that CI and the release run, so `check` holds it to stricter rules than a harness. A new Electron can bring new versions of its own dependencies, or new packages. A: `check` allows them when only Electron uses them. B: `check` allows only Electron's own version, and a person makes any other update by hand.
- **Where do the tests run first?** A: only in CI's Electron job, on the open pull request. B: in the weekly job too, so that the pull request's description already gives the result, as it does for a harness.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim X23`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish X23`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
