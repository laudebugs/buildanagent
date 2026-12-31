# Z4b8: Let the agent click, scroll and type, with a person's yes

| Field | Value |
| --- | --- |
| ID | `Z4b8` |
| Status | `done` |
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
- If the state of a tick box or a radio button has changed since the agent read it, nothing is clicked, and the agent looks again.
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
- A yes for one step still counts for exactly the same step when nothing happened, for example because the button was covered. If the element or its text changes, the person is asked again.
- Scrolling to an element in a frame off the list is allowed, because scrolling only looks.
- The broker remembers per session what the agent has read. Each snapshot names its session, and a session acts only on what it has read itself.
- The names `click`, `scroll`, `typeText`, `allowActions`, `withdrawActions`, `approval_required` and `person_required`.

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
| `packages/browser-boundary/src/shown-element.ts` | (new) The element that a question names |
| `packages/browser-boundary/src/errors.ts` | The new codes |
| `packages/browser-boundary/src/page-view.ts` | The rule's wording |
| `packages/browser-boundary/src/testing/conformance.ts` | Cases that run a shell behind the broker |
| `packages/browser-boundary/test/broker-actions.test.ts` | (new) Tests |
| `packages/browser-boundary/test/action-allowances.test.ts` | (new) A test of one rule that no broker call can show |

## Steps

- [x] Write the record of what a person has allowed, tests first.
- [x] Add the checks, one test for each that fails without it.
- [x] Add the cases behind the broker.
- [x] Correct the rule for reading after a cancel in the code, the README, the ADR and `Z4b7`.
- [x] Add TSDoc and the README. The package is still private, so it needs no changeset before `Z4b5`.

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
| A page that asks for a sign-in and also for a payment | `person_required` |
| A tick box, a radio button or a switch whose state has changed since the agent read it | `element_changed`. A yes for one step doesn't cover it either |
| An element that is gone, or has another role or name than the agent read | Nothing is clicked or typed, and the call fails |
| A click or a text for an element in a frame from a site off the list, or with one around it | Refused |
| An element that only another session has read | Nothing is clicked or typed, and the call fails |
| An element that changed, and only another session has read the change | `element_changed` |
| A snapshot that shows another name while a click waits or runs beside it | `element_changed` for the click |
| A yes for one step, after the session has read another element there | `allowActions()` throws `element_changed`, also when only a hidden secret is another |
| A yes for one step without a question that the broker remembers | `allowActions()` throws `element_not_found`, and the person is asked anew |
| A click that waits while the page loads anew | `element_not_found`, also when the shell reuses the `ref` |
| A snapshot that doesn't count and shows an element otherwise than before | `element_not_found` for this element |
| A question when the app can't give its secrets | `snapshot_not_cleaned`, and nothing is done |
| A click on a box after a handoff, on a page that came back, or on one from before the broker, until it loads anew | `element_not_usable`, because the agent wasn't shown the state |
| A page with more than 10,000 elements | The first 10,000 can be used. The agent reads that there are more, and that a later one can't be used |
| A page that changes its address during each snapshot | `element_not_found`, and the agent reads why |
| A session that acts after a handoff, a load or a restart without a new snapshot | `element_not_found` |
| A click whose page fails to load | The agent reads that the click was done and that the load failed |
| A text that the page answers with a payment form | The text stays, and the agent reads that Enter wasn't pressed |
| Any action while a handoff waits | Refused until the person answers (`Z4b7`) |
| An action on a cancelled page | `handoff_cancelled` |
| A click on an older readable page after a cancel | The page that it opens stays closed |

## Acceptance criteria

- [x] No click, scroll or text reaches a shell before the broker's checks pass.
- [x] No option turns the question off.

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

## Implementation Record

The agent can click, scroll and type ordinary text through `click()`, `scroll()` and `typeText()`. In `auth`, the broker refuses each click and each text until `allowActions()` has recorded a person's yes for the exact site.

**The order of the checks.** The broker checks the handoff lock and waits for earlier actions and fills in the profile. It has noted by then how the agent had read the element when it asked. Then it looks at the page and checks the list, every obstacle, the element with the state of a box, the sites of the frames and the yes. The shell gets the action right after that, and checks the page once more itself.

**Proposals by the builder, which the owner was not asked about:**

- The new codes are `element_not_found`, `element_changed`, `element_not_usable`, `password_field_refused`, `invalid_action` and `invalid_approval`. The error for `approval_required` lists in `sites` only the sites that lack a yes.
- A yes for one step is used up when nobody knows whether the step happened, and when a text is in but Enter was refused. A page that loads ends it.
- Such a yes holds for the element as the person saw it, with its role, its name and the state of a box. `approval_required` names that element in `element`, and the app passes it on in `only`. Every secret known by then is replaced in it.
- The broker remembers the real element of each question. It refuses the yes when that element has changed, also when only a hidden secret in the name is another. It remembers the newest 100 questions of all sessions, and one for each element and session. They end when a page loads in `auth`, with any `withdrawActions()` of the session, and at a restart. Without a remembered question, a yes for one step is refused.
- Without the app's secrets, nobody can be asked, so an action that lacks a yes fails with `snapshot_not_cleaned`.
- An action counts for the element as the agent had read it when it asked. If the session has read another one there since, nothing is done.
- On a page whose field contents are hidden, a click on a tick box, a radio button or a switch fails with `element_not_usable` until the page loads anew. That is so after a handoff, for a page that the browser brings back, and for one from before the broker. With `startsWithEmptyWindow`, only the handoff is left. A click on a box to which the shell gives no state fails too.
- After its own click on a box, the agent must look again before it clicks the box a second time, because the state is another one then.
- What a text field or a list holds is no state. An action goes ahead although it has changed.
- Scrolling to a box doesn't compare its state.
- `click()`, `typeText()`, `scroll()` and `snapshotAccessibility()` need a `sessionId` in both profiles. `fillPassword()` takes none, because it checks the field and the site of its form by itself.
- What the sessions have read ends for all of them when a page loads in the profile, whoever caused it. A new address without a load ends nothing.
- It also ends for all of them when a person takes the profile over, although the page may be the same afterwards. The person can have changed what a button stands for.
- It is never stored. After a restart, the agent reads the page again. An app can't record a yes for one step before that, so the person is asked again.
- A session ends with `withdrawActions()` without `sites`, which also forgets what it has read. When an app forgets the call, a page load still ends what was read. A yes for sites stays as long as the broker lives, also for a session that uses the same id again.
- The broker keeps up to 10,000 elements for each session, and up to 20 sessions for each profile. What was read longest ago is forgotten first. Of a longer snapshot, the first 10,000 count, and `isPartlyRemembered` is true.
- `click()` and `typeText()` pass on `hasLoadFailed` and `enterRefused` from the shell under the same names.
- `hasNewPage` is true after a load, and false when a page changes only its address.
- On a page without a site of its own, every action fails with `egress_host_blocked`. So does a scroll to an element in a frame without one, and in `auth` to one in a frame without `https`.
- A line break in a text never presses Enter, whatever the kind of field. A shell must guarantee that.

**Still open, for the owner.** Nothing is built for these:

- Should the agent see the states of boxes after a handoff? Today it reads none until the page loads anew, and a click on a box is refused. Seeing them would let it go on, but it would also learn what the person ticked.
- Should a yes for one step end at a handoff? Today it still counts for the same element once the agent has read the page again. The person can have changed what a button stands for.
- Should each question have a number that the yes must name? Today the broker keeps only the newest question about an element. If an app leaves an older one open that reads the same, for example because only a hidden secret has changed, a yes to it counts for the newer one. The README tells apps to close the older one.
- Should a question say which of several equal buttons is meant, for example the second "Delete"? The yes counts only for the one that the agent chose, but the person can't tell which one that is.
- How long may a name in a question be? There is no limit today, so a page can fill the question and the log with one name.
- Should other elements with a state be compared too, such as a menu entry with a tick or a button that stays pressed? Today only a tick box, a radio button and a switch are.

**Names that nobody has approved yet:** the error codes above, `sessionId`, `sites`, `only`, `targetRef`, `pressEnter`, `direction`, `element`, `isPartlyRemembered`, `hasNewPage`, `prevented`, `hasLoadFailed`, `holdsText`, `enterRefused` and `hasMoved`. The types are `AgentSnapshotOptions`, `ClickAction`, `TextAction`, `ScrollAction`, `ClickResult`, `TextResult`, `ScrollResult`, `ShownElement` with `role`, `name` and `state`, `ExactAction`, `ActionApproval` and `ActionWithdrawal`.

**Checks.** The first review broke 35 rules of the broker one at a time, and seven of these changes went unnoticed. Each of the seven now makes a test fail. Three cases of the suite run the new methods behind the broker.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b8`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b8`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
