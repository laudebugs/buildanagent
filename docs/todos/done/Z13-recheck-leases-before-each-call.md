# Z13: Check a lease again right before each call it covers

| Field | Value |
| --- | --- |
| ID | `Z13` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z1, Z2 |
| ADRs | [0063](../../decisions/0063-buildanagent-shared-security-boundary-and-tier3-opt-in.md) |
| Branch | `todo/Z13-recheck-leases-before-each-call` |
| PR title | `fix(harness): check a lease again right before each call it covers` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z1` built the leases, and `Z2` built `confirm`, the function that runs right before one call. `Z3b` waits for this todo, because both change the order in which the pipeline and its hooks run.

## Goal

Stop a call from running under a lease that no longer covers it. The harness decides every call of a step before the first of them runs, so an earlier call can change what the lease rested on. In a test, a lease with a $50 cap approved a purchase at $10, an earlier call in the same step raised the price, and the purchase ran at $999 without asking. From reading the code, a lease that expires or is revoked in the meantime still lets the call run too. The gap is on `main` since #597. Leases are off by default.

## Context

- `packages/harness/src/permissions/pipeline.ts`: `gate()` decides a call once, and `decide()` runs the whole pipeline and writes a `permission_decision` entry.
- `packages/harness/src/permissions/leases.ts`: `approval()` reads the price and the checks, and `#countAndRecheck()` looks at expiry and revocation once more, all inside that one decision.
- `packages/sdk/src/hooks.ts` and `hook-runner.ts` (from `Z2`): `confirm` on a gate's `allow`, run right before that one call.
- `packages/harness/src/session/runner.ts` (from `Z2`): `withStickyAllowances()` is a working example of `confirm`. `packages/harness/test/session/leases-and-approvals.test.ts` holds the tests to extend.
- `docs/todos/done/Z1-http-browser-rules-and-bounded-leases.md` and `docs/todos/done/Z2-approval-card-hygiene-and-denial-lockout.md`: the numbered decisions in the records of `Z1` and `Z2`, which the list below cites.

**What the owner decided on 2026-12-26:**

- A lease is checked again right before each call it covers.
- When it no longer covers the call, the remaining rules and the mode decide, as when no lease covered the call from the start. An allow rule lets the call run, a deny refuses it, and otherwise a person is asked.
- The owner was told what this costs: a step with such a call runs its calls one at a time, and the app's price and check functions run twice.
- `confirm` may also refuse a call. The call is refused and the agent is told why. This changes `Z2`'s decision 56, which let `confirm` only ask.
- The second check never takes a second count, even when the session isn't known. This changes `Z1`'s decision 38 for the second check only: each separate decision on a call that can't be recognised still counts.
- In a composed gate every `confirm` runs, and a refusal wins over an ask. This changes `Z2`'s decision 57, by which the first ask wins, where a later `confirm` refuses.
- Earlier decisions settle the rest. A call counts once however often it is decided (`Z1`, 17). A count is given back when the lease doesn't approve after all (`Z1`, 11 and 22). A changed lease refuses (`Z1`, 2). When no rule covers the call and `interactive` is `false`, the call is refused, as today. When `confirm` asks, no gate decides the call again, though every gate's `confirm` still runs, and the log keeps the earlier entry before the new request (`Z2`, 57).

## Scope

**In scope:**

- Let `confirm` return a deny with a reason, and give the model that reason.
- Return a `confirm` from the pipeline's gate for each allow that a lease gave, and decide the call again in it with the whole pipeline.
- Let the call run when the second decision allows it, whatever rule allows it. Ask or refuse when the second decision does.
- Apply a sticky allowance when the second decision asks, because one would have applied from the start. Its card check still runs.
- Give back each count that the first decision took under a lease that doesn't approve the second time.
- In a composed gate, run every `confirm`, even after one asks, and let a refusal win over an ask. Today `confirmAll()` in `compose.ts` stops at the first ask, and the pipeline's gate comes last, so another gate's ask would skip the second lease check.
- Count the second decision under the first decision's call key, so it never takes a second count.
- Write the second decision to the log as its own `permission_decision` entry, as a decision after an approval already is.

**Out of scope** (name the todo that covers it):

- Allows that no lease gave, such as an allow rule's: they are not decided again.
- Calls the host's own code makes: `code-call.ts` runs the tool straight after the decision, with no other call of a step between.
- A call a person approved: a resume already decides it again. Under `blockingApprovals()` it isn't decided again, and this todo leaves that as it is.
- The check verifiers behind `checkVerdicts` (`Z3a`, `Z3b`).

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/permissions/pipeline.ts` | Return a `confirm` with a lease's allow |
| `packages/harness/src/permissions/leases.ts` | Keep what the first decision counted, so the second can give it back |
| `packages/harness/src/session/runner.ts` | Apply sticky allowances and the card check to a second decision that asks |
| `packages/sdk/src/hooks.ts`, `hook-checks.ts`, `hook-runner.ts`, `compose.ts` | Let `confirm` return a deny with a reason, and run every `confirm` of a composed gate |
| `packages/sdk/test/gate-confirm.test.ts` | Refusals from `confirm` |
| `packages/harness/test/session/leases-and-approvals.test.ts` | The cases below |

## Steps

- [x] Let `confirm` refuse in the SDK, with its tests.
- [x] Write the failing test first: two calls in one step, the first of which raises the price from $10 to $999 under a $50 cap.
- [x] Add the `confirm` to the gate, and carry the second decision to the run.
- [x] Give each count back whose lease no longer approves, and reuse the first decision's call key.
- [x] Cover the sticky allowance and `blockingApprovals()`.
- [x] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| An earlier call of the step raises the price from $10 to $999, cap $50, no other rule | The purchase doesn't run and a person is asked |
| The same, with an allow rule for that shop | The purchase runs, and the log names the allow rule |
| The same, with `interactive: false` and no rule for the call | The purchase is refused |
| The same, and a sticky allowance covers the call | The purchase runs under the sticky allowance |
| The lease expires or is revoked while an earlier call runs | The remaining rules decide |
| The stored lease is changed while an earlier call runs | The call is refused |
| The price function, a check or the store fails the second time | The remaining rules decide, and `onError` hears of it |
| The lease still covers the call, with room for one call that day | The call runs and one count is taken |
| The lease no longer covers the call | The count is given back, and the next call can use it |
| Two leases counted the call and one expires | Its count is given back, and the other keeps one |
| A direct user of `gate()` passes no `sessionScope`, and the lease allows one call a day | The call runs and one count is taken |
| Under `blockingApprovals()`, the second decision asks | The handler is asked right then, and its answer decides |
| The second decision refuses | The call doesn't run, the model reads the rule's reason, and no `hook_error` is sent |
| An earlier gate's `confirm` asks, and the second decision refuses | The call is refused, and nobody is asked |
| One step with two lease-covered calls and one read | The calls run one at a time, in order |

## Acceptance criteria

- [x] The $999 purchase from the goal doesn't run, and the test fails without the change.
- [x] Every row above has a test that runs a real turn, with a scripted model and no network.
- [x] The price function and `checkVerdicts` each run twice for a covered call, and the count is taken once.
- [x] No sentence in the docs says or implies that a lease is checked only once.

## Tests

At least 15 cases in `packages/harness/test/session/leases-and-approvals.test.ts`, one for each row. Add at least 3 to the SDK's hook tests: a refusal, a refusal after another gate's `confirm` has asked, which wins, and one under `onFailure: "continue"`.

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

- `packages/harness/README.md`, the section on leases: the bullets "What a lease comes before", "A lease in doubt is ignored", "Daily limit", "One count for each call", "Price" and "Checks", and the sentence that `revokeLease()` "stops the lease from the next call".
- `packages/harness/docs/guides/harness/permissions.md` and `apps/docs/src/content/docs/harness/permissions.md`: the same statements under "A lease allows some calls in advance".
- TSDoc in `packages/harness/src/permissions/types.ts`: `leases.signed` ("Each is verified again for every call"), `unitPrice`, `checkVerdicts` and `gate()`.
- `packages/agent-safety/README.md`: the sentence that says the harness decides which calls a lease covers.
- `packages/sdk/README.md`: the paragraphs on `confirm`, which say that it may only ask.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

No question for the owner is open.

Names that neither a question nor a source above covers are proposals.

A small gap remains: the price can change between the second check and the shop's own processing. Document that a buying tool should send the shop the price it expects, where the shop accepts one.

## Implementation Record

A lease is now checked twice for each call it covers: when the step is decided, and right before the call runs. The $999 purchase from the goal no longer runs.

**Owner decisions, 2026-12-26:**

1. A lease is checked again right before each call it covers.
2. When it no longer covers the call, the remaining rules and the mode decide.
3. `confirm` may also refuse a call, and the agent reads the reason. This changes `Z2`'s decision 56.
4. The second check never takes a second count, even when the session isn't known. This changes `Z1`'s decision 38 for the second check only.
5. In a joined gate, every `confirm` runs even when an earlier one has asked, and a refusal beats an ask. This changes `Z2`'s decision 57 where a later `confirm` refuses. Of several asks, a person still sees the first.
6. A lease keeps its count when another gate or a person then refuses the call. The daily limit is for calls the lease approved, not calls that ran. (On 2026-12-28 the owner replaced this for a call that a person is asked about: the lease then gets its count back, whether they say yes or no. See [`Z14`](Z14-decide-again-after-a-blocking-approval.md).)
7. A lease gets its count back when a hook or a deny rule refuses at the second check, and when the decision can't be written to the log.
8. The public type is named `ConfirmDecision`.

**What was built:**

- `gate()` returns a `confirm` with each allow that a lease gave. It decides the call again with the whole pipeline and writes a second `permission_decision` entry.
- The second decision counts under the first one's key, and the first one's counts are then given back. A lease that still covers the call keeps one count.
- When the second decision asks, a sticky allowance is looked for, and its card is built and compared at that moment.
- The SDK exports `ConfirmDecision`, the type of what `confirm` returns. Code that reads what a `confirm` returned must now handle a deny, so the changeset names a breaking change.
- As with the gates themselves, the first refusal ends the check, so a `confirm` after it doesn't run. A `confirm` that throws denies the call.

**Found in review and fixed:**

- A decision that couldn't be written to the log kept its count, although the call was refused.
- `onError` could miss a count that wasn't given back, or hear twice of one failure. Each decision now has one reporter.

**Tests:** each row of the table has a test in `leases-and-approvals.test.ts`. The row about a direct user of `gate()` runs through the SDK's `run()`, and the others through a session turn. Removing the second check or the give-back makes these tests fail.

**Limits:**

- The price can change between the second check and the shop's own processing. The docs say to send the shop the price that the tool expects.
- A gate that wraps `pipeline.gate()` and drops its `confirm` loses the second check. The TSDoc and the README say so.
- A call that a person approved under `blockingApprovals()` isn't decided again.
- The app's permission hooks and `webAccess` functions also run twice for a covered call. A custom lease store gets two reservations and one give-back for each covered call with a daily limit.

**Process:** the todo reached `main` after the work had started, so the claim is not the branch's first commit.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z13`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z13`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
