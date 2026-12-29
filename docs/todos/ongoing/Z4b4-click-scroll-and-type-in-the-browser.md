# Z4b4: Let the agent click, scroll and type ordinary text

| Field | Value |
| --- | --- |
| ID | `Z4b4` |
| Status | `ongoing` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4b1, Z4b2, Z4b7 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4b4-click-scroll-and-type-in-the-browser` |
| PR title | `feat(browser-boundary): let the agent click, scroll and type ordinary text` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z4b1` supplies the contract, `Z4b2` the broker that decides which sites are open, and `Z4b7` the lock that refuses every action during a handoff.

## Goal

Let an agent act on a page. With the contract of `Z4b1` it can open a shop and read it, but it can't press "Add to cart" or fill in a search. This todo adds clicking, scrolling and typing ordinary text, with a person's approval wherever the owner asks for one.

## Context

- `packages/browser-boundary/src/adapter.ts` (from `Z4b1`): the contract, and `SnapshotNode.ref`, which names an element.
- `packages/browser-boundary/src/broker.ts` (from `Z4b2`): the check of every address.
- `packages/harness/src/permissions/`: the rules and approvals that a tool call passes today.

**What the owner decided on 2026-12-27:**

- Clicking, scrolling and typing ordinary text come in a todo of their own, because which clicks need an approval is a security design.

**What the owner decided on 2026-12-29:**

- In the `auth` profile, the agent asks before its first action on a site, and the person can allow that site for the session. In `public`, it acts without a question.
- A step on a payment page always goes to the person.
- Typing ordinary text follows the same rule as clicking, and one yes covers both on that site.
- Ordinary text for a password field is always refused. The agent reads that it should use the password fill or hand the page over.
- The agent may act inside a frame only if the frame's own site, the page and every frame around the element are on the profile's list.

## Scope

**In scope:**

- Methods in the contract to click an element, scroll a page and type a text that isn't secret, each with its cases in the conformance suite and its place in the fake shell.
- The broker's checks before each one, as the owner decided above.

**Out of scope** (name the todo that covers it):

- Passwords (`Z4b3`), the handoff (`Z4b7`) and uploads (`Z4c2`).
- The shells' own code (`Z5`, `Z6`).

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/adapter.ts` | The new methods and their types |
| `packages/browser-boundary/src/broker.ts` | The checks before each action |
| `packages/browser-boundary/src/testing/fake-shell.ts`, `src/testing/conformance.ts` | The fake's records, and a case or more for each method |
| `packages/browser-boundary/test/actions.test.ts` | (new) Tests |

## Steps

- [x] Get the owner's answers to the questions marked **before the start**.
- [ ] Add the methods to the contract, then to the fake shell and the suite.
- [ ] Add the broker's checks.
- [ ] Add tests, TSDoc and the README. Add a changeset (`pnpm changeset`) once `Z4b5` has published the package.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A click that opens a site off the list | The agent is stopped, and the page's content is never returned |
| The first action on a site in `auth`, without a person's yes | Refused, and nothing is clicked or typed |
| An action on a payment page | Refused, and the agent hands the page to the person |
| Ordinary text for a password field | Refused. The agent reads that it should use the password fill or hand the page over |
| An element that is gone since the snapshot | Nothing is clicked or typed, and the call fails |
| A click or a text for an element in a frame from a site off the list, or with one around it | Refused |
| Any action while a handoff waits | Refused until the person answers (`Z4b7`) |

## Acceptance criteria

- [ ] No click, scroll or text reaches a shell before the broker's checks pass.
- [ ] Every shell that passes the suite supports all three actions.

## Tests

At least 10 cases across the contract, the broker and broken fakes, all offline.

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

- `packages/browser-boundary/README.md`, which says that the contract can't click, scroll or type ordinary text.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner answered the three questions from before the start on 2026-12-29, under **Context**. The design's remaining choices are with the owner.

Names that neither a question nor a source above covers are proposals.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b4`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b4`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
