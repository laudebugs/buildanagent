# Z4b4: Let a shell click, scroll and type ordinary text

| Field | Value |
| --- | --- |
| ID | `Z4b4` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4b1, Z4b2, Z4b7 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4b4-click-scroll-and-type-in-the-browser` |
| PR title | `feat(browser-boundary): let shells click, scroll and type ordinary text` |
| Size | L (over 400, split on 2026-12-29: the broker's part is `Z4b8`) |
| PR | — |

**Dependency note:** `Z4b1` supplies the contract, `Z4b2` the snapshot it reads, and `Z4b7` the obstacles that stop an action.

## Goal

Give every browser shell one way to act on a page. With the contract of `Z4b1`, a shell can open a shop and read it, but it can't press "Add to cart" or fill in a search. This todo adds three methods to the contract, the fake shell and the conformance suite. `Z4b8` then lets an agent use them through the broker.

## Context

- `packages/browser-boundary/src/adapter.ts` (from `Z4b1`): the contract, and `SnapshotNode.ref`, which names an element.
- `packages/browser-boundary/src/testing/` (from `Z4b1`): the fake shell and the suite.

**What the owner decided on 2026-12-27:**

- Clicking, scrolling and typing ordinary text come in a todo of their own, because which clicks need an approval is a security design.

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
- If the state of a tick box or a radio button has changed since the agent read it, nothing is clicked, and the agent looks again.
- When a page hides a tick box or a radio button, the shell clicks the box's own label, if that label is visible and belongs to that box.

**What the owner decided on 2026-12-30:**

- A snapshot names every obstacle on the page, not only the strictest.
- An empty new window that never gets an address is closed and reported to the agent. The shown page stays.

**What the owner decided on 2026-12-31:**

- Downloads, message boxes and opening other apps are always stopped, unless the person sets them off.
- When a page asks for several things, the order is: sign-in, sign-in through another company, second code, human check, payment.
- A sign-in counts as done although a payment is still open.
- When the page has shortened a text, Enter isn't pressed. The agent looks at the page again first.
- A shell doesn't wait before Enter for a payment form that appears late. The docs name that gap.
- After a failed load, the agent reads that the page didn't load, and has nothing to click.
- A transparent tick box over a drawn one is clicked directly.
- After a restart, the window shows no address when the signed request holds none. This replaces the decision of 2026-12-28 in `Z4b7`.
- When the agent hands over a sign-in without an address that is gone, and another company's sign-in is there, the handoff is refused.
- These names stay: `clickElement`, `enterText`, `scrollPage`, `obstacles` and `expectedValue`, and in the tests `transparentBoxes`, `loadsSlowly` and the frame's `onClick`.

## Scope

**In scope:**

- `clickElement()`, `scrollPage()` and `enterText()` in the contract, each with its cases in the suite and its place in the fake shell.
- What a snapshot says about tick boxes, radio buttons and the choices of a list.
- Every obstacle of a page in `navigate()` and in a snapshot, with a number for each step, and a handoff that says which obstacle it is about.

**Out of scope** (name the todo that covers it):

- The broker's checks and a person's yes (`Z4b8`).
- Passwords (`Z4b3`), the handoff (`Z4b7`) and uploads (`Z4c2`).
- The shells' own code (`Z5`, `Z6`).
- Other keys, shortcuts, hovering, dragging, and double and right clicks. No todo plans them.

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/adapter.ts` | The three methods, their types, and the additions to the snapshot |
| `packages/browser-boundary/src/broker.ts`, `src/handoff.ts` | The list of obstacles, their numbers, and the choice for a handoff |
| `packages/browser-boundary/src/testing/fake-shell.ts` | The three methods, and what a page does when it is clicked |
| `packages/browser-boundary/src/testing/suite.ts` | (new) What the files with cases share |
| `packages/browser-boundary/src/testing/action-cases.ts` | (new) The list of the cases for the three methods |
| `packages/browser-boundary/src/testing/action-steps.ts` | (new) What these cases share |
| `packages/browser-boundary/src/testing/shared-cases.ts`, `click-cases.ts`, `text-cases.ts`, `scroll-cases.ts` | (new) The cases by method |
| `packages/browser-boundary/src/testing/conformance.ts` | The new cases in the list |
| `packages/browser-boundary/test/actions.test.ts` | (new) The fake shell's own tests, and broken shells that the new cases must catch |

## Steps

- [x] Get the owner's answers to the questions marked **before the start**.
- [x] Add the methods to the contract, then to the fake shell and the suite, tests first.
- [x] Break the shell once for each case, and see the case fail.
- [x] Add TSDoc and the README. The package is still private, so it needs no changeset before `Z4b5`.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A click on a link, also one that wants a new window | The page opens in the same window, and is reported before the call resolves |
| An element that is gone, or that has another role or name now | Nothing happens, and the answer says why |
| An element on another site, or in other frames than expected | Nothing happens |
| An obstacle on the page that the call names in `refuseAt` | Nothing happens |
| A disabled element, or one that another element covers | Nothing happens |
| Ordinary text for a password field | Nothing is typed |
| A page that cuts the text or writes it another way | The text stays, Enter isn't pressed, and the answer says that the field holds something else |
| A click that sets off a download, a dialog box, a file picker or another app | It is stopped, and the answer names it |
| An element, an obstacle or a cover that changed after the snapshot | Nothing is clicked or typed |
| A page with two obstacles, of which one stops the action | Nothing is clicked or typed |
| A page with several obstacles | `navigate()` and each snapshot name them all, and each step has its own number |
| A handoff on a page with several obstacles | It is about one, which the request and the window name, and the check judges only that one |
| A box that the page has ticked since the agent read it | Nothing is clicked |
| A hidden box with a visible label of its own | The label is clicked, and the box is ticked |
| A hidden box without such a label, or beside another box's label | Nothing is clicked |
| A transparent box that gets the click at its place | The box is clicked directly |
| A page that answers a text with a payment form | The text stays, Enter isn't pressed, and the answer says why |
| A click whose page fails to load | The answer says that the click is done and that the load failed |
| A snapshot after a failed load | It names the address that failed, says so, and lists nothing |
| A person says "finished" on a page that failed to load | The result is `unknown` |
| A handoff of a step without an address that is gone | It is refused, also when another step of the same kind is there |
| A restart, and a signed request without an address | The window shows no address |
| A signal that aborts | The call rejects, and nothing of it follows later |

## Acceptance criteria

- [x] Every shell that passes the suite supports all three actions.
- [x] Each new case fails for a shell that breaks its rule.

## Tests

At least 30 cases in the suite, and a broken shell for each kind of mistake, all offline.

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
- [ADR 0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md): what a shell does when it acts on a page.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

- A shell must check and act in one step. The suite moves a page during a call, but can't prove that a real shell leaves no gap.
- Names that no source above covers are proposals.

## Implementation Record

A shell can now click, scroll and type ordinary text through `clickElement()`, `scrollPage()` and `enterText()`. The fake shell does all three, and the suite tests them. No agent can use them before `Z4b8`.

**How an action runs.** The caller names the element's `ref`, the role and the name that the agent read, the state of a tick box, the sites, and the obstacles that stop the action. The shell compares the element and its sites with the page in one step with the action, and the obstacles and covers as late as it can. `isDone: false` with a reason means that nothing was clicked, typed or pressed. A rejection means that nobody knows, and nothing of the call may follow after it.

**Several obstacles on one page.** The owner decided that a snapshot names them all, the order, and that a sign-in counts as done although a payment is still open. The owner also decided that a step without an address isn't replaced by another company's sign-in, and that a restart shows no address that the request doesn't hold. The rest is the builder's proposal:

- The broker lists them in one order, whatever order the shell gives: `login`, `oauth`, `mfa`, `captcha`, `payment`. The steps of a sign-in come first, because signing in often changes the rest of the page. A human check comes after them, because it is often a part of their form. A payment is last.
- Two obstacles of one kind both count when they open different addresses, such as the sign-ins through two companies. Each step has its own number.
- A handoff is about one obstacle. Without more, it is the first one that may be handed over in the profile, so in `public` it is the `captcha`. A tool can name another one in `obstacle`. The signed request and the window name only that one.
- When the person says "finished", only the obstacle that was handed over is judged. A sign-in is confirmed although a payment remains, and a human check although a sign-in remains. A sign-in still needs that the page asks for no other sign-in step and no human check. The next snapshot names what is left, and the agent can hand it over then.

**Proposals by the builder, which the owner was not asked about:**

- An obstacle without a step's number hands over the first one without a number. When each obstacle of the kind has a number, the handoff is refused, because each can be another step than the one that the agent read.
- After a restart, the broker still looks at the page once when the signed request holds no address. It only learns the page's address for a later cancel.
- The five reasons are `element_gone`, `element_changed`, `site_changed`, `obstacle` and `not_usable`. When several hold, a shell gives any of them.
- `prevented` lists what the shell stopped: `download`, `dialog`, `file_picker`, `other_app` or `new_window`. `dialog` covers everything that the browser itself shows and that waits for an answer: a question for a permission, the print window, a passkey or its own payment sheet too.
- A shell stops a file picker at all times too, like a download or a dialog box.
- An empty new window that gets its address later stays hidden, and the address opens in place of the shown page.
- A box is hidden when a click at its place doesn't reach it.
- A shell clicks no link inside a hidden box's label.
- Once an event of a click has reached the page, the shell never answers that nothing was clicked. If the page changes after the press, the call rejects.
- The element's role and name may be worked out in a step of their own before the click, by the same rules as in a snapshot, because some browsers offer them only that way.
- The state of a switch is compared as that of a tick box is.
- When a click is out and its page fails to load, the answer is `isDone: true` with `hasLoadFailed: true`.
- Everything is checked again between a text and Enter. If something differs, the text stays, Enter isn't pressed, and `enterRefused` gives the reason.
- `refuseAt` is compared with every obstacle that the page has now, also with one that came after the snapshot.
- An element that the page uses for another row by now, with the same role and name, passes.
- The value of a tick box, a radio button or a switch is `true`, `false` or `mixed`. The choices of a list follow it as elements with the role `option`, for a list of the browser's own also while it is closed.
- A password field stays marked after a button such as "Show password" has turned it into an ordinary field, because the next snapshot would otherwise show the password.
- When a page cuts an ordinary text or writes it another way, the text stays, and `holdsText` is false. No Enter follows then, not only after a shortened text, and `enterRefused` is `element_changed`. A password is different: the shell empties its field.
- A failed load is reported as `loaded` for the address that failed, before the call ends. The snapshot has `hasLoadFailed`, the same name as in the answer to a click, and the broker drops any element or obstacle in it.
- Scrolling to a disabled or covered element works.
- `movesDuringFill` and `movesDuringFillTo` are now `movesDuringCall` and `movesDuringCallTo`.

**Still open, for the owner.** The review of 2026-12-31 found these. Nothing was changed for them:

- Two steps without a number look the same, for example two sign-ins with an `http` address. A handoff can then be about the other one. Should it be refused, should the addresses be compared, or is it enough to document this?
- A tool that names only the kind of an obstacle is refused when that obstacle has a number, even if it is the only one of its kind. Should it be handed over then?
- After a cancelled handoff, a page that fails to load stays closed. The agent reads that a person cancelled, and not that the page didn't load. Should it read about the failed load?
- On a page that failed to load, `handOver()` says that the page asks for nothing that only a person can do. Should it say that the page didn't load?
- After a restart, the broker looks at the page only when the signed request holds no address, and before the window tells the person. Should it look after every restart and tell the person first, or not look at all?
- Enter isn't pressed after any change of the text. The owner's answer names only a shortened text. Should the rule cover every change?
- When the person says "finished" on a page that didn't load, the result is `unknown`. Is that right?
- A failed load is reported as an ordinary `loaded`, and the broker drops what a shell lists for that page. Is that right?
- The names in the table below.

**Names that nobody has approved yet.** The owner approved the broker's names in the ninety-eighth round, and those listed under 2026-12-31. No question has named these:

| Where | Names |
| --- | --- |
| What a call names | `expected`, `refuseAt`, `pressEnter`, `direction` with `up` and `down` |
| Obstacles | `obstacle` with `kind` and `stepNumber` for `handOver()` |
| What an answer holds | `isDone`, `reason`, `prevented`, `hasLoadFailed` (also in a snapshot), `holdsText`, `enterRefused`, `hasMoved` |
| Reasons | `element_gone`, `element_changed`, `site_changed`, `obstacle`, `not_usable` |
| Stopped effects | `download`, `dialog`, `file_picker`, `other_app`, `new_window` |
| Types and lists | `ElementTarget`, `ElementClick`, `TextEntry`, `WindowScroll`, `PageScroll`, `ActionRefused`, `ActionRefusal`, `ActionDone`, `ClickDone`, `TextEntryDone`, `ScrollDone`, `PreventedEffect`, `ACTION_REFUSALS`, `PREVENTED_EFFECTS` |
| `FakePage` | `choices`, `onClick`, `onEnter`, `onInput`, `unusable` with `disabled`, `covered` and `read_only`, `heightInWindows`, `changesDuringCall`, `hiddenBoxes` with `label_visible`, `label_hidden` and `labelOf`, `failsToLoad`, `movesDuringCall`, and in a frame `movesDuringCallTo` |
| `FakeEffect` | `opens`, `wantsNewWindow`, `setsOff`, `comesLater`, `showsPassword` |
| `FakePageChange` | `elements`, `unusable`, `obstacle`, `movesFocusTo` |
| `FakeShell` | `changePage()`, `clicked`, `enterPressedIn`, `scrollPosition()` |
| `ShellUnderTest` | `changePage()`, `escapedEffects()`, `clicked()`, `enterPressedIn()`, `scrollPosition()` |

**Checks.** Every case for the three methods has a broken shell that must fail it, and a test fails when a case has none. The checks in the fake shell were also removed one at a time by hand, and the suite noticed each time.

**What the suite can't see** is in the README. The most important gap is the detection of a payment: only the shell can tell that a page is one.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b4`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b4`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
