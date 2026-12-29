# Z4c3: List what the keychain store holds

| Field | Value |
| --- | --- |
| ID | `Z4c3` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4c1 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4c3-list-keychain-entries` |
| PR title | `feat(browser-boundary): list the handles and sites in the keychain store` |
| Size | S (under 200 changed lines) |
| PR | — |

## Goal

Let an app show which passwords it has saved, for example on a settings screen where the person deletes one. The list names each handle with its site, and never a password.

## Context

- `packages/browser-boundary/src/keyring-store.ts` (from `Z4c1`): each handle has two entries. The one under `<service> (sites)` holds the handle, the site and the save's id as JSON, and no password.
- `@napi-rs/keyring` 2.1.3 has `findCredentials(service)`, which returns the content of every entry under a service name. It takes no Linux option, unlike a single entry, where `{ linux: { store: "secret-service" } }` keeps the library away from the kernel's store.
- From the library's source, not tried:
  - On Linux the function connects only to the Secret Service, so it can't reach the kernel's store. It asks for the content of locked entries without unlocking them, so one locked entry probably makes the whole list fail, without a prompt.
  - On a Mac it leaves out entries that it can't read, and says nothing.
  - On Windows it searches for `*.<service>`, so it also finds the entries of another service whose name ends in `.<service>`.

**What the owner decided on 2026-12-28:**

- Listing is a todo of its own. It returns handles and sites, and never passwords.
- It is tested on Linux before it is built.

## Scope

**In scope:**

- Find out on Linux how `findCredentials()` behaves with a Secret Service, with a locked one and without one, on entries made for the test.
- Add the list to the store, for the app and never for the agent.
- Read only the entries under `<service> (sites)`, so that no password is opened.

**Out of scope:**

- A settings screen.
- Entries that another app saved.

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/keyring-store.ts` | The list |
| `packages/browser-boundary/test/keyring-store.test.ts`, `fake-keyring.ts` | Tests with the fake library |

## Steps

- [ ] Try `findCredentials()` on Linux, and write down what it does.
- [ ] Report to the owner if it behaves otherwise, reaches the kernel's store or opens a password, before you build on it.
- [ ] Write the failing tests, then the list.
- [ ] Update the TSDoc, the README and `llms.txt`.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Nothing is saved | An empty list |
| A site's entry that can't be read | To be decided, see below |
| Linux without a Secret Service | An error; the kernel store is never read |
| A call while another one waits for a prompt | It waits its turn, as every call of the store does |

## Acceptance criteria

- [ ] A test shows that the list never opens an entry that holds a password.
- [ ] The behaviour on Linux is written down with the version it was tried on.

## Tests

At least 5 cases with the fake library. No test touches a real keychain unless someone switches it on.

## Verification

```sh
pnpm build
pnpm check
pnpm check:todos
pnpm check:links
pnpm check:deps
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/browser-boundary/README.md`: how to list the entries.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

- An entry that can't be read: does the list leave it out, name it as broken, or fail? Ask the owner.
- If `findCredentials()` doesn't work safely on Linux, the store needs another way to know its handles. Ask the owner then.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4c3`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4c3`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
