# Z4b6: Give the agent ready-made tools for the browser

| Field | Value |
| --- | --- |
| ID | `Z4b6` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4b3, Z4b7, Z4b8, Z4b9 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4b6-ready-made-browser-tools` |
| PR title | `feat(browser-boundary): add ready-made browser tools for the agent` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z4b2` supplied the broker. `Z4b3` adds password fills, `Z4b7` the handoff, and `Z4b8` clicks, scrolling and typing. The tools call all of them. `Z4b9` tells the tool that asks a person how far the yes goes.

## Goal

Give an app browser tools it can hand to its agent as they are, such as "open page" and "look at page". Without them, every app writes its own around the broker, and each must get the untrusted text, the errors and the handoff right by itself.

## Context

- `packages/browser-boundary/src/broker.ts`: `BrowserBroker`, the calls that the tools wrap, and `BrowserBoundaryError`, whose `message` the agent may read.
- `packages/sdk/src/tools/types.ts`: what a tool is, and the handoff pause that a tool returns.
- `packages/harness/src/permissions/`: the rules and approvals that each tool call passes. The broker checks only which sites open.
- A password fill names the field's `ref` and the password's handle in the app's store, as in `fillPassword()` (`Z4b3`). It returns nothing about the password.

**What the owner decided on 2026-12-28:**

- The agent gets ready-made browser tools, as a todo of their own, after `Z4b3` and `Z4b4`.
- Each step that a page asks for, such as a sign-in elsewhere, has a short number from the broker, the `stepNumber` in its `obstacles`. The agent names that number to have the address opened in the person's own browser with `openStep()`, and never repeats the address. `openStep()` looks at the page once more first, so a step can be gone although the last snapshot still showed it.
- When the app can't give the secrets, a page still opens. The agent learns only that it opened, and can't read it.

**What the owner decided on 2026-12-29:**

- In the `auth` profile, the agent asks before its first action on a site. The person allows only the shown step, or the site for the session. The broker refuses an action without that yes and names the sites (`Z4b8`).
- Each snapshot names its session, and a session acts only on what it has read itself. So every tool passes its run's `sessionId` to the broker. After a load, a handoff or a restart, the agent takes a new snapshot first.
- A tool of its own asks for the yes. Its input holds the sites and, for one step, the action itself. It always needs an approval, and then calls `allowActions()`. The harness covers a repeated call with the same input, so a yes for the session also counts after a restart.

**What `Z4b8` leaves to this todo:**

- `approval_required` names the element in `element`. For a yes that covers one step, the question shows it, and the tool passes it to `allowActions()` in `only`. If the agent has read another element there since, that call throws `element_changed`. It throws `element_not_found` when the broker remembers no question, for example because the program restarted while the approval waited. Each time, the agent tries the action again, and the person is asked anew.
- `sites` can hold a known secret, because a page chooses its subdomain under an entry such as `*.shop.example`. A tool's input goes into the log, so the tool must check the sites first.

## Scope

**In scope:**

- Tools for opening a page, looking at it, acting on it and asking for a password fill, as the owner settles below.
- Errors that the model reads: the broker's `message`, and never its `cause`.
- Page text marked as untrusted wherever a tool returns it.

**Out of scope** (name the todo that covers it):

- New checks in the broker (`Z4b3`, `Z4b7`, `Z4b8`).
- Uploads (`Z4c2`).
- The shells (`Z5`, `Z6`).

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/tools.ts` | (new) The tools, unless the owner puts them elsewhere |
| `packages/browser-boundary/package.json` | An entry for the tools, and what they need |
| `packages/browser-boundary/test/tools.test.ts` | (new) Tests over the fake shell |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Write the tools over the broker, tests first.
- [ ] Test a whole run with a scripted model: open, look, sign in through a handoff, go on.
- [ ] Add TSDoc and the README. Add a changeset (`pnpm changeset`) once `Z4b5` has published the package.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A page off the list | The model reads the broker's sentence, and the run goes on |
| The shell fails | The model reads the fixed sentence, and nothing of `cause` |
| A page whose text gives the model orders | The text arrives marked as untrusted |
| A page with more elements than the limit | The model reads that the page was cut |
| An obstacle that only a person can clear | The tool returns the handoff pause of `Z4b7`, for the obstacle that the agent names, or for the first one of the page |
| A page that asks for a sign-in elsewhere | The model reads the step and its number, and opens the step by that number |
| The model names a number from an earlier page | Nothing opens, and the model reads the message of `step_gone` |
| The app can't give its secrets | The model reads that the page opened and can't be shown |
| A password fill with a handle that the store doesn't know | The model reads the message of `secret_not_found` |
| A password fill into a form of another site | The model reads the message of `secret_host_mismatch`, and no password was read |
| A password fill into a field that is gone | The model reads that it needs a new snapshot |
| The run is stopped during a call | The `signal` reaches the broker |

## Acceptance criteria

- [ ] No tool returns or logs a secret, a password or an error's `cause`.
- [ ] Every tool call passes the app's permission rules before it reaches the broker.

## Tests

At least 10 cases over the fake shell and a scripted model, all offline.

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

- `packages/browser-boundary/README.md`: how to give the tools to an agent.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below.

- **Before the start: which tools are there?** A: one tool for each step, such as "open page", "look at page", "click", "type" and "sign in", so that each can have its own permission rule. B: one tool with an `action` field, which shortens the model's list of tools and makes rules harder to write. Recommendation: A.
- **Before the start: where do the tools live?** A: in an entry of their own in the browser package, which then depends on the SDK. B: in the harness, which would depend on the browser package. C: in a new package. Recommendation: A, because apps without the harness can use them too.
- **Before the start: may the model choose the profile?** A: yes, with every call, and the lists of sites limit it. B: no, the app fixes one profile for each set of tools. Recommendation: B, because the model then can't reach the signed-in profile by itself.
- **Before the start: how much of a page does the model read at once?** A page can hold thousands of elements, and each one costs tokens. A: a fixed limit that the app can change. B: no limit unless the app sets one. Recommendation: A. The owner also decides the number.
- **Before the start: which risk does each tool declare?** Opening and looking change nothing on most sites, but an address alone can place an order on a careless one. The answer decides which calls ask for an approval by default.
- **Before the start: does "sign in" ask for an approval?** The broker asks nobody before it fills in a password. A: yes by default, and "allow for this session" covers one handle. B: no, the site of the password and the lists of sites are enough. Recommendation: A, because a sign-in opens the person's account to the agent.
- **Before the start: may the same yes for one step be recorded twice?** Each call to `allowActions()` with `only` allows one more step, so two calls allow two clicks. That can happen when the asking tool runs again after a restart, or under an earlier yes. A: the tool records a yes once for each approval. B: the broker counts equal yeses as one, and a person can't allow the same step twice in advance. Recommendation: A, because only the tool knows which approval a call belongs to.
- **Before the start: how does the model learn which passwords exist?** A: the app lists the handles in the tool's description. B: `SecretStore` gets a method that lists them, which every store must then support. Recommendation: A, because the app then decides what the model sees.
- **Before the start: may the agent open a step, or a listed address, in the person's own browser by itself?** A: only after an approval. B: yes, within the broker's rules. Recommendation: A, because a window that opens by itself startles people.

Names that neither a question nor a source above covers are proposals.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b6`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b6`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
