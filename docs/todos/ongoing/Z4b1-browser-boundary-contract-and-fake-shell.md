# Z4b1: Create the browser-boundary package with its adapter contract

| Field | Value |
| --- | --- |
| ID | `Z4b1` |
| Status | `ongoing` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z1 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4b1-browser-boundary-contract-and-fake-shell` |
| PR title | `feat(browser-boundary): add the adapter contract, a fake shell and a conformance suite` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z1` supplies the partition names. The broker follows in `Z4b2`, the passwords and handoffs in `Z4b3` and uploads in `Z4c2`: together they would hold well over 400 changed lines.

## Goal

Create `@buildanagent/browser-boundary`, the package that will stand between the agent and any browser window. This first part holds the contract that every browser shell implements, a fake shell for tests, and a shared test suite with which each later shell proves that it keeps the contract.

## Context

- [Chromium desktop browser shells and CEF](../../research/security-boundary/chromium-browser-shells-and-cef.md): the draft of `BrowserShellAdapter`.
- [ADR 0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md): the package, its design and the rule never to disguise the browser.
- `packages/harness/src/permissions/types.ts`: `WebPartition`, `public` or `auth`.
- The todo `Z4` that this one replaces, in git history: its list of reasons for a handoff.

**What the owner decided on 2026-12-26:**

- The shell names the obstacle on a page, such as `captcha` or `login`. A plain 403 stops the agent on that page.

**What the owner decided on 2026-12-27:**

- The package is published to npm right away. This overrules the proposed default, which kept it private until `Z6` passed.

## Scope

**In scope:**

- Add the workspace package, published to npm like the others, with a portable `.` entry and a `./testing` entry.
- Define the adapter contract: navigation, the drawer, the pushed address, snapshots, blind text, uploads, the login signal and `openExternal()`. `Z4b3` adds the method that shows a handoff.
- Give the result of `navigate()` an optional `obstacle`: its kind and an optional address to open outside. The kinds are `Z4`'s list, `login`, `mfa`, `payment`, `captcha` and `oauth`. `edge_block` is gone, because a plain 403 names no obstacle.
- Add a fake shell that a test can script, and a conformance suite that takes an adapter factory.

**Out of scope** (name the todo that covers it):

- The broker and the snapshot scrubber (`Z4b2`).
- Passwords, the login check and the handoff pause (`Z4b3`).
- The system keychain (`Z4c1`) and uploads (`Z4c2`).
- The shells (`Z5`, `Z6`, `Z6b`) and the bridge protocol, which `Z6` defines.

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/package.json`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `test/setup.ts`, `README.md` | (new) The package |
| `packages/browser-boundary/src/adapter.ts`, `src/index.ts` | (new) `BrowserShellAdapter` and its types |
| `packages/browser-boundary/src/testing/fake-shell.ts`, `conformance.ts`, `index.ts` | (new) Fake shell and conformance suite |
| `packages/browser-boundary/test/conformance.test.ts` | (new) The suite over the fake shell and over broken fakes |
| `AGENTS.md` | Add the package to Layout |
| `knip.jsonc` | An entry, only if `pnpm check:unused` needs one |

## Steps

- [ ] Add the package with the layout of the existing ones, and the `source` export condition of ADR 0050. The workspace and the dependency rules already cover every folder in `packages/`.
- [ ] Write the adapter contract, then the fake shell.
- [ ] Write the conformance suite as a function that takes an adapter factory.
- [ ] Add tests, TSDoc and the README. Add a changeset (`pnpm changeset`), because the package is published.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A shell reports a page that needs a login | The result holds the obstacle `login` |
| A shell reports a 403 and no obstacle | The result holds the status alone |
| An obstacle whose kind isn't on the list | The suite fails that shell |
| A shell's login signal carries a cookie's value | The suite fails that shell |
| A listener for the address is removed | It is called no more |
| A fake shell with one broken method | The suite names that method |

## Acceptance criteria

- [ ] The contract imports no Node module, browser global or shell library.
- [ ] The fake shell passes the suite, and each broken fake fails it.
- [ ] The package is published to npm, and a release of the other packages can't fail because npm isn't set up for this one.

## Tests

At least 8 cases over the fake shell and broken fakes, all offline.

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

- `packages/browser-boundary/README.md` and `AGENTS.md` (Layout).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

No question for the owner is open.

Names that neither a question nor a source above covers are proposals.

`Z5` and `Z6` may need the contract to change. The package is public from the start, so such a change can break a user.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b1`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b1`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
