# <ID>: <Title>

<!-- Copy to docs/todos/ready/<ID>-<kebab-slug>.md. One todo is one pull request, squash-merged into main. If it is bigger than one reviewable PR, split (Z1a, Z1b) and chain with "Depends on". Keep the section order; write "None" where a section does not apply. -->

| Field | Value |
| --- | --- |
| ID | `<ID>` |
| Status | `ready` |
| Plan | `[<plan name> §<section>](../../plans/<plan>.md#<anchor>)` (the first plan linked here is the todo's plan) |
| Depends on | None |
| ADRs | None |
| Branch | `todo/<id>-<slug>` |
| PR title | `<type>(<scope>): <summary>` |
| Size | S (under 200 changed lines) / M (200-400) / L (over 400: split before you start) |
| PR | — |

## Goal

One paragraph: what this todo delivers and why it matters now.

## Context

Links to research, ADRs, spikes, earlier PRs, and upstream sources to read first, each with one line on why it matters.

## Scope

**In scope:**

- …

**Out of scope** (name the todo that covers it):

- …

## Target files

| File | Change |
| --- | --- |
| `path/to/file` | (new) what it does |

## Steps

- [ ] Detailed enough that someone new to the repo can do them in order.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |

## Acceptance criteria

Observable and checkable. CI green is implied.

- [ ] …

## Tests

Which kinds, where, which fixtures, minimum case counts.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

Plans, ADR status, `AGENTS.md`, READMEs, package guides, roadmap.

## Risks and open questions

What could go wrong, what is unknown, and who decides.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim <ID>`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish <ID>`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
