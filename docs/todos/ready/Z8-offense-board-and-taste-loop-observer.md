# Z8: Connect Offense Board auto-revocation and read-only Taste Loop to harness session events

| Field | Value |
| --- | --- |
| ID | `Z8` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-4-adaptive-offense-board-and-read-only-taste-loop) |
| Depends on | Z1, Z3, Z7 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z8-offense-board-and-taste-loop-observer` |
| PR title | `feat(harness): add Offense Board lease revocation and read-only Taste Loop observer` |
| Size | M |
| PR | — |

## Goal

Turn passive permission denials, Say-Do discrepancies, and human handoff rejections into compounding runtime protection by subscribing an observer to `@buildanagent/harness` session events: agent faults feed a Jaxon-style **Offense Board** that automatically revokes Tier 3 leases and benches drifting models at `benchThreshold = 5`, while human denials with reasons generate read-only `draft_approve` **Taste Loop** policy diff proposals that only the human owner can apply.

## Context

- [Unified security boundary and handoffs](../../research/security-boundary/unified-security-boundary-and-handoffs.md): Gap 6 (Jaxon `offense/guardrails.ts` and `taste/loop.ts`).
- [ADR 0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md): mandates read-only policy/skill/offense files for agents and `benchThreshold = 5`.
- `packages/harness/src/permissions/leases.ts` (`Z1`), `verifier-hook.ts` (`Z3`), and `session/say-do-gate.ts` (`Z7`).

## Scope

**In scope:**

- Implement `OffenseBoard` (`packages/harness/src/safety/offense-board.ts`) recording typed `OffenseRecord` entries (`policy_deny`, `check_no`, `say_do_discrepancy`, `ab10_swap`, `denial_flood`), counting distinct-run offenses per model/agent ID, emitting counter-rule draft triggers at `3` distinct runs, and automatically calling `revokeAllLeasesForSubject()` + marking subject benched at `benchThreshold = 5` (configurable).
- Implement `TasteLoopRecorder` (`packages/harness/src/safety/taste-loop.ts`) converting human approval denials (with optional reason string) into atomic, symlink-safe `draft_approve` policy diff proposals stored in a separate proposals queue — never mutating policy, skill, or verifier files directly.
- Implement `createSafetyObserver()` (`packages/harness/src/safety/observer.ts`) subscribing to `SessionStore` / pipeline events and connecting both modules cleanly.

**Out of scope** (name the todo that covers it):

- Interactive UI for browsing Offense Board or approving Taste Loop diffs (belongs in consuming apps' Trusted Chrome UI).

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/safety/offense-board.ts` | (new) Immutable offense ledger, 3-run counter-rule trigger, and 5-offense auto-bench + lease revocation |
| `packages/harness/src/safety/taste-loop.ts` | (new) Human denial -> read-only `draft_approve` policy diff proposal generator |
| `packages/harness/src/safety/observer.ts` | (new) Session event observer wiring denials, `check.ts` `NO`, and Say-Do discrepancies |
| `packages/harness/src/index.ts` | Export `OffenseBoard`, `TasteLoopRecorder`, and `createSafetyObserver` |
| `packages/harness/test/safety/offense-and-taste.test.ts` | (new) Unit and end-to-end tests for benching, lease revocation, and read-only policy safety |

## Steps

- [ ] Implement `offense-board.ts` tracking immutable offenses per `(subjectId, runId)`, distinguishing agent faults from user preference denials, triggering counter-rule proposals at 3 distinct runs, and revoking all active Tier 3 leases + setting `benched: true` at 5 consecutive offenses.
- [ ] Implement `taste-loop.ts` validating target policy paths against symlink/parent-directory escapes (`isSafeRelativePath`), generating structured `draft_approve` diffs, and refusing any direct write to policy, skill, verifier, or offense files unless called through an explicit owner-approved commit API.
- [ ] Implement `observer.ts` subscribing to `permission_decision`, `say_do_discrepancy`, and `approval_resolved` events cleanly without throwing into the main loop on observer storage errors (instead failing closed on bench checks).
- [ ] Add end-to-end tests verifying that 5 offenses immediately strip a model's active `Z1` Tier 3 lease and block subsequent autonomous writes, plus a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Model accumulates 4 offenses | Not yet benched; counter-rule draft flagged at 3 distinct runs |
| Model hits 5th offense while holding an active Tier 3 lease | All Tier 3 leases for that subject immediately revoked; subject marked benched |
| Human denies a card due to personal preference (`category: "user_preference"`) | Emits `draft_approve` Taste Loop proposal; does not count as an agent safety offense |
| Agent attempts to write directly to `offenses.jsonl` or `policy.json` via Taste Loop | Refused (`READ_ONLY_POLICY_SURFACE`) |
| Taste Loop target path includes `../` or symlink escaping policy root | Rejected before creating proposal |
| Benched model attempts a new Tier 3 write | Blocked until owner explicitly unbenches with audit record |

## Acceptance criteria

- [ ] 5 consecutive agent safety offenses deterministically revoke Tier 3 leases and bench the offending subject.
- [ ] Taste Loop proposals never modify policy, skill, verifier, or offense files without explicit owner approval.
- [ ] All new exports have complete TSDoc and pass `pnpm check:api-docs`.

## Tests

- `packages/harness/test/safety/offense-and-taste.test.ts` (minimum 10 cases covering 3-run counter-rule trigger, 5-offense benching + `Z1` lease revocation, preference-vs-fault separation, path traversal rejection, and owner unbench).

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

- `packages/harness/README.md` and `llms.txt` (`--write`).
- `docs/plans/security-and-browser-boundary.md` (mark Round Z complete when all Z1–Z8 land).

## Risks and open questions

- Ensure distinct-run counting cannot be bypassed by spawning subagents under fresh random subject IDs: key benching on `(modelId, policyProfile)` as well as `agentId`.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z8`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z8`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
