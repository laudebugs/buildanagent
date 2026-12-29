# Z4b5: Publish the browser-boundary package to npm

| Field | Value |
| --- | --- |
| ID | `Z4b5` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4b1 |
| ADRs | [0066](../../decisions/0066-publish-browser-boundary-as-seventh-package.md) |
| Branch | `todo/Z4b5-publish-browser-boundary` |
| PR title | `feat(browser-boundary): publish the package as an alpha` |
| Size | S (under 200) |
| PR | — |

**Dependency note:** `Z4b1` built the package and left it private. The owner's steps on npm come before this merge.

## Goal

Publish `@buildanagent/browser-boundary` to npm as the seventh package of the fixed group, so that people can build a shell on it.

## Context

- [ADR 0066](../../decisions/0066-publish-browser-boundary-as-seventh-package.md): two pull requests, and the place in the group.
- [The Implementation Record of `Z4b1`](../done/Z4b1-browser-boundary-contract-and-fake-shell.md#the-owners-steps-on-npm): the owner's steps, in order and with exact values.
- [`L11`](../done/L11-bootstrap-and-release-protocol-harness-cli.md): how four packages joined the release before.

**What the owner decided on 2026-12-27:**

- The package publishes right away, in a second pull request after the steps on npm.
- The README warns that the contract will change until real shells exist.
- The docs list the package, and the landing page stays at six.

## Scope

**In scope:**

- Remove `private` from the package, and add it to every list of published packages.
- Write the new `release.yml` as a whole file for the owner. Sessions don't edit `.github/workflows`.
- Give the package what every published one ships: a docs topic whose pages become its guides, an `AGENTS.md` snippet and an API reference.
- Replace "Not on npm yet" in the README and on the docs' package page with the install command. Keep the warning about the contract.

**Out of scope** (name the todo that covers it):

- Any change to the contract (`Z4b2`, `Z4b3`, `Z4b4`, `Z4b7`).
- Every `npm` command that writes, which only the owner runs.

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/package.json` | No `private`, the docs entries in `files`, and `write-docs-index.mjs` in `prepack` |
| `packages/browser-boundary/README.md`, `docs/agents-snippet.md`, `docs/guides/` | The install command, the snippet and the guides |
| `.changeset/config.json`, `.changeset/README.md`, a new changeset | The seventh member |
| `scripts/ci/release-plan.mjs`, `packages-pack.test.mjs`, `release.test.mjs`, `changeset-gate.test.mjs`, `version-pr.test.mjs` | Seven packages, with this one last |
| `docs/plans/reviews/` | (new) The whole `release.yml`, for the owner |
| `apps/docs/` | The topic, the API reference, the changelog page and the versioning page |
| `AGENTS.md`, `README.md`, `docs/plans/ci.md`, `docs/plans/publish-and-docs.md` | Seven published packages |

## Steps

- [ ] Check with `npm view` that the owner's placeholder exists and is deprecated.
- [ ] Change the package, the lists and their tests.
- [ ] On a throwaway branch, run `pnpm changeset version`, and record that all seven reach one version.
- [ ] Write the `release.yml` document, and run the release tests against it.
- [ ] Write the docs, the guides and the snippet.
- [ ] Ask the owner to add `release.yml` to this branch, then the trusted publisher, and only then to merge.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The merge, with the package at 0.0.0 and the others at an alpha | The plan prints `publish=false`, because a changeset is pending |
| The upload of this package fails | The other six are already on npm, and a rerun publishes this one |
| `release.yml` still lists six packages | The release tests fail |

## Acceptance criteria

- [ ] All seven packages publish at one version, each with provenance.
- [ ] The landing page still names six packages.

## Tests

The release scripts' tests with seven packages, and the docs app's tests.

## Verification

```sh
pnpm build
pnpm check
pnpm check:todos
pnpm check:links
pnpm check:deps
pnpm check:unused
pnpm check:ids
pnpm typecheck
pnpm test
```

## Docs to update

- The files under Target files.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

No question for the owner is open.

A trusted publisher expires after 2 days without a publish. If it expires, the run fails after the other six are on npm. The owner then adds the publisher again and reruns the job.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b5`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b5`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
