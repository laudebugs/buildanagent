# Z4b3: Fill passwords without showing them

| Field | Value |
| --- | --- |
| ID | `Z4b3` |
| Status | `ongoing` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4b2 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4b3-site-passwords-login-check-and-handoff` |
| PR title | `feat(browser-boundary): fill passwords bound to their exact site` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z4b2` supplies the broker. The login check and the handoff were part of this todo until 2026-12-28, when `Z4b7` took them: together they would hold well over 400 changed lines.

## Goal

Let the agent sign in without ever seeing a password. Each password is bound to its exact site, so a shop's password is never typed into a copycat, and not into a copycat's form inside the shop's own page either.

## Context

- `packages/agent-safety/src/key-store.ts`: `KeyStore` holds the keys that sign approvals. It has no way to look up a password or its site, so it can't be used here.
- `packages/browser-boundary/src/broker.ts` (from `Z4b2`): the check of every address, and the secrets it cleans out of what the agent reads.

**What the owner decided on 2026-12-26:**

- Passwords live in a new, small `SecretStore`, and each is bound to its exact site.

**What the owner decided on 2026-12-27:**

- The broker sends the shell the password with its expected site, and the shell types nothing if the page's site has changed.
- The shell itself refuses to type a password into a page that isn't https. The contract as built also refuses an expected site that isn't an https origin, which the owner was not asked about.
- A password goes only into a password field.
- A shell passes on page content unchanged and marks password fields. Our code removes the passwords.
- A fill takes a `signal`. After a stopped fill, nobody knows whether the text reached the page.

**What the owner decided on 2026-12-28:**

- The exact site of a password is `https`, the full host name and the port together, with no wildcard. A shop that signs in on a second host gets a second entry.
- A form in a frame gets a password only if the form's own site is the password's site, and the page around it is on the `auth` list.
- With nested frames, the page and every frame around the form must be on the list.
- Waiting for the password store has a limit of 60 seconds, which apps can change. After it, no password is typed.
- Two fills at once run one after the other, and a stopped one holds up nothing.

**What the contract still lacks for a form in a frame:**

- `SnapshotNode` doesn't say which site the element's frame comes from, so the broker can't compare it.
- `blindInsertText()` compares `site` with the page's own site, so it refuses every form in a frame from another site. It must compare the site of the field's own frame.
- `BlindTextFill` doesn't name the page around the frame. The shell needs that too, because the page can move between the broker's check and the typing.
- `FakePage` and the conformance suite have no frames.

## Scope

**In scope:**

- Add the `SecretStore` interface and an in-memory store for tests. One call returns the site a handle belongs to and another the secret, because the broker compares the site before it reads the secret.
- Fill a password in the `auth` partition: compare the site of the form, as the shell reports it, with the password's site before the password is read.
- Clean every password that the broker has read out of later snapshots, addresses and errors, also when the app's own list doesn't name it.
- Compare the site again right before each fill, and never type a password that the store returned after its limit.
- Add to the contract what a form in a frame needs.

**Out of scope** (name the todo that covers it):

- The system keychain (`Z4c1`).
- The login check and the handoff at an obstacle (`Z4b7`).
- The shells' own code (`Z5`, `Z6`), and the rule for a file field in a frame (`Z4c2`).

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/secret-store.ts` | (new) `SecretStore`, and how the broker reads its answers |
| `packages/browser-boundary/src/broker.ts` | The fill, its queue and its limit |
| `packages/browser-boundary/src/adapter.ts`, `src/shell-answers.ts`, `src/redactor.ts` | The sites of the frames around a field |
| `packages/browser-boundary/src/testing/` | The in-memory store, frames in the fake shell, and cases for them |
| `packages/browser-boundary/test/passwords.test.ts` | (new) Tests |

## Steps

- [ ] Add the site of a frame to the contract, the fake shell and the conformance suite.
- [ ] Write the store and the fill, with the copycat test first.
- [ ] Add tests, TSDoc and the README. The package isn't published yet, so it needs no changeset.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A fill for `shop.example` while the page is `shop.example.evil.test` | `secret_host_mismatch`, and the secret is never read |
| The page changes site between the check and the fill | The fill is refused |
| A form of the password's site, in a frame on a listed page | The password is filled |
| A form of another site, in a frame on the password's own page | Refused, and the secret is never read |
| A form of the password's site, in a frame on a page off the list | Refused, and the secret is never read |
| A fill on another port of the password's host, or over `http` | Refused, and the secret is never read |
| A fill in the `public` partition | `auth_partition_required` |
| A tool's result or an error after a fill | Holds no part of the secret |
| A page shows the filled password in an ordinary element, and the app's list doesn't name it | The snapshot holds `[REDACTED]` |
| A shell that can't tell which site a frame belongs to | It says so, and the fill is refused |
| A form in a frame inside another frame, with every site around it on the list | The password is filled |
| The same, with one site around the form off the list | Refused, and the secret is never read |
| A frame that moves to another site between the check and the fill | The shell types nothing |
| A site in another spelling: a look-alike name, a dot at the end, or `:443` written out | A look-alike and a dot at the end count as other sites, as they do for a browser. `:443` is the same site, because a browser's address drops it |
| A fill that is stopped while it runs | The call ends with the signal's reason, and the password stays among the secrets to clean |
| Two fills at once | The second starts when the first has ended or was stopped, and its site is compared then |
| The store doesn't answer within the limit, and answers later | Nothing is typed |

## Acceptance criteria

- [ ] No test path returns, logs or throws a secret.
- [ ] The site is compared before the store is asked for the secret.

## Tests

At least 14 cases, all offline.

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

- `packages/browser-boundary/README.md`: how to store a password, and what happens with a form in a frame.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

No question is open. The owner answered the last three on 2026-12-28, and the questions about the handoff are in `Z4b7`.

Names that no source above covers are proposals.

The check and the fill are two steps in the browser, so the shell must bind the fill to the page that was checked. The conformance suite moves the page during a fill, but a shell that does the two steps apart can still pass by luck of timing. So each shell (`Z5`, `Z6`) must show in its own tests how it binds them.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b3`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b3`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
