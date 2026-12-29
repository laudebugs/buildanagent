# Z4b4: Let the agent click, scroll and type ordinary text

| Field | Value |
| --- | --- |
| ID | `Z4b4` |
| Status | `ready` |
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

## Scope

**In scope:**

- Methods in the contract to click an element, scroll a page and type a text that isn't secret, each with its cases in the conformance suite and its place in the fake shell.
- The broker's checks before each one, as the owner settles below.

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

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Add the methods to the contract, then to the fake shell and the suite.
- [ ] Add the broker's checks.
- [ ] Add tests, TSDoc and the README. Add a changeset (`pnpm changeset`) once `Z4b5` has published the package.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A click that opens a site off the list | The agent is stopped, and the page's content is never returned |
| A click that needs an approval, without one | As the owner settles below |
| A click on "Pay now" | As the owner settles below |
| Ordinary text for a password field | As the owner settles below |
| An element that is gone since the snapshot | Nothing is clicked or typed, and the call fails |
| A click or a text for an element in a frame from a site off the list | As the owner settles below |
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

The owner decides each question below.

- **Before the start: which clicks need an approval?** A click can open a menu, and it can also place an order or delete an account. The page's own text says which, and that text can lie.
- **Before the start: may the agent type ordinary text into a password field?** The model would then see the text it types.
- **Before the start: may the agent act on an element inside a frame?** Since `Z4b3`, a snapshot names the site of every frame around an element, so a click can land on a site off the list. A: yes, if the frame's own site, the page and every frame around the element are on the profile's list. B: yes, on every listed page. C: never. Recommendation: A, because B lets the agent act on sites the app never listed, and C shuts out ordinary shops.

Names that neither a question nor a source above covers are proposals.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b4`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b4`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
