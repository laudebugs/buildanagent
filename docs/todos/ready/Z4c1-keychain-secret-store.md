# Z4c1: Keep site passwords in the system keychain

| Field | Value |
| --- | --- |
| ID | `Z4c1` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4b3 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4c1-keychain-secret-store` |
| PR title | `feat(browser-boundary): add a keychain store for site passwords` |
| Size | S (under 200 changed lines) |
| PR | — |

**Dependency note:** `Z4b3` defines `SecretStore`. Uploads moved to `Z4c2`: the two share no code, and one is a new native dependency that deserves its own review.

## Goal

Keep website passwords in the keychain of the person's computer, so that they survive a restart and never sit in a file. The store uses `@napi-rs/keyring`, which an app installs only if it wants this feature. On Linux the store stops with an error when no keychain service runs, because the library would otherwise fall back to a store that forgets everything on restart.

## Context

- [`@napi-rs/keyring`](https://raw.githubusercontent.com/Brooooooklyn/keyring-node/main/README.md): version 2.1.3, MIT, published on 2026-12-14. On Linux it tries Secret Service, then falls back without a warning to a kernel store in memory; `{ linux: { store: "secret-service" } }` prevents that.
- The same README: the Linux files contain `libdbus`, licensed `AFL-2.1 OR GPL-2.0-or-later`. It names no mechanism for Windows, so our docs name none.
- `packages/harness/package.json`: the AWS SDK as a peer dependency, the pattern to follow.
- `packages/browser-boundary/src/secret-store.ts` (from `Z4b3`): `SecretStore`. `siteOf()` returns an `https` origin written as `URL.origin` writes it, and `readPassword()` the password with that site. Both return `undefined` for an unknown handle and get a `signal`. The broker refuses any other answer. `siteOf()` must not ask the person or read the password. The owner decided on 2026-12-28 that a store must stop when it is told to. A call whose signal has already aborted asks nobody and rejects. On a later abort it rejects, and closes the keychain's prompt if the library can.

**What the owner decided on 2026-12-26:**

- `@napi-rs/keyring` is an optional peer dependency.
- On Linux the store requires Secret Service or gives an error.

## Scope

**In scope:**

- Add a `./node` entry with a store that implements `SecretStore` over the keychain.
- Load the library only when the store is created, and explain how to install it when it is missing.
- Keep each password's site as the owner settles below.

**Out of scope** (name the todo that covers it):

- An app's screen for entering passwords.
- Passwords from other managers.

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/keyring-store.ts` | (new) The store |
| `packages/browser-boundary/src/node.ts`, `package.json` | The Node-only `./node` entry, unless `Z4c2` already added it, and the optional peer dependency |
| `packages/gateway/test/portability.test.ts` | List `browser-boundary/keyring-store.ts` in `nodeOnlyFiles`, only if it uses a Node API itself |
| `packages/browser-boundary/test/keyring-store.test.ts` | (new) Tests with a fake library |

## Steps

- [ ] Check the version's age and licence again under the repository's rules for dependencies.
- [ ] Write the store against a fake of the library, and run `secretStoreConformanceCases()` (from `Z4b3`) on it.
- [ ] Try it once by hand on macOS with a made-up password, and delete that entry.
- [ ] Add tests, TSDoc, the README and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The library isn't installed | An error that names the package to install |
| Linux without a Secret Service | An error; the kernel store is never used |
| No entry for a handle | The same answer as from the in-memory store |
| An entry whose stored site was removed or can't be read | Refused, and no password is returned |
| The site's own entry and the password's entry name different sites | As the owner chooses below |
| The signal has aborted before the call | It rejects, and the keychain isn't asked |
| The person refuses the keychain's prompt | An error that holds no secret |

## Acceptance criteria

- [ ] The portable entry never imports the library.
- [ ] CI passes on a machine with no keychain.
- [ ] A test shows that the Linux option is always set.

## Tests

At least 6 cases with a fake library. No test touches the real keychain.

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

- `packages/browser-boundary/README.md`: installation, and what happens on Linux.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides the question below.

- **Before the start: where does the store keep a password's site?** The broker compares the site before it asks for the password, so `siteOf()` must answer without opening the password. A: in an entry of its own that holds no secret, and again inside the password's entry, so that `readPassword()` confirms it. The broker refuses a fill when the two differ. B: only inside the password's entry, which `siteOf()` then opens. The keychain may ask the person twice, the first time before any site was compared. Recommendation: A.

If the library's behaviour differs from its README, ask the owner before working round it. Other programs of the same user may be able to read a keychain entry, depending on the system, so the README must not promise more.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4c1`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4c1`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
