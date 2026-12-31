# Z4b8: Let the agent click, scroll and type, with a person's yes

| Field | Value |
| --- | --- |
| ID | `Z4b8` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4b4 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4b8-let-the-agent-act-on-a-page` |
| PR title | `feat(browser-boundary): let the agent click, scroll and type ordinary text` |
| Size | L (over 400, already split from `Z4b4`) |
| PR | — |

**Dependency note:** `Z4b4` gives every shell the three methods that this broker calls.

## Goal

Let an agent act on a page without acting behind a person's back. The broker checks every click and every text before a shell gets it. In the signed-in profile it refuses the first action on a site until a person has allowed that site, so no app can forget to ask.

## Context

- `packages/browser-boundary/src/broker.ts` (from `Z4b2`): the check of every address.
- `packages/browser-boundary/src/page-view.ts` (from `Z4b7`): what the agent may read after a handoff.
- `packages/harness/src/session/sticky.ts`: a yes "for this session" covers only the same tool with the same input. So the broker remembers the site itself, and the tool that asks (`Z4b6`) takes the sites as its input.
- One window has one broker and can serve several sessions, so a yes belongs to a session.

**What the owner decided on 2026-12-29:**

- In the `auth` profile, the agent asks before its first action on a site, and the person can allow that site for the session. In `public`, it acts without a question.
- A step on a payment page always goes to the person. A payment page is every page that asks for payment details, and every page where one click places a paid order, also with a saved card.
- Typing ordinary text follows the same rule as clicking, and one yes covers both on that site.
- Ordinary text for a password field is always refused. The agent reads that it should use the password fill or hand the page over.
- The agent may act inside a frame only if the frame's own site, the page and every frame around the element are on the profile's list.
- If an element's role or name has changed since the agent read it, nothing is clicked, and the agent looks again.
- A click that wants a new window opens the page in the same window, in place of the current page.
- A download, a file picker, another app or a dialog box that a click sets off is stopped, and a box is answered with Cancel. The agent reads what happened, and can hand the page over.
- Enter after typing, choices from lists, tick boxes and radio buttons are in, under the same yes as clicks.
- Scrolling is looking: it needs no yes, and works on a payment page.
- A person can allow only the shown step, or the site for the session.
- A yes covers only the exact site, and not its subdomains.
- A yes for the session survives a restart of the program within the same session, from the signed log.
- When an element sits in a frame of another listed site, the page's and each frame's site need the yes, in one question that names them all.
- The agent may act on a plain sign-in page. A second code, a human check and a sign-in through another company always go to the person.
- After a cancel, only a call that opens an address opens a page for reading again. A click on an older readable page doesn't.
- The names `click`, `scroll`, `typeText`, `allowActions`, `withdrawActions`, `approval_required` and `person_required`.

**What the owner decided on 2026-12-31:**

- When the page has shortened a text, Enter isn't pressed. The agent looks at the page again first.
- After a failed load, the agent reads that the page didn't load, and has nothing to click.

## Scope

**In scope:**

- `click()`, `scroll()` and `typeText()` on the broker, with the checks before each one.
- `allowActions()`, which records a person's yes for one step or for the session, and `withdrawActions()`, which takes it back.
- The narrower rule for reading after a cancel, in every text that says it more broadly.

**Out of scope** (name the todo that covers it):

- How a tool learns whether the person allowed one step or the session (`Z4b9`).
- The tools that ask the person (`Z4b6`).

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/broker.ts` | The five methods |
| `packages/browser-boundary/src/page-actions.ts` | (new) The checks of one action |
| `packages/browser-boundary/src/action-allowances.ts` | (new) What a person has allowed, by session and site |
| `packages/browser-boundary/src/errors.ts` | The new codes |
| `packages/browser-boundary/src/page-view.ts` | The rule's wording |
| `packages/browser-boundary/src/testing/conformance.ts` | Cases that run a shell behind the broker |
| `packages/browser-boundary/test/broker-actions.test.ts` | (new) Tests |

## Steps

- [ ] Write the record of what a person has allowed, tests first.
- [ ] Add the checks, one test for each that fails without it.
- [ ] Add the cases behind the broker.
- [ ] Correct the rule for reading after a cancel in the code, the README, the ADR and `Z4b7`.
- [ ] Add TSDoc and the README. Add a changeset (`pnpm changeset`) once `Z4b5` has published the package.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A click that opens a site off the list | The agent reads that the click was done, and nothing of the page |
| The first action on a site in `auth`, without a person's yes | `approval_required` with the sites, and nothing reaches the shell |
| A yes of another session | It doesn't count |
| A yes for one step, used twice | The second use is refused |
| A click or a text on a page that asks for a payment, a second code, a human check or a sign-in through another company | `person_required`, also with a yes |
| Scrolling on such a page | It scrolls |
| Ordinary text for a password field | Refused. The agent reads that it should use the password fill or hand the page over |
| An element that is gone, or has another role or name than the agent read | Nothing is clicked or typed, and the call fails |
| A click or a text for an element in a frame from a site off the list, or with one around it | Refused |
| Any action while a handoff waits | Refused until the person answers (`Z4b7`) |
| An action on a cancelled page | `handoff_cancelled` |
| A click on an older readable page after a cancel | The page that it opens stays closed |

## Acceptance criteria

- [ ] No click, scroll or text reaches a shell before the broker's checks pass.
- [ ] No option turns the question off.

## Tests

At least 30 cases, all offline. Each check has a test that fails when the check is removed.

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

- `packages/browser-boundary/README.md`. It says plainly that an app can call `allowActions()` without asking anybody, and that the broker notices a payment only if the shell names it.
- [ADR 0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md): how a yes counts, and what always goes to the person.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

- The broker can't tell whether an app has really asked a person.
- Names that no source above covers are proposals.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b8`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b8`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
