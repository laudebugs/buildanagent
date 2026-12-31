# X24: Raise Wrangler in the three sites and miniflare in our packages

| Field | Value |
| --- | --- |
| ID | `X24` |
| Status | `ready` |
| Plan | [CI §3b](../../plans/ci.md#3b-dependency-security-x2-added-2026-11-18) |
| Depends on | None |
| ADRs | [0053](../../decisions/0053-book-stack-and-deploy.md) |
| Branch | `todo/X24-raise-wrangler-and-miniflare` |
| PR title | `chore(deps): raise wrangler and miniflare past the ws alert` |
| Size | S (under 200 changed lines, without the lockfile) |
| PR | — |

**Dependency note:** start once a `wrangler` that is at least a week old brings a `miniflare` with `ws` 8.23.4 or later. No release does as of 2026-12-31: the latest `wrangler`, 4.177.0, brings the latest `miniflare`, 5.20261217.1, which pins `ws` 8.23.1. Four newer high advisories cover that version, and `ws` 8.23.4 is the first to fix them all.

## Goal

Raise the two parents that still bring a weak `ws`, and delete the overrides that stand in for the fix. In December 2026, overrides closed five high advisories. For the first, a fixed parent existed, but raising it would have changed more than an override does. For the other four, no parent release has the fix. The parents must still follow, and nothing raises these two by itself: `sdk-updates.yml` covers `verify/` only.

## Context

- [CI §3b](../../plans/ci.md#3b-dependency-security-x2-added-2026-11-18), step 2: when an override is allowed, and when it must go.
- `pnpm-workspace.yaml`, the `miniflare@…>ws` overrides: the alerts, and the `ws` that `miniflare` must pin.
- `wrangler` 4.160.1 is a pin of `apps/docs`, `apps/manual` and `apps/site`. It brings `miniflare` 5.20261110.1-beta, and it deploys all three sites.
- `miniflare` 5.20261103.0-beta is a pin of `packages/sdk`, `packages/harness` and `packages/agent-safety`, for their tests only.

## Scope

**In scope:**

- `wrangler` in the three sites, all on one version.
- `miniflare` in the three packages, all on one version.
- Deleting the overrides for `miniflare@5.20261103.0-beta` and `miniflare@5.20261110.1-beta`.

**Out of scope** (name the todo that covers it):

- `miniflare` in `verify/cloudflare-agents`, and its override for 5.20261217.1. The harness's weekly SDK update moves the pin. Whoever finishes that pull request rewrites or deletes the override, because the workflow can't edit `pnpm-workspace.yaml`.

## Target files

| File | Change |
| --- | --- |
| `apps/{docs,manual,site}/package.json` | The `wrangler` pin |
| `packages/{sdk,harness,agent-safety}/package.json` | The `miniflare` pin |
| `pnpm-workspace.yaml` | Delete the two overrides and correct the comment above them |
| `pnpm-lock.yaml` | Regenerated |
| `docs/plans/build-book.md`, `docs/plans/reviews/fact-check-build-book.md` | The Wrangler pin and what was checked again |

## Steps

- [ ] Pick the newest `wrangler` that is at least a week old and whose `miniflare` pins `ws` 8.23.4 or later. Use that same `miniflare` version in the packages. Read the release notes from 4.160.1 on.
- [ ] Raise the six pins, delete the two overrides and run `pnpm install`.
- [ ] Check in the lockfile that no `ws` below 8.23.4 is left under `miniflare`.
- [ ] Check again what the repository says about Wrangler 4.160.1: `git grep -n "4\.160\.1"` lists the places. The guard's comment on the config search and the shape of the preview URLs matter most, because the deploys depend on them.
- [ ] Run the verification below, then open the pull request, whose previews exercise `wrangler preview`.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The new Wrangler finds its config in another order | `guard-deploy.mjs` still refuses a second config |
| The new Wrangler prints preview URLs in another form | The preview comment still names the right addresses |
| The new miniflare needs a newer compatibility date | The packages' Workers tests pass with the date they set, or the change is explained |

## Acceptance criteria

- [ ] `pnpm audit --audit-level high` passes without the two overrides.
- [ ] Each site's preview for the pull request opens.
- [ ] The three packages' tests pass, with no test skipped that ran before.

## Tests

The existing ones: `apps/manual/scripts/book-deploy.test.mjs`, `apps/manual/scripts/guard-deploy.test.mjs` and the three packages' suites that run in miniflare. Add a case only where the new Wrangler behaves differently.

## Verification

```sh
pnpm audit --audit-level high
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

CI plan §3b and §4, and the book plan's pin table with its fact-check.

## Risks and open questions

A production deploy runs only after the merge, so the pull request can't show it. The previews use the same Wrangler and the same config, and `wrangler deploy --dry-run` checks the rest.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim X24`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish X24`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
