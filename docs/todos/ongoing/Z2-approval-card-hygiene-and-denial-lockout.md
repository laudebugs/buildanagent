# Z2: Harden approval cards with bidi hygiene, closed host descriptors, and 3-denial flood lockout

| Field | Value |
| --- | --- |
| ID | `Z2` |
| Status | `ongoing` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | None |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z2-approval-card-hygiene-and-denial-lockout` |
| PR title | `feat(agent-safety): add bidi hygiene, closed approval cards, and 3-denial lockout` |
| Size | M |
| PR | — |

## Goal

Eliminate approval-card spoofing and approval-fatigue spamming by rejecting Unicode bidirectional and control characters across approval card fields, enforcing closed canonical host-only card descriptors (zero untrusted LLM prose), and adding a 3-denial flood lockout per session/case in `createApprovals()`.

## Context

- [Unified security boundary and handoffs](../../research/security-boundary/unified-security-boundary-and-handoffs.md): Gap 4 (card hygiene from `finagent` and Harmattan's `ledger.mjs`).
- [ADR 0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md): mandates closed canonical cards and 3-denial lockout.
- `packages/agent-safety/src/pending.ts` and `packages/agent-safety/src/plan-approval.ts`: existing signed request and plan approval records.
- `packages/harness/src/session/approvals.ts`: existing approval manager and session resolution ledger.

## Scope

**In scope:**

- Add `assertSafeCardText()` and `CanonicalApprovalCard` descriptor builder in `packages/agent-safety/src/card-hygiene.ts`, rejecting Unicode bidi overrides (`U+202A`–`U+202E`, `U+2066`–`U+2069`, `U+200E`, `U+200F`, `U+061C`), C0/C1 control characters, zero-width spoofing chars, and over-length whitespace padding.
- Bind `cardHash` (SHA-256 of canonical host-extracted fields) into `SignedPendingRequest` verification so post-approval or preview-to-dispatch card drift fails closed (`AB10` / `card_mismatch`).
- Add configurable `maxConsecutiveDenials` (default `3`) in `packages/harness/src/session/approvals.ts`, returning typed `APPROVAL_DENIAL_FLOOD` lockouts until explicitly reset by the human owner.

**Out of scope** (name the todo that covers it):

- Rendering the Trusted Chrome drawer UI inside Chrome Side Panel or CEF (`Z5`, `Z6`, `Z6b`).
- Feeding denial lockouts into the Offense Board (`Z8`).

## Target files

| File | Change |
| --- | --- |
| `packages/agent-safety/src/card-hygiene.ts` | (new) Unicode bidi/control validator and closed `CanonicalApprovalCard` builder |
| `packages/agent-safety/src/pending.ts` | Optional signed `cardHash` binding and card hygiene enforcement |
| `packages/agent-safety/src/index.ts` | Export card hygiene helpers and types |
| `packages/agent-safety/test/card-hygiene.test.ts` | (new) Unit tests for bidi, control chars, padding, and `cardHash` tampering |
| `packages/harness/src/session/approvals.ts` | Add per-case consecutive denial counter and `APPROVAL_DENIAL_FLOOD` lockout |
| `packages/harness/test/session/approvals-lockout.test.ts` | (new) Tests verifying 3-denial lockout, reset on approve, and owner unlock |

## Steps

- [ ] Implement `assertSafeCardText()` and `buildCanonicalApprovalCard()` in `packages/agent-safety/src/card-hygiene.ts` with closed schema keys (`action`, `merchantOrTarget`, `amount`, `currency`, `targetUrl`, `artifactSha256`, `stateFingerprint`) and zero free-form agent summary fields.
- [ ] Extend `signPending()` / `verifyPending()` in `packages/agent-safety/src/pending.ts` to bind optional `cardHash` without breaking existing callers that omit it, and reject tampered or mismatched cards.
- [ ] Update `createApprovals()` in `packages/harness/src/session/approvals.ts` to track consecutive denials per `(sessionId, caseId)` and reject a 4th challenge with `APPROVAL_DENIAL_FLOOD` until the owner calls `unlockDenialLockout()`.
- [ ] Add complete unit tests and TSDoc for all new exports, plus a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Title containing Right-to-Left Override `U+202E` (`"Pay \u202E05$"`) | Rejected with `unsafe_card_text` |
| Field containing NUL (`\u0000`) or ESC (`\u001b`) | Rejected with `unsafe_card_text` |
| Field padded with 80 trailing spaces to push real amount off-screen | Rejected with `unsafe_card_padding` |
| Unknown/unlisted prose key passed into `buildCanonicalApprovalCard()` | Rejected (closed schema) |
| 3 consecutive denials on the same case followed by 4th request | 4th request immediately refused with `APPROVAL_DENIAL_FLOOD` |
| 2 denials followed by 1 human approval | Counter resets to `0` |
| Agent attempts to call `unlockDenialLockout()` without owner identity | Refused |

## Acceptance criteria

- [ ] Bidi, control, zero-width, and padding attacks fail closed before signing or displaying any card.
- [ ] 3 consecutive denials lock out further prompts for that case until owner unlock.
- [ ] Existing `pending.ts` and `approvals.ts` tests remain green.

## Tests

- `packages/agent-safety/test/card-hygiene.test.ts` (minimum 10 cases covering every Unicode class, closed keys, and `cardHash` verification).
- `packages/harness/test/session/approvals-lockout.test.ts` (minimum 6 cases covering threshold, reset, persistence across reload, and owner unlock).

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm check:deps
pnpm check:ids
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/agent-safety/README.md` and `llms.txt` (`--write`).
- `packages/harness/README.md` and `llms.txt` (`--write`).

## Risks and open questions

- Confirm whether `pending.ts` `cardHash` uses an optional v2 signature envelope or appends deterministically when present so existing stored v1 pauses stay verifiable.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z2`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z2`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
