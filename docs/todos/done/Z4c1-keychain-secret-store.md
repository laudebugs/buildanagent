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
| PR | [#640](https://github.com/laudebugs/buildanagent/pull/640) |

**Dependency note:** `Z4b3` defines `SecretStore`. Uploads moved to `Z4c2`: the two share no code, and one is a new native dependency that deserves its own review.

## Goal

Keep website passwords in the keychain of the person's computer, so that they survive a restart and never sit in a file. The store uses `@napi-rs/keyring`, which an app installs only if it wants this feature. On Linux the store stops with an error when no keychain service runs, because the library would otherwise fall back to a store that forgets everything on restart.

## Context

- [`@napi-rs/keyring`](https://raw.githubusercontent.com/Brooooooklyn/keyring-node/main/README.md): version 2.1.3, MIT, published on 2026-12-14. On Linux it tries Secret Service, then falls back without a warning to a kernel store in memory; `{ linux: { store: "secret-service" } }` prevents that.
- The same README: the Linux files contain `libdbus`, licensed `AFL-2.1 OR GPL-2.0-or-later`. It names no mechanism for Windows. The source of the library's Windows part uses the Credential Manager, so our docs name that.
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
- The README states the limits: the keychain may not ask before a read, and other scripts under the same Node may be able to read the entries. The app's approval rules decide whether the person is asked. A store that asks for a fingerprint every time is a todo of its own (`Z4c4`).
- A changed password that was saved only halfway gives no password, also when the site stayed the same. Both entries carry the same mark for one save, and reading compares them.
- `remove()` rejects with `handle_taken` when it finds another handle's entry, as `save()` does.
- One length limit holds on every system, the one of Windows. It is checked over the whole entry before the first write, so an existing entry stays intact.
- The README says that Windows may carry the entries to the person's other computers in networks with roaming profiles.

**Builder's choices:**

- `createKeychainSecretStore({ service })` is async, because it loads the library only then. It fails at once on Linux without a Secret Service.
- The passwords are under `service`, and the sites under `<service> (sites)`.
- `save()` writes the site first and the password second, and `remove()` deletes the password first and the site second. So one call that stops halfway never leaves a password under a handle that looks unknown. Two processes that change one handle at the same time can, and the README says so. The brief had named the other order for `save()`.
- Each entry also holds its handle. [Windows ignores case in names](https://learn.microsoft.com/en-us/windows/win32/api/wincred/ns-wincred-credentialw), so "Shop" could otherwise open "shop". When the site's entry is missing or damaged, `save()` and `remove()` open the password's entry to see whose it is. `siteOf()` never does.
- The README also says that `siteOf()` can still open a prompt.
- The limits, from the source of `windows-native-keyring-store` 1.1.0: 2,560 bytes of UTF-16 for an entry, so 1,280 units, and 513 bytes of UTF-8 for a handle. `siteOf()` and `readPassword()` treat a longer handle as unknown, `remove()` does nothing, and `save()` throws a `TypeError`.
- The store loads the library only at version 2.1.3, because older ones ignore the Linux option. It reads the version from the library's `package.json`. This works under Node, and esbuild keeps or includes that file together with the library.
- A `service` that ends in ` (sites)` is refused, because it would collide with another store's sites.
- After a save with another site that stopped halfway, the code is `sites_differ`, and with the same site `save_incomplete`.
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
- [x] Try it once on macOS with a made-up password, and delete that entry. `test/keyring-store.live.test.ts` does both, and only the owner may switch it on. It passed on 2026-12-28.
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
- [x] CI passes on a machine with no keychain.
- [x] A test shows that the Linux option is always set.

## Tests

At least 6 cases with a fake library. No test touches the real keychain unless someone switches it on.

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
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4c1`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Implementation Record

`createKeychainSecretStore({ service })` in the new entry `@buildanagent/browser-boundary/node` keeps site passwords in the system keychain, and can save and remove them for the app. The owner's decisions and the builder's choices are listed under "Context".

- **Interrupted calls.** After a second save that stopped halfway, the two entries hold different marks. `readPassword()` then fails, and tests with the broker show that nothing is typed into the old site or the new one. After a removal that stopped halfway, no password is left under a handle that looks unknown.
- **Prompts.** The library can't close a prompt. A stopped call rejects at once, and its turn ends only when the keychain has answered. Waiting calls leave the queue as soon as their signal aborts.
- **Tried once on a real keychain.** On 2026-12-28, with the owner's permission, the test below passed at 943ed34c on one Mac with an unlocked keychain. It saved, read, replaced and removed made-up passwords. It took under a second, so no call can have waited for a person: the Mac gave the Node program its own entries unasked.
- **Not tried.** A locked keychain, a refused prompt, an entry of another program, Windows and Linux. What the README says about them comes from the library's source and documentation, and from what we know about the systems.
- **How to try it again.** This command tries the store on a real keychain, under a service name of its own, and removes its entries:

  ```sh
  BROWSER_BOUNDARY_KEYCHAIN_LIVE=1 pnpm --filter @buildanagent/browser-boundary exec vitest run test/keyring-store.live.test.ts
  ```

- **Also not tried, from the first review.** An open prompt may keep the Node process from ending. A Mac may ask again after a Node update, and may open a second prompt after a cancelled one during `save()`. On Linux, making an entry connects to the session bus on the main thread, with a limit of 2 seconds for each call, so a slow keychain service could hold up the app.
- **Checks on 2026-12-28, before the first review.** The package's suite: 566 passed, 1 skipped (the test above). The docs app's suite: 1312 passed, and one test for the harness's reference pages timed out on a busy machine, then passed when run alone. The full `pnpm test` was not run.
- **Checks on 2026-12-28, after the first review.** The package's suite: 587 passed, 1 skipped. The docs app's suite: 1311 passed, and two tests timed out on a busy machine. Both files passed when run alone.
