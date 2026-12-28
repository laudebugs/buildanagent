# Z14: Decide a call again after a blocking approval

| Field | Value |
| --- | --- |
| ID | `Z14` |
| Status | `ready` |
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
- The resume of a paused turn, which decides again already.

## Target files

| File | Change |
| --- | --- |
| `packages/sdk/src/hook-runner.ts` | Decide again after the answer |
| `packages/sdk/src/hooks.ts`, `packages/sdk/src/hook-checks.ts`, `packages/sdk/src/compose.ts` | The gate's side of it, as the owner chooses below |
| `packages/harness/src/permissions/pipeline.ts`, `packages/harness/src/session/runner.ts` | Supply the second decision |
| `packages/sdk/test/`, `packages/harness/test/session/checks-session.test.ts` | Tests |

## Steps

- [ ] Get the owner's answers to the two open questions below before writing code.
- [ ] Write the failing tests: a check's `NO` and a deny rule that arrive while the person thinks.
- [ ] Build the second decision in the SDK, then use it in the pipeline's gate.
- [ ] Update the docs and TSDoc, and add a changeset (`pnpm changeset`).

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
| Another rule than the first asks at the second decision | As the owner chooses below |

## Acceptance criteria

- [ ] No call runs after a blocking approval when the second decision denies it.
- [ ] An approved call never asks the same question twice.
- [ ] A run without `blockingApprovals()` behaves as before.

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

The owner decides both questions below before the start.

- **How does the run ask for the second decision?** A: an ask may carry a `confirm`, as an allow can today, and the pipeline's gate always gives one. A gate that an app wrote itself is asked again only if it gives one too. B: the run calls every gate again after the answer. Apps then need no change, but a gate that counts or logs calls does so twice. Recommendation: A.
- **What if another rule asks at the second decision?** For example, the person answered a check's question, and now an ask rule matches. A: the person's answer counts and the call runs, as it does when a check can't decide. B: the new question goes to the person too. Recommendation: A.

A second decision runs the checks again, and each starts a process, which took 0.13 to 0.28 seconds in our test.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z14`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z14`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
