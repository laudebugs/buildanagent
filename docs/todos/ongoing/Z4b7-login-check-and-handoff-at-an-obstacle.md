# Z4b7: Hand the browser over at an obstacle, and check the login

| Field | Value |
| --- | --- |
| ID | `Z4b7` |
| Status | `ongoing` |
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

**Proposed by the builder and accepted by the coordinator:** the broker supplies both `checkHandoff` and `onHandoffEnd`, and matches an answer to its handoff by call id. A call that already runs in the profile ends with an error when the handover starts, and the agent reads what may have happened.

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
| `packages/browser-boundary/src/broker.ts` | The lock during a handoff, and the login check |
| `packages/browser-boundary/src/adapter.ts`, `src/testing/fake-shell.ts`, `src/testing/conformance.ts` | The method that shows a handoff, and its cases |
| `packages/browser-boundary/test/handoff.test.ts` | (new) Tests, one with a harness session |

## Steps

- [ ] Connect the obstacle to the pause and lock the page while it waits, tests first.
- [ ] Test a whole session with the fake shell: login wall, handoff, restart, resume.
- [ ] Add tests, TSDoc and the README. This package needs a changeset only once `Z4b5` has published it.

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

- [ ] No page read or action reaches the shell of the locked profile while a handoff waits.
- [ ] A payment is never reported as done by this package.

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

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b7`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b7`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
