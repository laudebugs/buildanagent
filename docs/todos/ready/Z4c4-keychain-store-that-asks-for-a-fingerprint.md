# Z4c4: A keychain store that asks for a fingerprint every time

| Field | Value |
| --- | --- |
| ID | `Z4c4` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4c1 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4c4-keychain-store-that-asks-for-a-fingerprint` |
| PR title | `feat(browser-boundary): add a store that asks for a fingerprint every time` |
| Size | L (over 400: split before you start) |
| PR | — |

## Goal

Give apps a password store where the system itself asks the person before every read, for example with a fingerprint. The store from `Z4c1` can't do that. There, only the app's approval rules decide whether the person is asked, and another script under the same Node program may be able to read the entries.

## Context

- `packages/browser-boundary/src/keyring-store.ts` (from `Z4c1`): the store on `@napi-rs/keyring`, which has no option for a fingerprint. Its README section lists the limits.
- `packages/browser-boundary/src/secret-store.ts`: the contract. `siteOf()` asks nobody, and `readPassword()` may ask.
- `packages/browser-boundary/src/testing/secret-store-conformance.ts`: the cases that every store must pass.

**What the owner decided on 2026-12-28:**

- The store that asks every time is a todo of its own, with native code of our own.

## Scope

**In scope:**

- Settle the open questions below with the owner, and split this todo.
- A store that opens no password unless the person confirms that read.

**Out of scope:**

- A change to the store from `Z4c1`.
- An app's screen for entering passwords.

## Target files

| File | Change |
| --- | --- |
| To be decided | It depends on where the native code lives, see below |

## Steps

- [ ] Research what each system offers, from its own documentation.
- [ ] Bring the open questions to the owner with options and a recommendation, and record the answers here.
- [ ] Split this todo, then build with the failing tests first.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The person refuses or cancels | An error that holds no secret, and no password |
| The signal aborts while the prompt is open | The call rejects, and the prompt closes if the system allows it |
| `siteOf()` | It asks nobody |

## Acceptance criteria

- [ ] No password can be read without the person confirming that one read.
- [ ] The store passes `secretStoreConformanceCases()`.

## Tests

To be written with the split. No test touches a real keychain unless someone switches it on.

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

- `packages/browser-boundary/README.md`: which store protects against what.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

None of these is decided:

- Which systems come first: Mac only, or Windows and Linux too?
- What happens on a computer without a fingerprint reader: the login password, or an error?
- In which language is the native code written, and in which package does it live?
- Who builds and signs the prebuilt files, and on which machines?
- Must the app itself be signed for the system to protect its entries, and what does that mean for an agent that runs under plain Node?
- Does an answer count for one read only, or for a short time as well?
- Do passwords move over from the store of `Z4c1`, and how?

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4c4`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4c4`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
