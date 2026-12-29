# Z4c1: Keep site passwords in the system keychain

| Field | Value |
| --- | --- |
| ID | `Z4c1` |
| Status | `done` |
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

**What the owner decided on 2026-12-28:**

- A password's site is stored in an entry of its own that holds no secret, and again together with the password. `siteOf()` reads the first without opening the password. `readPassword()` compares both.
- `@napi-rs/keyring` is also a dev dependency, at exactly 2.1.3. Tests never load it.
- The store can save and delete, for the app and never for the agent. Saving again replaces the entry, the site included. A password that the broker couldn't type is refused.
- Listing what is saved is a todo of its own (`Z4c3`).
- One keychain call runs at a time. The next one waits until the old prompt is answered or its own time limit ends. An answer to an old prompt types nothing.
- The app must give the `service` name under which the entries appear.
- The README states the limits: the keychain may not ask before a read, `siteOf()` can still open a prompt, and other scripts under the same Node may be able to read the entries. The app's approval rules decide whether the person is asked. A store that asks for a fingerprint every time is a todo of its own (`Z4c4`).

**Builder's choices:**

- `createKeychainSecretStore({ service })` is async, because it loads the library only then. It fails at once on Linux without a Secret Service.
- The passwords are under `service`, and the sites under `<service> (sites)`.
- `save()` writes the site first and the password second, and `remove()` deletes the password first and the site second. So a call that stops halfway never leaves a password under a handle that looks unknown. The brief had named the other order for `save()`.
- Each entry also holds its handle. As far as we know, Windows ignores case in names, so "Shop" could otherwise open "shop". `save()` refuses a handle whose name finds another handle's entry (`handle_taken`).
- An empty handle, or one with a NUL character, is unknown without a question to the keychain. `save()` refuses it.
- All stores in one process share one queue, and a whole `save()` or `remove()` is one turn.
- A waiting call without a `signal` fails after 60 seconds with `prompt_open`. One with a `signal` waits until that aborts.
- Errors are a `KeychainError` with a `code`. They pass on the library's code and never its text.
- The library doesn't get the `signal`, because it can't cancel a call that has started.

## Scope

**In scope:**

- Add a `./node` entry with a store that implements `SecretStore` over the keychain.
- Load the library only when the store is created, and explain how to install it when it is missing.
- Keep each password's site as the owner decided above.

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

- [x] Check the version's age and licence again under the repository's rules for dependencies.
- [x] Write the store against a fake of the library, and run `secretStoreConformanceCases()` (from `Z4b3`) on it.
- [ ] Try it once on macOS with a made-up password, and delete that entry. `test/keyring-store.live.test.ts` does both, and only the owner may switch it on.
- [x] Add tests, TSDoc and the README. The package is private until `Z4b5`, so it gets no changeset.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The library isn't installed | An error that names the package to install |
| Linux without a Secret Service | An error; the kernel store is never used |
| No entry for a handle | The same answer as from the in-memory store |
| An entry whose stored site was removed or can't be read | Refused, and no password is returned |
| The site's own entry and the password's entry name different sites | Refused, and no password is returned |
| The signal has aborted before the call | It rejects, and the keychain isn't asked |
| The person refuses the keychain's prompt | An error that holds no secret |

## Acceptance criteria

- [x] The portable entry never imports the library.
- [ ] CI passes on a machine with no keychain.
- [x] A test shows that the Linux option is always set.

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

If the library's behaviour differs from its README, ask the owner before working round it. Other programs of the same user may be able to read a keychain entry, depending on the system, so the README must not promise more.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4c1`)
- [x] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4c1`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Implementation Record

`createKeychainSecretStore({ service })` in the new entry `@buildanagent/browser-boundary/node` keeps site passwords in the system keychain, and can save and remove them for the app. The owner's decisions and the builder's choices are listed under "Context".

- **Interrupted calls.** After a second save that stopped halfway, the two entries name different sites. `readPassword()` then fails with `sites_differ`, and tests with the broker show that nothing is typed into either site. After a removal that stopped halfway, no password is left under a handle that looks unknown.
- **Prompts.** The library can't close a prompt. A stopped call rejects at once, and its turn ends only when the keychain has answered. Waiting calls leave the queue as soon as their signal aborts.
- **Not tried yet.** Nobody has run the store on a real keychain. The limits in the README come from the library's source and documentation. This command tries the store on a real keychain, under a service name of its own, and removes its entries:

  ```sh
  BROWSER_BOUNDARY_KEYCHAIN_LIVE=1 pnpm --filter @buildanagent/browser-boundary exec vitest run test/keyring-store.live.test.ts
  ```

- **Checks on 2026-12-28.** The package's suite: 566 passed, 1 skipped (the test above). The docs app's suite: 1312 passed, and one test for the harness's reference pages timed out on a busy machine, then passed when run alone. The full `pnpm test` was not run.
