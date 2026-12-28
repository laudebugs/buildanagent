# Z4b3: Fill passwords without showing them, check logins and hand over at an obstacle

| Field | Value |
| --- | --- |
| ID | `Z4b3` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4a3, Z4b2 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4b3-site-passwords-login-check-and-handoff` |
| PR title | `feat(browser-boundary): add bound passwords, login checks and handoffs` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z4b2` supplies the broker. `Z4a3` lets a session wait for a person and carries the app's handoff function.

## Goal

Let the agent sign in without ever seeing a password, and hand the browser over where only a person may act. Each password is bound to its exact site, so a shop's password is never typed into a copycat. At a login wall, a payment or a "prove you're human" page the agent stops, and it goes on only once the person says they are done.

## Context

- `packages/agent-safety/src/key-store.ts`: `KeyStore` holds the keys that sign approvals. It has no way to look up a password or its site, so it can't be used here.
- `packages/browser-boundary/src/broker.ts` (from `Z4b2`) and the obstacle that a shell reports.
- `packages/sdk/src/tools/types.ts` (from `Z4a2`): the handoff pause a tool returns.

**What the owner decided on 2026-12-26:**

- Passwords live in a new, small `SecretStore`, and each is bound to its exact site.
- A named obstacle hands the browser over. A plain 403 doesn't.
- The person says finished or cancelled. The broker verifies a login itself, and a payment stays unknown until the shop confirms it.

**What the owner decided on 2026-12-27:**

- The broker sends the shell the password with its expected site, and the shell types nothing if the page's site has changed.
- The shell returns cookie names only. The app says which name means signed in.
- The shell itself refuses to type a password into a page that isn't https. The contract as built also refuses an expected site that isn't an https origin, which the owner was not asked about.
- A password goes only into a password field.
- A shell passes on page content unchanged and marks password fields. Our code removes the passwords.
- A fill takes a `signal`. After a stopped fill, nobody knows whether the text reached the page.

## Scope

**In scope:**

- Add the `SecretStore` interface and an in-memory store for tests. One call returns the site a handle belongs to and another the secret, because the broker compares the site before it reads the secret.
- Fill a password in the `auth` partition: compare the page's site, as the shell reports it, with the secret's site before the secret is read.
- Turn a named obstacle into the signed handoff pause, and refuse every page read and action until the person answers, with no timeout. `Z4` set that rule.
- After a login, check the shell's signal for that site, in the app's handoff function. Report a payment as unknown.
- Add to the contract the method that shows a handoff.

**Out of scope** (name the todo that covers it):

- The system keychain (`Z4c1`).
- Confirming a payment on a shop's page: that belongs to the app.
- The window the person sees (`Z5`, `Z6`).

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/secret-store.ts` | (new) `SecretStore` and the in-memory store |
| `packages/browser-boundary/src/broker.ts` | Fill, lock during a handoff, login check |
| `packages/browser-boundary/src/handoff.ts` | (new) From obstacle to pause, and from answer to result |
| `packages/browser-boundary/src/adapter.ts`, `src/testing/fake-shell.ts`, `src/testing/conformance.ts` | The method that shows a handoff, and cases for fills and handoffs |
| `packages/browser-boundary/test/secrets.test.ts`, `handoff.test.ts` | (new) Tests, one with a harness session |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Write the store and the fill, with the copycat test first.
- [ ] Connect the obstacle to the pause and lock the page while it waits.
- [ ] Test a whole session with the fake shell: login wall, handoff, restart, resume.
- [ ] Add tests, TSDoc, the README and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A fill for `shop.example` while the page is `shop.example.evil.test` | `SECRET_HOST_MISMATCH`, and the secret is never read |
| The page changes site between the check and the fill | The fill is refused |
| A fill in the `public` partition | `AUTH_PARTITION_REQUIRED` |
| The agent asks for a snapshot during a handoff | Refused until the person answers |
| The person says finished, but the site shows no login | The model reads that the person is not signed in |
| The person says finished after a payment page | The model reads that the result is unknown |
| The person cancels | The model reads that, and the page stays closed to it until it asks again |
| The shell disconnects during a handoff | Never counted as finished |
| A tool's result or an error after a fill | Holds no part of the secret |

## Acceptance criteria

- [ ] No test path returns, logs or throws a secret.
- [ ] The site is compared before the store is asked for the secret.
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

- `packages/browser-boundary/README.md`: how to store a password, and what each obstacle does.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below.

- **Before the start: what is "the exact site" of a password?** A: scheme, host and port together, only `https`, with no wildcard. A shop that signs in on a second host gets a second entry. B: the host alone, which would also fill on another port of that host. C: a host with its subdomains, which is less work and trusts every subdomain. Recommendation: A.
- **Before the start: may a password go into a field inside a frame from another site?** The contract compares the site of the whole page. A page of `shop.example` can hold a frame from `evil.test` with a password field, and the check would pass. A: the frame's site must match as well. B: no fill inside any frame from another site, even one the password belongs to, which breaks sign-ins that a shop embeds from its login provider. Recommendation: A. `Z4c2` needs the same rule for uploads.

Names that neither a question nor a source above covers are proposals.

The check and the fill are two steps in the browser, so the shell must bind the fill to the page that was checked. The conformance suite moves the page during a fill, but a shell that does the two steps apart can still pass by luck of timing. So each shell (`Z5`, `Z6`) must show in its own tests how it binds them.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b3`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b3`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
