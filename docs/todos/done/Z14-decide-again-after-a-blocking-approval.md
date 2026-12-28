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

With `blockingApprovals()`, a run waits while a person thinks. After their answer the call runs, and no rule, lease or check looks at it again. A price may have changed in the meantime, or an owner may have added a deny rule. This todo has the policy decide such a call once more, as it already does when an approval resumes a paused turn. The owner chose on 2026-12-28 to document the gap in `Z3b` and to fix it in a todo of its own.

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

**What the owner decided later that day, after the first review:**

- Every rule that allowed a call looks again too when another gate asked about it. So an `allow` can carry `recheck`, which runs only after a person's yes. The harness's rules add it by themselves.
- A turn that continues later looks at each approved call right before that call runs, and not at all of them before the first one.
- A call that a lease had covered, but that a person was asked about anyway, uses up nothing of the daily limit, whether they say yes or no. This replaces decision 6 of `Z13`.

**What the owner decided after the second review:**

- The app gives the harness its own `recheck` once, at the start, so that it exists after a restart too. If a gate of the app wants a second look and the app hasn't set this, the turn stops with a clear error before the person is asked.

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
- The end of a run that is aborted while a gate or another hook never answers (`Z15`).

## Target files

| File | Change |
| --- | --- |
| `packages/sdk/src/hook-runner.ts`, `packages/sdk/src/loop.ts`, `packages/sdk/src/resume.ts` | Decide again after the answer, inside a run and on a resume |
| `packages/sdk/src/hooks.ts`, `packages/sdk/src/hook-checks.ts`, `packages/sdk/src/compose.ts` | The gate's side of it: what an ask or an allow carries |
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
| An app's own gate asks and carries no way to decide again | The app's gate doesn't look again, and the harness's rules do |
| Two approved calls of a resumed turn, and the first one changes what a rule reads | The second call is decided with the change |
| A person is asked about a call that a lease had counted | The lease gets its count back before they answer |
| The run is aborted while policy still decides | The run ends, nothing of the late decision is logged, and its counts are given back |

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

An `ask` or an `allow` may carry `recheck`, and the run calls it right before a call that a person allowed under `blockingApprovals()`. `continueRun()` calls its own `recheck` at the same point. The owner's decisions are those in Context.

**What was built:**

- **SDK:** `GateDecision`'s ask and allow, and `ConfirmAsk`, take a `recheck` of the type `Recheck`. A joined gate carries one `recheck` that asks every gate. `HookRunner.recheck()` is the one way to ask it, inside a run and on a resume.
- **The approved input:** every second look judges the input that the person approved, also when a gate replaced the model's.
- **`continueRun({ recheck })`:** the later look right before each call changes this function for every user of the SDK, not only for the harness.
- **Harness gate:** each ask and allow of `pipeline.gate()` carries a `recheck`, which decides the approved input with the whole pipeline and logs that decision.
- **Leases:** an internal mark, in `needs-persons-yes.ts`, tells the pipeline that the call runs only with a person's yes. A lease then asks the store whether it has room and writes nothing.
- **Counts:** when a person is asked about a call that a gate allowed, the SDK tells that gate, and the lease gives its count back. Each count has an id of its own, so giving it back twice changes nothing.
- **`createHarness({ recheck })`:** `recheckThrough()` asks it on a resume, after the pipeline. `lost-recheck.ts` watches the app's gates and stops a turn that would lose their `recheck`.
- **`interactive: false`:** the mark also turns the refusal for want of a person into a question, which the yes covers.
- **Five internal links:** `gate-links.ts` in the SDK and `sdk-links.ts` in the harness hold them. One tells a gate that a person is asked. Another tells a `recheck` who answered. The third tells the harness whether `blockingApprovals()` is among the app's hooks. The fourth tells it that a joined gate made a `recheck` from a `confirm`, so that no gate gave one. The fifth tells a resumed run which waiting calls ran in an earlier turn. All travel under registered symbols and are no public API, because the owner approved none for them.
- **Faults found in review:** a late second look no longer writes into the log after its turn has ended. An input that a gate put in place goes through the tool's schema once, so the call runs with what the person approved.

**Choices by the builder that a user could notice:**

1. A lease that expired or ran out while the person thought no longer approves the call, and the other rules decide. A changed or forbidding lease refuses it.
2. All questions of a step come first. Then each call is decided right before it runs, so a step with an approved call runs its calls one at a time. The approved calls of `continueRun({ recheck })` do too.
3. With two approvers, the second look comes once, after the handler's final answer.
4. A second look that throws refuses the call, even with `onFailure: "continue"`, and emits a `hook_error` with `hook: "recheck"`.
5. An abort ends the wait for a second look, and the call doesn't run. This holds for the `recheck` of `continueRun()` too. Without an abort there is no time limit, and the README says to set one.
6. The second look comes before the check of the approval card, inside a run and on a resume.
7. A `recheck` on a deny is an `invalid_hook_result`, so a misplaced one is noticed. When an allow's `confirm` asks without a `recheck`, the allow's own is used.
8. The model reads the same text as on a resume: the call was approved, but current policy now denies it.
9. When a resumed turn has to ask about a call again, for example because its card changed, a lease takes no count for it either, and `interactive: false` doesn't refuse it. The call can't run without a new yes.
10. A resumed call of the app's own code is corrected in the same way as a resumed turn. So is a sandbox rerun that a person approved.
11. An answer whose `by` starts with `classifier:` is no person's yes. The second look runs for it, a lease that covers the call counts it, and `interactive: false` still refuses a call that no rule covers. When the lease has no room left, the other rules decide, as for any call. The README says so.
12. An answer with no `by` counts as a person's, as before. Only a sandbox rerun refuses one, which it did already. A request that lost the answer, because an app's gate rebuilt it, counts as no person's.
13. When a quorum takes several answers, one yes of a person makes it a call that a person approved. The order of the answers doesn't matter.
14. The turn that would lose a `recheck` rejects with an `SdkError`, code `invalid_hook_result`, because that code ends a run whatever `onFailure` says. Each call of the step that surely didn't run gets a result with the outcome `not_applied`. A call that still waits for a person from an earlier turn keeps waiting, and so does a question whose tool ran. The turn gets its end in the log at once.
15. With `blockingApprovals()`, the gate's own `recheck` is asked first and that of `createHarness()` after it, unless the first has denied the call.
16. A code call and a sandbox rerun don't use the app's gates, so `createHarness({ recheck })` isn't asked about them.

**Limits:**

- A process that dies between a lease's count and the moment it is given back leaves the count taken. That errs on the safe side.
- A count also stays when a gate of the app wraps the pipeline's gate and turns its allow into an ask by itself. `composeInterceptors()` is what tells the lease.
- The `recheck` of `createHarness()` gets the request and the input, as every `Recheck` does, but not the host context.
- A `confirm` that asks right before its call may come after earlier calls of the step ran. If its `recheck` would be lost, those calls keep their effects, and the turn rejects.
- `continueRun()` without the harness can't tell that a call ran once its question was asked again, because the new request is an approval. If a gate then ends the run with an error, that call reads as not run. The harness reads it from its log.
- After a crash under `blockingApprovals()`, a resume asks only the `recheck` of `createHarness()`. Without one, the gate's own is lost without an error. The README says to set both.
- A gate, an allow's `confirm` or another hook that never answers still holds a run, even after an abort. That was so before, and `Z15` fixes it.

**Tests:** 26 in `gate-recheck.test.ts` and `resume-recheck.test.ts`, and 68 in `leases-and-approvals.test.ts` and `late-second-look.test.ts`, of which 2 are in the latter. `app-recheck.test.ts` holds 22 for the app's own `recheck`. Two cases with the real check runner are in `checks-session.test.ts`, two for sandbox reruns in `escalation.test.ts`, and three with killed or concurrent processes in `file-lease-store.test.ts`. One test runs calls in every order and shows that no order passes `maxDailyOps`.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z14`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z14`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
