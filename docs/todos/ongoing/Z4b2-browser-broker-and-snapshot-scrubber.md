# Z4b2: Decide which sites the browser may open, and clean its snapshots

| Field | Value |
| --- | --- |
| ID | `Z4b2` |
| Status | `ongoing` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4b1 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4b2-browser-broker-and-snapshot-scrubber` |
| PR title | `feat(browser-boundary): add the broker and the snapshot scrubber` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z4b1` supplies the contract, the fake shell and the conformance suite.

## Goal

Add the broker, the part that stands between the agent and a browser shell. It opens only listed sites, stops the agent on a blocked page and removes known secrets from page snapshots before the model reads them.

## Context

- `packages/agent-safety/src/web-scope.ts`: `parseHostPattern()` and `canonicalHost()`, the syntax for hosts.
- `packages/harness/src/credentials/scrub.ts`: `scrubSecrets()` takes only a session entry and leaves fields such as `type`, `id` and `origin` as they are. `scrubString()` fits a snapshot's text, but the harness doesn't export it.
- `docs/todos/ready/Z6-cef-hybrid-views-and-electron-adapters.md`: expects the broker to block a drawer address that isn't on the list.

**What the owner decided on 2026-12-26:**

- The broker has its own list of sites for both partitions, in `Z1`'s host syntax. The permission rules must also allow the call.
- A plain 403 stops the agent on that page.

**What the owner decided on 2026-12-27:**

- An address change names its profile, so the broker knows which list applies.
- The contract calls a snapshot `PageSnapshot`: a list of elements, with nothing removed yet.

## Scope

**In scope:**

- Check every address against the list of its partition: in `navigate()`, after redirects, in `setDrawerState()` and when the shell reports a new address.
- Apply the rule the owner chooses below to `openExternal()`.
- Stop the agent on a 403, with an error and no retry.
- Remove known secrets from every text of a snapshot, and drop the values of password fields.
- Reject a login signal that carries more than cookie names.

**Out of scope** (name the todo that covers it):

- Passwords, the login check and the handoff pause (`Z4b3`).
- Uploads (`Z4c2`).

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/broker.ts` | (new) The broker |
| `packages/browser-boundary/src/redactor.ts` | (new) Snapshot scrubber |
| `packages/harness/src/credentials/index.ts` | Export `scrubString()`, if the owner chooses option A below |
| `packages/browser-boundary/src/testing/conformance.ts` | Cases for a shell behind the broker |
| `packages/browser-boundary/test/broker.test.ts`, `redactor.test.ts` | (new) Tests |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Write the broker against the fake shell.
- [ ] Write the scrubber.
- [ ] Add tests, TSDoc, the README and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A site that is not on the list, in either partition | `EGRESS_HOST_BLOCKED`, and the shell's `navigate()` is never called |
| `setDrawerState()` with an address that is not on the list | `EGRESS_HOST_BLOCKED`, and the shell is never called |
| `openExternal()` with an address the rule doesn't allow | Refused, and the shell is never called |
| A listed site redirects to one that is not | The agent is stopped, and the page's content is never returned |
| A site allowed in `public` and opened in `auth` | Blocked, unless the `auth` list names it too |
| The shell reports a 403 and no obstacle | An error; the broker doesn't retry, and no person is called |
| A snapshot with a known secret, plain, percent-encoded or in base64 | The secret is replaced, whichever field held it |
| A login signal that carries a cookie's value | Rejected |
| The shell reports a new address the agent didn't ask for | The broker checks it against the list again |

## Acceptance criteria

- [ ] The broker imports no Node module, browser global or shell library.
- [ ] No code in the package sets or changes a user agent or a request header.

## Tests

At least 12 cases across the broker and the scrubber, all offline.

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

- `packages/browser-boundary/README.md`, and the harness's README if it exports `scrubString()`.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below.

- **Before the start: how does the package remove secrets?** A: the harness exports `scrubString()`, and the package depends on the harness. B: the scrubber moves to agent-safety, which keeps the package lighter for one more refactor. Recommendation: A.
- **Before the start: which addresses may `openExternal()` open in the person's own browser?** The old todo named the method and no rule. An address can carry data out, so an agent that opens any address could leak some. A: only a listed site, or the address that the shell reported with an obstacle. B: any `https` address. Recommendation: A.

**Proposed defaults, which the owner has not decided:**

- When a snapshot can't be cleaned, the agent gets an error and no snapshot.

Names that neither a question nor a source above covers are proposals.

The permission rules and the broker's list can disagree. Both must allow a page, so a mistake in one blocks too much and never too little.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b2`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b2`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
