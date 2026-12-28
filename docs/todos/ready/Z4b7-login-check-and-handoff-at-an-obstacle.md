# Z4b7: Hand the browser over at an obstacle, and check the login

| Field | Value |
| --- | --- |
| ID | `Z4b7` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4a3, Z4b2, Z4b3 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4b7-login-check-and-handoff-at-an-obstacle` |
| PR title | `feat(browser-boundary): hand over at an obstacle and check logins` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z4b3` was split on 2026-12-28: it kept the passwords, and the handoff came here. `Z4b2` supplies the broker, and `Z4a3` lets a session wait for a person and carries the app's handoff function.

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

## Scope

**In scope:**

- Turn a named obstacle into the signed handoff pause, and refuse every page read and action until the person answers, with no timeout. `Z4` set that rule.
- After a login, check the shell's signal for that site, in the app's handoff function. Report a payment as unknown.
- Add to the contract the method that shows a handoff.

**Out of scope** (name the todo that covers it):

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

- [ ] Get the owner's answers to the questions below.
- [ ] Connect the obstacle to the pause and lock the page while it waits, tests first.
- [ ] Test a whole session with the fake shell: login wall, handoff, restart, resume.
- [ ] Add tests, TSDoc and the README. Add a changeset (`pnpm changeset`) once `Z4b5` has published the package.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The agent asks for a snapshot during a handoff | Refused until the person answers |
| The agent fills a password during a handoff | Refused until the person answers, also for a fill that waited its turn |
| The person says finished, but the site shows no login | The model reads that the person is not signed in |
| The person says finished after a payment page | The model reads that the result is unknown |
| The person cancels | The model reads that, and the page stays closed to it until it asks again |
| The shell disconnects during a handoff | Never counted as finished |
| A handoff that is answered twice | The second answer changes nothing, also when a new handoff waits by then |
| The site asks for a second code right after the sign-in | The person counts as not signed in, and the agent can hand over again |

## Acceptance criteria

- [ ] No page read or action reaches the shell while a handoff waits, within what the owner locks below.
- [ ] A payment is never reported as done by this package.

## Tests

At least 10 cases, one of them a session that restarts during a handoff.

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

The owner decides each question below. The rule "refuse every page read and action until the person answers" gets in the way in three places, which questions 1 to 4 cover. A sign-in page is itself an obstacle, so a lock that starts there would forbid the password fill. The broker never hears of a "cancelled". And an agent that works in the other profile would stand still for no reason.

1. **Before the start: when does the lock start?** A: when the agent hands the page over. Until then it may read the page, and have a saved password filled at a sign-in. B: as soon as the shell names an obstacle, which rules out the fill. C: as B, except for a sign-in. Recommendation: A.
2. **Before the start: what is locked?** A: the profile that was handed over. The agent can go on in the other one, and can still open listed sites in the person's own browser. B: both profiles and every call. Recommendation: A.
3. **Before the start: how does the broker learn that the person cancelled, or that nobody will answer?** `checkHandoff` runs only after "finished". A: the SDK and the harness report a cancel to the app too, in a new function that the broker supplies. For a handoff that nobody will answer, the app calls the broker. B: the app calls the broker in both cases. C: the lock ends when the agent opens another page, so a second agent could take the page away from the person. Recommendation: A, because an app that forgets B leaves the profile locked.
4. **Before the start: what may the agent do after a cancel?** A: open another page or hand over again. It can't read or act on the page that the person left. B: only hand over again. C: everything. Recommendation: A, because B leaves the agent stuck and C lets it go on where the person said no.
5. **Before the start: what proves that a sign-in, a second code or a "prove you're human" page is done?** A: for a sign-in or a second code, the page no longer asks, and the app's cookie is there and wasn't before. A cookie that was already there gives `unknown`, because an expired sign-in can leave one. For "prove you're human", the page no longer asks. B: the cookie alone, which can confirm an expired sign-in. Recommendation: A.
6. **Before the start: is the profile locked again after a restart?** A new broker knows of no handoff. A: the app gives it the handoffs that still wait. B: it starts unlocked. The waiting session can't act anyway, but another agent could take the page away. Recommendation: A.
7. **Before the start: what if the address to open outside holds a known secret?** The signed request is stored in the log and sent to clients. A: the request leaves the address out, and only the shell gets it to show it to the person. B: the request holds it. Recommendation: A.
8. **Before the start: what if a page over `http` in the `public` profile names an obstacle?** A signed handoff takes only `https` sites. A: the handoff fails, and the agent reads why. B: the signed format accepts `http` too. Recommendation: A, because a person should type nothing into such a page.

Names that no source above covers are proposals.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b7`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b7`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
