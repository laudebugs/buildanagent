# Z4b1: Create the browser-boundary package with its adapter contract and broker

| Field | Value |
| --- | --- |
| ID | `Z4b1` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z1 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4b1-browser-boundary-package-and-broker` |
| PR title | `feat(browser-boundary): add the adapter contract and the broker core` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z1` supplies the host syntax and the partition names. The passwords, the login check and the handoff follow in `Z4b2`, and uploads in `Z4c2`: with them this pull request would hold well over 400 changed lines.

## Goal

Create `@buildanagent/browser-boundary`, the code that stands between the agent and any browser window. It holds the contract that every browser shell implements, and a broker that decides which sites may open, stops the agent on a blocked page and removes known secrets from page snapshots. A fake shell and a shared test suite let the later shells prove that they behave the same.

## Context

- [Chromium desktop browser shells and CEF](../../research/security-boundary/chromium-browser-shells-and-cef.md): the draft of `BrowserShellAdapter`.
- [ADR 0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md): the package, its design and the rule never to disguise the browser.
- `packages/agent-safety/src/web-scope.ts`: `parseHostPattern()` and `canonicalHost()`, the syntax for hosts.
- `packages/harness/src/credentials/scrub.ts`: `scrubSecrets()` takes only a session entry and leaves fields such as `type`, `id` and `origin` as they are. `scrubString()` fits a snapshot's text, but the harness doesn't export it.

**What the owner decided on 2026-12-26:**

- The shell names the obstacle on a page, such as `captcha` or `login`. A plain 403 stops the agent on that page.
- The broker has its own list of sites for both partitions, in `Z1`'s host syntax. The permission rules must also allow the call.
- Not asked, so the old todo's default stands: the package stays private until `Z6` passes.

## Scope

**In scope:**

- Add the workspace package, private, with a portable `.` entry and a `./testing` entry.
- Define the whole adapter contract, with an optional `obstacle` in the result of `navigate()`, so later shells are written against one version.
- Build the broker: the site list for `public` and `auth`, the check of the final address after redirects, the stop on a 403, and the check that a login signal carries cookie names and no values.
- Remove known secrets from every text of a snapshot, and drop the values of password fields.
- Add a fake shell and a conformance suite that any adapter can run.

**Out of scope** (name the todo that covers it):

- Passwords, the login check and the handoff pause (`Z4b2`).
- The system keychain (`Z4c1`) and uploads (`Z4c2`).
- The shells (`Z5`, `Z6`, `Z6b`) and the bridge protocol, which `Z6` defines.

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/` | (new) Package files, `README.md`, `test/setup.ts` |
| `packages/browser-boundary/src/adapter.ts` | (new) `BrowserShellAdapter` and its types |
| `packages/browser-boundary/src/broker.ts` | (new) The broker |
| `packages/browser-boundary/src/redactor.ts` | (new) Snapshot redaction |
| `packages/browser-boundary/src/testing/` | (new) Fake shell and conformance suite |
| `packages/harness/src/credentials/index.ts` | Export `scrubString()`, if the owner agrees |
| `pnpm-workspace.yaml`, `.dependency-cruiser.json`, `knip.jsonc`, `AGENTS.md` | Register the package |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Add the package with the layout of the existing ones, and the `source` export condition of ADR 0050.
- [ ] Write the adapter contract, then the fake shell, then the broker against it.
- [ ] Write the conformance suite as a function that takes an adapter factory.
- [ ] Add tests, TSDoc and the README. The package is private, so only a change to the harness needs a changeset.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A site that is not on the list, in either partition | `EGRESS_HOST_BLOCKED`, and the shell's `navigate()` is never called |
| A listed site redirects to one that is not | The agent is stopped, and the page's content is never returned |
| A site allowed in `public` and opened in `auth` | Blocked, unless the `auth` list names it too |
| The shell reports a 403 and no obstacle | An error; the broker doesn't retry, and no person is called |
| A snapshot with a known secret, plain, percent-encoded or in base64 | The secret is replaced, whichever field held it |
| A login signal that carries a cookie's value | Rejected |
| The shell reports a new address the agent didn't ask for | The broker checks it against the list again |

## Acceptance criteria

- [ ] The broker and the adapter contract import no Node module, browser global or shell library.
- [ ] The fake shell passes the conformance suite, and a broken fake fails it.
- [ ] No code in the package sets or changes a user agent or a request header.
- [ ] The package is marked private and stays out of the release.

## Tests

At least 14 cases across the broker, the redactor and the conformance suite, all offline.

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

- `packages/browser-boundary/README.md`, `AGENTS.md` (Layout) and the harness's README if it exports `scrubString()`.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below. Names in this todo that no question covers are proposals.

- **Before the start: which obstacles can a shell name?** Recommendation: `login`, `mfa`, `captcha`, `payment` and `oauth`, and nothing for an unknown block. `edge_block`, which the old todo listed, is a plain 403 and so no obstacle. Video that the shell can't play is no obstacle either: `openExternal` covers it.
- **Before the start: how does the package remove secrets?** A: the harness exports `scrubString()`, and the package depends on the harness. B: move the scrubber to agent-safety, for one more refactor. Recommendation: A.
- **What if a snapshot can't be cleaned?** Recommendation: return an error and no snapshot.

The permission rules and the broker's list can disagree. Both must allow a page, so a mistake in one blocks too much and never too little.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b1`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b1`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
