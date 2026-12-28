# Z14: Decide a call again after a blocking approval

| Field | Value |
| --- | --- |
| ID | `Z14` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z13, Z3b |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z14-decide-again-after-a-blocking-approval` |
| PR title | `feat(sdk): decide a call again after a blocking approval` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z13` added the second decision right before a call that a lease allowed, and `Z3b` added the checks that a second decision runs again.

## Goal

With `blockingApprovals()`, a run waits while a person thinks. After their answer the call runs, and no rule, lease or check looks at it again. A price may have changed in the meantime, or an owner may have added a deny rule. This todo has the policy decide such a call once more, as it already does when an approval resumes a paused turn. The owner chose on 2026-12-28 to document the gap in `Z3b` and to fix it in a todo of its own, in the SDK.

## Context

**What the owner decided on 2026-12-28:**

- The second decision comes right before the call runs, so it also sees what an earlier call of the step changed.
- Deny rules and other fixed rules apply in it too, not only the checks.
- When a check can't decide at that point, the person's answer counts and the call runs. A check's `NO` still refuses it.
- When another rule asks at that point, the person's answer counts too, and they aren't asked twice. A deny still stops the call.
- The ask carries the way to decide again. The harness's own rules add it by themselves. An app's own gate that doesn't add it keeps today's behaviour.
- The ask carries it as `recheck`. It gets the approved input and can only allow or forbid, like the `recheck` of `continueRun()`.
- When `composeInterceptors()` joins two gates, both look again after the person's yes, and a deny from either one stops the call.
- A call that a person approved doesn't use up a lease's daily limit. A resumed turn is corrected too.
- With `interactive: false`, the person's yes counts when nothing forbids the call at the second look. A resumed turn is corrected too.

**Where the code is today:**

- `packages/sdk/src/hook-runner.ts`: `#waitFor()` checks the answer's signature and, where the run has cards, builds the card again right before the call. It asks no gate again. `#confirm()` asks an allow's `confirm`, and an ask from it goes through `#waitFor()` too.
- `packages/sdk/src/resume.ts`: `continueRun()` takes a `recheck` function, which can turn an approval into a denial.
- `packages/harness/src/session/runner.ts`: `recheckThrough()` is the harness's `recheck`. It decides the call with the whole pipeline, and only a deny stops it. `withStickyAllowances()` wraps the pipeline's gate.
- `packages/harness/src/permissions/pipeline.ts`: `gate()` returns an ask without a way to decide again.

## Scope

**In scope:**

- After an allowed answer to `blockingApprovals()`, decide the call again right before it runs, with the fixed rules and the checks. A deny blocks it.
- Cover an ask of the gate and an ask from an allow's `confirm`.
- Have the harness's pipeline use it, and log the second decision.
- Remove the limit from the docs that `Z3b` wrote.

**Out of scope:**

- A second look at a call that a rule allowed without a question. The owner chose in `Z3b` to document that limit.
- The resume of a paused turn, which decides again already. Two of its decisions changed after all, by the owner's choice: see the last two points of Context.

## Target files

| File | Change |
| --- | --- |
| `packages/sdk/src/hook-runner.ts` | Decide again after the answer |
| `packages/sdk/src/hooks.ts`, `packages/sdk/src/hook-checks.ts`, `packages/sdk/src/compose.ts` | The gate's side of it: what an ask carries |
| `packages/harness/src/permissions/pipeline.ts`, `packages/harness/src/session/runner.ts` | Supply the second decision |
| `packages/sdk/test/`, `packages/harness/test/session/checks-session.test.ts` | Tests |

## Steps

- [x] Get the owner's approval of the name and shape of what an ask carries, because it is public API.
- [x] Write the failing tests: a check's `NO` and a deny rule that arrive while the person thinks.
- [x] Build the second decision in the SDK, then use it in the pipeline's gate.
- [x] Update the docs and TSDoc, and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A check says `NO` after the person allowed the call | The call is refused, and the model reads why |
| A deny rule or a lease refuses the call after the person allowed it | The call is refused |
| The person denies the call | Nothing is decided again |
| The second decision throws | The call is refused |
| A lease's second look asks, and the person allows the call | The call is decided again too |
| Two calls of one step wait, and the first one changes the price | The second call is decided with the new price |
| A check can't decide at the second decision | The person's answer counts, and the call runs |
| Another rule than the first asks at the second decision | The person's answer counts, and they aren't asked again |
| An app's own gate asks and carries no way to decide again | The call runs after the answer, as before |

## Acceptance criteria

- [x] No call runs after a blocking approval when the second decision denies it.
- [x] An approved call never asks the same question twice.
- [x] A run without `blockingApprovals()` behaves as before.

## Tests

At least one test for each edge case: the SDK's with a scripted model and gate, and the harness's with the pipeline and a check.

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

- `packages/sdk/README.md`, `packages/harness/README.md` and both `llms.txt` (`--write`).
- The permissions guide in `apps/docs/src/content/docs/harness/`, and its copy in `packages/harness/docs/guides/`.
- The TSDoc of `createChecks()`, `GateDecision` and `blockingApprovals()`.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner has answered the questions about behaviour; the answers are in Context.

A second decision runs the checks again, and each starts a process, which took 0.13 to 0.28 seconds in our test.

## Implementation Record

An `ask` may carry `recheck`, and the run calls it right before a call that a person allowed under `blockingApprovals()`. The owner's decisions are those in Context.

**What was built:**

- **SDK:** `GateDecision`'s ask and `ConfirmAsk` take a `recheck` of the type `Recheck`. `recheck.ts` holds the part that `continueRun()` and the hook runner share. A joined ask carries one `recheck` that asks every gate.
- **Harness gate:** each ask of `pipeline.gate()` carries a `recheck`, which decides the approved input with the whole pipeline and logs that decision.
- **Leases:** an internal mark, in `needs-persons-yes.ts`, tells the pipeline that the call runs only with a person's yes. A lease then asks the store whether it has room and writes nothing. So no count can be given back twice, and a crash leaves none behind.
- **`interactive: false`:** the mark also turns the refusal for want of a person into a question, which the yes covers.

**Choices by the builder that a user could notice:**

1. A lease that expired or ran out while the person thought no longer approves the call, and the other rules decide. A changed or forbidding lease refuses it.
2. All questions of a step come first. Then each call is decided right before it runs, so a step with an approved call runs its calls one at a time.
3. With two approvers, the second look comes once, after the handler's final answer.
4. A second look that throws refuses the call, even with `onFailure: "continue"`, and emits a `hook_error` with `hook: "recheck"`.
5. An abort ends the wait for a second look, and the call doesn't run. Without an abort there is no time limit, and the README says to set one.
6. The second look comes before the check of the approval card, as on a resume.
7. A `recheck` on an allow or a deny is an `invalid_hook_result`, so a misplaced one is noticed.
8. The model reads the same text as on a resume: the call was approved, but current policy now denies it.
9. When a resumed turn has to ask about a call again, for example because its card changed, a lease takes no count for it either, and `interactive: false` doesn't refuse it. The call can't run without a new yes.
10. A resumed call of the app's own code is corrected in the same way as a resumed turn.

**Limits:**

- A lease may approve and count a call at the first look while an app's own gate asks about it. That count stays, as it did before, because the lease approved the call by itself.
- The harness takes every allow for a person's, also one that an app gave through a classifier.
- A sandbox rerun that a person approved is decided as before. This todo didn't change it.
- A gate, an allow's `confirm` or the `recheck` of `continueRun()` that never answers still holds a run, even after an abort. That was so before, and it needs a fix of its own.

**Tests:** 13 cases in `gate-recheck.test.ts`; 17 more in `leases-and-approvals.test.ts`; 2 with the real check runner in `checks-session.test.ts`; and 2 with killed and concurrent processes in `file-lease-store.test.ts`. For each of the last two decisions, the cases for `blockingApprovals()`, a resumed turn and a resumed code call failed before the fix.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z14`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z14`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
