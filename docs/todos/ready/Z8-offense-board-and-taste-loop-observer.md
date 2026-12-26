# Z8: Connect Offense Board auto-revocation and read-only Taste Loop to harness session events

| Field | Value |
| --- | --- |
| ID | `Z8` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-4-adaptive-offense-board-and-read-only-taste-loop) |
| Depends on | Z1, Z3b, Z7c3 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z8-offense-board-and-taste-loop-observer` |
| PR title | `feat(harness): add Offense Board lease revocation and read-only Taste Loop observer` |
| Size | M |
| PR | — |

**Dependency note:** `Z3` and `Z7` were split on 2026-12-26. This todo needs the check verdicts of `Z3b` (the rule `check:<id>`) and the `say_do_discrepancy` of `Z7c3`, and neither receipts nor held replies.

## Goal

Turn passive permission denials, Say-Do discrepancies, and human handoff rejections into compounding runtime protection by subscribing an observer to `@buildanagent/harness` session events: agent faults feed a Jaxon-style **Offense Board** that automatically revokes Tier 3 leases and benches drifting models at `benchThreshold = 5`, while human denials with reasons generate read-only `draft_approve` **Taste Loop** policy diff proposals that only the human owner can apply.

## Context

- [Unified security boundary and handoffs](../../research/security-boundary/unified-security-boundary-and-handoffs.md): Gap 6 (Jaxon `offense/guardrails.ts` and `taste/loop.ts`).
- [ADR 0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md): mandates read-only policy/skill/offense files for agents and `benchThreshold = 5`.
- `packages/harness/src/permissions/leases.ts` (`Z1`), `checks.ts` (`Z3b`), and `session/say-do.ts` (`Z7c2`), which `Z7c3` runs after each reply.

## Scope

**In scope:**

- Implement portable `OffenseBoard` (`packages/harness/src/safety/offense-board.ts`) recording typed `OffenseRecord` entries (`policy_deny`, `check_no`, `say_do_discrepancy`, `ab10_swap`, `denial_flood`) and counting **distinct offending runs** per subject key `(modelId, policyProfile, agentId)` (multiple faults in the same `runId` count once): emitting a counter-rule draft trigger at `counterRuleThreshold = 3` distinct offending runs, and calling `revokeAllLeasesForSubject()` plus setting `benched: true` at `benchThreshold = 5` distinct offending runs (reset only on explicit owner unbench).
- Implement portable `TasteLoopRecorder` (`packages/harness/src/safety/taste-loop.ts`) converting human approval denials (with optional reason string) into `draft_approve` policy diff proposals validated with pure relative-path checks (`isSafeRelativePath`) and persisted through an injected `ProposalStore` interface — never mutating policy, skill, or verifier files directly.
- Implement Node-only filesystem persistence (`packages/harness/src/safety/node.ts`, exported strictly from `@buildanagent/harness/safety/node` matching `./permissions/node` and `./memory/node`) providing `fileProposalStore()` with `node:fs` `realpathSync` symlink-escape checks and atomic writes.
- Implement portable `createSafetyObserver()` (`packages/harness/src/safety/observer.ts`) subscribing to `SessionStore` / pipeline events and connecting both modules cleanly.

**Out of scope** (name the todo that covers it):

- Interactive UI for browsing Offense Board or approving Taste Loop diffs (belongs in consuming apps' Trusted Chrome UI).

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/safety/offense-board.ts` | (new) Portable immutable offense ledger, 3 distinct-run counter-rule trigger, and 5 distinct-run auto-bench + lease revocation |
| `packages/harness/src/safety/taste-loop.ts` | (new) Portable human denial -> read-only `draft_approve` policy diff proposal generator over `ProposalStore` |
| `packages/harness/src/safety/node.ts` | (new) Node-only `./safety/node` entry: `fileProposalStore()` with `realpathSync` symlink containment and atomic writes |
| `packages/harness/package.json` | Add the `./safety/node` entry to `exports` and `publishConfig.exports` |
| `packages/gateway/test/portability.test.ts` | List `safety/node.ts` in `nodeOnlyFiles` |
| `packages/harness/src/safety/observer.ts` | (new) Portable session event observer wiring denials, `check.ts` `NO`, and Say-Do discrepancies |
| `packages/harness/src/index.ts` | Export `OffenseBoard`, `TasteLoopRecorder`, `ProposalStore`, and `createSafetyObserver` (Node-only store stays in `./safety/node`) |
| `packages/harness/test/safety/offense-and-taste.test.ts` | (new) Unit and end-to-end tests for benching, lease revocation, and read-only policy safety |

## Steps

- [ ] Implement portable `offense-board.ts` tracking immutable offenses per `(modelId, policyProfile, agentId)` keyed by `runId` (deduplicating multiple faults within the same run), distinguishing agent faults from user preference denials, triggering counter-rule proposals at `3` distinct offending runs, and revoking all active Tier 3 leases + setting `benched: true` at `5` distinct offending runs.
- [ ] Implement portable `taste-loop.ts` with pure `isSafeRelativePath` checks and an injected `ProposalStore` (zero `node:*` imports), plus `packages/harness/src/safety/node.ts` (`./safety/node`) adding `realpathSync` symlink-escape protection and atomic proposal writes while refusing any direct write to policy, skill, verifier, or offense files unless called through an explicit owner-approved commit API.
- [ ] Implement `observer.ts` subscribing to `permission_decision`, `say_do_discrepancy`, and `approval_resolved` events cleanly without throwing into the main loop on observer storage errors (instead failing closed on bench checks).
- [ ] Add end-to-end tests verifying that 5 distinct offending runs immediately strip a model's active `Z1` Tier 3 lease and block subsequent autonomous writes (while multiple faults inside a single `runId` count only once), plus a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Model accumulates offenses across 4 distinct runs | Not yet benched; counter-rule draft flagged at 3 distinct runs |
| Model hits 5 faults all inside the same `runId` | Counts as 1 distinct offending run (not benched) |
| Model hits a 5th distinct offending run while holding an active Tier 3 lease | All Tier 3 leases for that subject immediately revoked; subject marked benched |
| Human denies a card due to personal preference (`category: "user_preference"`) | Emits `draft_approve` Taste Loop proposal; does not count as an agent safety offense |
| Agent attempts to write directly to `offenses.jsonl` or `policy.json` via Taste Loop | Refused (`READ_ONLY_POLICY_SURFACE`) |
| Taste Loop target path includes `../` or symlink escaping policy root (`fileProposalStore()`) | Rejected before creating proposal |
| Benched model attempts a new Tier 3 write | Blocked until owner explicitly unbenches with audit record |

## Acceptance criteria

- [ ] 5 distinct offending runs deterministically revoke Tier 3 leases and bench the offending subject, and portable `src/safety/*.ts` files carry zero `node:*` imports (`portability.test.ts` green).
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
- `docs/plans/security-and-browser-boundary.md` (mark Round Z complete when every todo of the plan has landed).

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
