# Z4b9: Tell a tool how far a person's yes goes

| Field | Value |
| --- | --- |
| ID | `Z4b9` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | None |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4b9-tell-a-tool-how-far-a-yes-goes` |
| PR title | `feat(sdk): tell a tool what a person's approval covers` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z4b6` needs this todo, because its tool passes the person's choice on to the broker (`Z4b8`).

## Goal

Tell a running tool whether a person allowed only this call or more than that. A person can allow the agent one step on a site, or the site for the session. The harness knows which one it was, but the tool that records the answer doesn't.

## Context

- `packages/sdk/src/tools/types.ts`: `ToolContext`, which says nothing about an approval today.
- `packages/harness/src/session/approvals.ts`: `ResolveOptions.sticky`, which is `"run"`, `"session"` or left out.
- `packages/harness/src/session/sticky.ts`: an earlier yes that covers a later call.
- `Z4c2` asks for the approved card in the same place. Build one shape for both.

**What the owner decided on 2026-12-29:**

- A person can allow only the shown step, or the site for the session. A small addition to the SDK tells the tool which one was chosen.

## Scope

**In scope:**

- A field on `ToolContext`, set by the SDK for an approved call and by the harness for one that an earlier yes covers.

**Out of scope** (name the todo that covers it):

- The approved card for uploads (`Z4c2`).
- The tools that read the field (`Z4b6`).

## Target files

| File | Change |
| --- | --- |
| `packages/sdk/src/tools/types.ts` | The field |
| `packages/sdk/src/tools/pipeline.ts`, `packages/sdk/src/resume.ts` | Pass it to `execute` |
| `packages/harness/src/session/runner.ts` | Set it from the answer, also for an earlier yes |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Add the field, tests first, for a new answer, for an earlier yes and after a restart.
- [ ] Add TSDoc, the package guides and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A person allows this call only | `covers` is `"call"` |
| A person allows it for the run or the session | `covers` is `"run"` or `"session"` |
| A later call that an earlier yes covers | The same `covers` as the earlier yes, also after a restart |
| A call that a rule or a lease allowed | The field is left out, because no person was asked |
| A call that a classifier allowed | The field is left out |

## Acceptance criteria

- [ ] A tool never reads that a person said yes when none did.

## Tests

At least 8 cases across the SDK and the harness, all offline.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

- The SDK's and the harness's guides, where they describe `ToolContext`.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides the question below.

- **Before the start: name and shape.** Proposal: `ToolContext.approval?: { readonly covers: "call" | "run" | "session" }`, left out when no person was asked. `Z4c2` can later add the approved card to the same object. The other way is a plain text `ToolContext.approvedFor`, which is shorter and leaves no room for the card.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b9`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b9`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
