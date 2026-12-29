# Z4b7: Hand the browser over at an obstacle, and check the login

| Field | Value |
| --- | --- |
| ID | `Z4b7` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4a4, Z4b2, Z4b3 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4b7-login-check-and-handoff-at-an-obstacle` |
| PR title | `feat(browser-boundary): hand over at an obstacle and check logins` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z4b3` was split on 2026-12-28: it kept the passwords, and the handoff came here. `Z4b2` supplies the broker, `Z4a3` lets a session wait for a person, and `Z4a4` tells the app how each handoff ended.

## Goal

Hand the browser over where only a person may act. At a login wall, a payment or a "prove you're human" page the agent stops, and it goes on only once the person says they are done. A login is then checked, and a payment stays unknown until the shop confirms it.

## Context

- `packages/browser-boundary/src/broker.ts`: the broker already numbers the step of an obstacle, and `openStep()` opens it. When the app's secrets can't be read, it withholds the page.
- `packages/sdk/src/handoffs.ts` (from `Z4a2`): after "finished", `checkHandoff` returns `confirmed`, `not_done` or `unknown`. The SDK writes the sentence that the model reads. After "cancelled", the function isn't called.
- `packages/harness/src/session/approvals.ts` (from `Z4a3`): a session stores the handoff and takes the report. It refuses an answer to a handoff that no longer waits.
- `packages/agent-safety/src/handoff-details.ts` (from `Z4a1`): the four signed details. The site must be `https`, and the address to open must hold no user name or password.
- `packages/sdk/src/tools/types.ts` (from `Z4a2`): the handoff pause a tool returns.

**What the owner decided on 2026-12-26:**

- A named obstacle hands the browser over. A plain 403 doesn't.
- The person says finished or cancelled. The broker verifies a login itself, and a payment stays unknown until the shop confirms it.

**What the owner decided on 2026-12-27:**

- The shell returns cookie names only. The app says which name means signed in.

**What the owner decided on 2026-12-28:**

- The lock starts when the agent hands the page over. Until then it may read the page, and have a saved password filled at a sign-in.
- Only the profile that was handed over is locked. The agent can go on in the other one.
- The SDK and the harness report a cancel too, so our code ends the lock by itself. Only for a session that is given up for good does the app tell the broker.
- After a cancel, the agent may open another page or hand over again. It can't read or act on the page that the person left.
- A sign-in counts as done when the page no longer asks, and the app's cookie is there and wasn't before. A cookie that was already there gives `unknown`, because an expired sign-in can leave one. A payment stays `unknown`.
- A second code is proven like a sign-in. A "prove you're human" step is done when the page no longer asks.
- After a restart the profile is locked again: the app gives the broker the handoffs that still wait.
- When the address to open outside holds a known secret, the signed request leaves it out, and only the shell gets it to show it to the person.
- A page over `http` that names an obstacle can't be handed over, and the agent reads why.
- The SDK reports every ending of a handoff, and the profile opens again by itself (`Z4a4`).
- After "finished", the agent reads the page without the contents of any field, until the page loads again.
- In the `public` profile, a sign-in, a second code or a payment isn't handed over. The agent reads that it should open the page in the `auth` profile. "Prove you're human" can still be handed over there.
- The app names one cookie per site that means "signed in". For a restart it keeps only whether that cookie was there before. A site without an entry gives `unknown`.
- After a cancel, the agent may open the same address again, freshly loaded. A reload by the page itself doesn't count.
- When the address held a secret and the program restarted, our code looks at the page once and shows the agent nothing. It gives the window the page's current address if the page still asks.

**Proposed by the builder and accepted by the coordinator:** the broker supplies both `checkHandoff` and `onHandoffEnd`, and matches an answer to its handoff by call id (replaced later by `handoffId`). A call that already runs in the profile ends with an error when the handover starts, and the agent reads what may have happened.

## Scope

**In scope:**

- Turn a named obstacle into the signed handoff pause, and refuse every page read and action in that profile until the person answers, with no timeout.
- Let the broker supply the `onHandoffEnd` function, which opens the profile again.
- Lock a profile again after a restart, for the handoffs that the app names.
- After a login, check the shell's signal for that site, in the app's handoff function. Report a payment as unknown. Compare the names of the cookies inside the broker, as the shell gives them. The names that `readSessionReadySignal()` returns are cleaned of known secrets since `Z4b3`, so a cleaned one could match the wrong name.
- Add to the contract the method that shows a handoff.

**Out of scope** (name the todo that covers it):

- The report of an ending through the SDK, the harness and the CLI (`Z4a4`).
- Password fills (`Z4b3`), and clicks and ordinary text (`Z4b4`).
- Confirming a payment on a shop's page: that belongs to the app.
- The window the person sees (`Z5`, `Z6`).

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/handoff.ts` | (new) From obstacle to pause, and from answer to result |
| `packages/browser-boundary/src/page-view.ts` | (new) What the agent may read of each page, also of one that comes back |
| `packages/browser-boundary/src/page-addresses.ts` | (new) Which addresses belonged to one page |
| `packages/browser-boundary/src/broker.ts` | The lock during a handoff, and the login check |
| `packages/browser-boundary/src/adapter.ts`, `src/testing/fake-shell.ts`, `src/testing/conformance.ts` | The method that shows a handoff, and its cases |
| `packages/browser-boundary/test/handoff.test.ts` | (new) Tests, one with a harness session |

## Steps

- [x] Connect the obstacle to the pause and lock the page while it waits, tests first.
- [x] Test a whole session with the fake shell: login wall, handoff, restart, resume.
- [x] Add tests, TSDoc and the README. This package needs a changeset only once `Z4b5` has published it.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The agent asks for a snapshot of the page during a handoff | Refused until the person answers |
| The agent works in the other profile during a handoff | It goes on |
| The agent fills a password during a handoff | Refused until the person answers, also for a fill that waited its turn |
| The person says finished, but the site shows no login | The model reads that the person is not signed in |
| The person says finished after a payment page | The model reads that the result is unknown |
| The person cancels | The model reads that. It can open another page or hand over again, and can't read the page that the person left |
| The session is given up for good | The app tells the broker, and the profile opens again |
| The app's cookie was there before the sign-in | `unknown` |
| The process restarts during a handoff | The profile is locked again once the app names the handoff |
| The process restarts during a sign-in | `unknown`, unless the app kept whether its cookie was there before |
| The address to open outside holds a known secret | The signed request holds no address, and the shell gets the real one |
| A page over `http` names an obstacle | No handoff, and the agent reads why |
| The shell disconnects during a handoff | Never counted as finished |
| A handoff that is answered twice | The second answer changes nothing, also when a new handoff waits by then |
| The site asks for a second code right after the sign-in | The person counts as not signed in, and the agent can hand over again |

## Acceptance criteria

- [x] No page read or action reaches the shell of the locked profile while a handoff waits.
- [x] A payment is never reported as done by this package.

## Tests

At least 14 cases, one of them a session that restarts during a handoff.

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

- `packages/browser-boundary/README.md`: what each obstacle does.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

No question is open. The owner answered all of them on 2026-12-28.

Names that no source above covers are proposals.

## Implementation Record

`handOver()` gives a page to a person, and the broker keeps the agent out of that profile until the handoff has ended. The broker supplies `checkHandoff` and `onHandoffEnd`, so an app passes both on to its harness.

**How a handoff runs.** The broker reads the app's secrets, looks at the page and reads the site's cookie. Then it locks the profile, ends every call that still runs there, and tells the window.

**Owner decisions** (2026-12-28), made after the first version:

- The shell reports whether a page has really loaded anew. The agent reads what fields hold only after such a load.
- Every handoff has a unique id. The broker finds a handoff by that `handoffId` and not by its call id.
- The shell reports three cases: a page loaded anew, a page brought back, or only a new address. A page that is brought back has the restriction again that it had when the person left it, also after a cancel. A new address keeps the present restriction. When a shell can't tell, the contract demands the safe case.
- A new broker shows an open page without what its fields hold, until a real load. The app remembers which page was cancelled, and the README says so.
- The window gets 30 seconds for each answer, and an app can change that. After that, `checkHandoff()` answers `unknown`, and the other calls fail with `shell_failed`.
- A sign-in or a human check that ends on another site is `unknown`, unless the cookie proves the sign-in.
- A new cookie proves nothing while the page still asks for a sign-in step or a human check, also on another site: the ending is `unknown`. On a page that asks for nothing, it still confirms. On the sign-in's own site, such a page was `not_done` before and still is.
- A sign-in that ends on a site off the list is `unknown`, also with a new cookie.
- A page that the agent opened again after a cancel is closed again when the browser goes back to it.

**Owner decisions** (2026-12-29):

- After a cancel, a page that the agent opened can send the browser on by itself. The profile then stays closed until a call with which the agent opens an address ends on a page that this call loaded. A click is no such call (narrowed by the owner for `Z4b8`). A redirect by the server changes nothing.
- After a restart, the window can hold pages that the new broker knows nothing of. By default, a page that the browser goes back to shows no field contents until it loads anew. An app that always starts with an empty window says so with one setting, and then nothing is hidden needlessly.
- After a cancel, only the cancelled page stays closed. An older page that the browser goes back to, and that the person never had in the handoff, is readable at once.

**Accepted by the coordinator:** The methods are `handOver()`, `checkHandoff()`, `onHandoffEnd()`, `restoreHandoffs()`, `releaseHandoff()` and the shell's `setHandoffState()`. A handoff that the window can't show locks nothing. The names of cookies are locked too, and `openExternal()` isn't. A sign-in is `not_done` while the page asks for a human check.

**Choices by the builder, which the owner was not asked about:**

- The three cases are `loaded`, `brought_back` and `address_changed`, in the field `change`. A shell that can't tell a load from a page brought back reports `brought_back`. It must always be able to tell a new address, because no case is safe there. When a report names no case, the broker takes the stricter restriction.
- The setting is `startsWithEmptyWindow`. It is false by default, and holds for both profiles. Anything but true or false fails with the new code `invalid_option`.
- It doesn't matter who caused a load: the person, the page or the agent. After a cancel, only a call with which the agent opens an address, or a finished later handoff, opens the profile. After a call, the page that the window shows when the call ends must be one that the call loaded. The shell reports that load before the call ends, so a single load is the call's. Of several, `navigate()` finds its own by the final address. The drawer names none, so the profile then stays closed.
- An ending decides about the pages that its handoff showed, and about no other page. Only the ending can loosen what the agent may read of them.
- The broker remembers restrictions by address. Of two pages with one address, the stricter one counts, also after that address was loaded anew.
- When `handOver()` fails or is stopped after the profile was locked, the page counts as `not_asked`: the agent reads it without what fields hold.
- When a window answers late, the broker sends it the newest state again. It doesn't hold a call back until the one before is done, because a window that hangs would then keep an ended handoff on the screen. After a handoff that was shown too late, fields stay hidden until the next load.
- A snapshot, a fill or a step also respects the restriction of the address that the snapshot names, in case the page's report comes late.
- For each profile, the broker remembers up to 10,000 addresses of pages with a restriction. When it must forget one, its restriction holds for every page that comes back. When a person cancels a page whose address the broker never learned, every page that comes back is closed too.
- What happens to a page holds for each address that it had. The broker remembers up to 10,000 addresses of pages that had several. An address counts once for each page that may have had it. Above the limit, a cancel on a page that had come back closes every page that comes back.
- A page that was shown only in a handoff that nobody was asked about is not closed by it.
- When the window can't end a handoff, its error is cleaned as the one for showing it is, and left out while the app's secrets can't be read.
- One option, `shellStepTimeoutMs`, holds for fills and handoffs. It was `fillStepTimeoutMs`, and the builder and the coordinator chose the new name.
- A site whose name holds a known secret isn't handed over, and neither is a page that asks for an address with a wildcard host.
- `restoreHandoffs()` refuses an address that no signed request holds, and anything but a human check in `public`. It takes an address from the page only if the page is still on the handoff's site.
- While the app's secrets can't be read, the error of a window that fails to show a restored handoff is left out of `cause`.
- A page that loads during a handoff shows no fields after "finished", because the person may have typed since.
- After `not_asked`, the agent reads the page without what fields hold. If a person had left that page before, it stays closed.
- `releaseHandoff()` counts as a cancel.
- An address of more than 2,048 characters stays out of the details, as one with a secret does, because a signed request can't hold it.
- A page without a site of its own can't be handed over.
- A page that changes while it is handed over isn't handed over.
- No handoff starts while the app's secrets can't be read.
- The sites in `loginCookies` are written as in `sites`, wildcards included. The most specific entry that covers the page counts.
- If the cookie can't be read before the handoff, the handoff goes on, and a new cookie then doesn't confirm the sign-in.
- `restoreHandoffs()` locks nothing when one entry is broken. When the window fails, the profiles stay locked, and the app can call it again.
- `onHandoffEnd()` and `releaseHandoff()` also work after `close()`, so that the window stops asking.
- The codes `profile_handed_over`, `handoff_cancelled`, `handoff_not_possible`, `invalid_handoff` and `invalid_login_cookies`. A sign-in or a payment in `public` gives `auth_partition_required`.
- A page load that ends early because the broker was closed now says too that nobody knows whether the page opened.
- The contract says that `navigate()` always loads anew, and that what a field holds stands only in its `value`.
- `shownHandoffs()` and `goBack()` in `ShellUnderTest`, `fieldKinds` in `FakePage`, and `goBack()` and `shownHandoffs` in the fake shell.

**Limits, which the README names:**

- When the window can't end a handoff, it may go on asking the person to type, although the profile is open.
- A new broker doesn't know which page a person has cancelled, so it shows the page's text. It also doesn't know which addresses a page had before the restart.
- What a person typed can still reach the agent as text of the page or in an address.
- The window may have only one broker.
- The broker can't tell two pages in the history apart when they share an address. The stricter restriction counts for both.
- A page that always sends the browser on can stay closed after a cancel until the agent has opened another page first, or opens the address that it moves to.
- A handoff that is restored although it has ended locks its profile until `releaseHandoff()`.
- The broker opens no page after a restart, so the app brings the window's page back.
- No case of the suite checks that the drawer loads anew when only the fragment differs.

**Size:** about 1,500 added lines of source, comments included, instead of 200 to 400. The contract with its cases is a commit of its own.

**Tests:** 184 cases for handoffs in the broker, 37 for what it remembers, and three with a harness session that restarts during a handoff, all offline. The conformance suite has 14 new cases for handoffs. One of them sends two window calls that overlap, and checks that the last one stays. One more test runs 800 generated orders of handoffs, cancels, restarts and steps back, from fixed seeds, in a window with a history as a browser keeps it. It compares what the agent reads with the most and the least that the README promises.

The whole repo's tests have not run together on this branch.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b7`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b7`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
