# N56: Remove overlapping secrets together in the two hosted sandboxes

| Field | Value |
| --- | --- |
| ID | `N56` |
| Status | `ready` |
| Plan | [Harness plan §4.8](../../plans/build-harness.md#48-stage-8-makes-the-harness-portable-to-cloudflare-aws-and-vercel-added-2026-11-18) |
| Depends on | None |
| ADRs | None |
| Branch | `todo/N56-overlapping-secrets-in-sandboxes` |
| PR title | `fix(harness): remove overlapping secrets together in the hosted sandboxes` |
| Size | S |
| PR | — |

## Goal

When two known secrets overlap in a text, leave no part of either. Today two places in the hosted sandboxes replace the first secret and leave the end of the second.

## Context

- `packages/harness/src/sandbox/cloudflare/redact-stream.ts`: `redactingStream()` cleans the body of an answer before it enters the sandbox. It goes on after the end of each match, so it never sees a secret that began inside one.
- `packages/harness/src/sandbox/vercel/handle.ts`: `redactBytes()` cleans what `readFile()` returns. It replaces one secret after the other, so the first one takes the start of the second away. A short secret can also match inside the `[REDACTED]` of an earlier one.
- `packages/agent-safety/src/secrets.ts`: `scrubString()`, `scrubCutString()` and `scrubValue()` find all matches first and join the ones that overlap. `Z4b2` made that change and left the two places above alone.
- **Measured** on 2026-12-28 with `redactingStream()` and the secrets `abcdefgh` and `efghijkl`: the text `x abcdefghijkl y` becomes `x [REDACTED]ijkl y`. `scrubString()` gives `x [REDACTED] y`. One secret that overlaps itself does the same: `ab-key-ab-key-ab` keeps `-key-ab`.
- `redactBytes()` was read and not run.

## Scope

**In scope:**

- Both functions, and tests that fail without the fix.

**Out of scope** (name the todo that covers it):

- More spellings of a secret. Both functions already take theirs from `secretForms()`.
- A secret in lower case in the host of an address, which `secretForms()` leaves out.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/sandbox/cloudflare/redact-stream.ts` | Hold a match back until no other can overlap it |
| `packages/harness/src/sandbox/vercel/handle.ts` | Find all matches first, then replace them |
| `packages/harness/test/sandbox/cloudflare.test.ts`, `vercel.test.ts` | The cases below |

## Steps

- [ ] Write a test for each edge case, and see the ones marked "leaks today" fail.
- [ ] Fix both functions.
- [ ] Add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Two secrets that overlap (leaks today) | One `[REDACTED]`, and nothing of either |
| One secret that overlaps itself (leaks today) | One `[REDACTED]` |
| Two overlapping secrets, split over chunks at every possible byte (leaks today) | The same text as in one chunk |
| Two secrets side by side | One `[REDACTED]` each |
| A secret `RED` beside another one, in a file | No match inside a mark |
| A file or body that isn't text | Every other byte unchanged |

## Acceptance criteria

- [ ] For the same text and `secretForms()` spellings, both functions remove what `scrubString()` removes.
- [ ] The stream holds back no more than it needs to decide on a match.

## Tests

At least one case for each row above, all offline.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

None, unless a README describes the old behaviour by then.

## Risks and open questions

None for the owner. A long run of overlapping matches could make the stream hold back a lot. It needs to keep only where the run began, because the run becomes one mark.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim N56`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish N56`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
