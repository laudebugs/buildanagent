# Z3b: Judge calls with checks in the permission pipeline

| Field | Value |
| --- | --- |
| ID | `Z3b` |
| Status | `ongoing` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z1, Z2, Z3a, Z13 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z3b-check-hook-and-lease-verdicts` |
| PR title | `feat(harness): judge calls with checks before they run` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z3a` runs a check. `Z1` holds the pipeline and the leases, `Z2` holds approvals and the character check for quoted text, and `Z13` changes when a call is decided.

## Goal

Let an app list the checks that judge a tool's calls, such as "is this sale price real?". A `NO` refuses the call, and `YES` lets the other rules decide. When a check can't decide, a person is asked for an approval that names the check and its reason. The same run answers a lease that requires the check.

## Context

- `packages/harness/src/permissions/types.ts`: a hook returns only `deny` or `ask`, and `checkVerdicts` is the function through which a lease reads verdicts. `leases.ts` needs no change.
- `packages/harness/src/permissions/pipeline.ts`: hooks run first, one after another, and a hook that throws denies the call. The hooks and the leases of one decision receive the same context object.
- `packages/sdk/src/resume.ts`: the answer to a clarification becomes the tool's result, so the call never runs. That is why an undecided check asks for an approval.
- [ADR 0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md): decision 1, as amended on 2026-12-26.

**What the owner decided on 2026-12-26:**

- The app lists each check with its id, its file and the tools it covers. A call's checks run at the same time, and one run serves both the hook and the lease.
- "Can't decide" asks for an approval that names the check and the reason. It beats a lease.
- An app function supplies the evidence.
- A crash, bad output or a folder changed since startup refuses the call. Of a check's failures, only a timeout counts as `CANNOT_ASSESS`; a check may also return it.

**What the owner decided on 2026-12-28:**

- A check's quotation from the page is shown to the person beside the approval card, labelled as text from the page. A quotation with hidden characters is left out.
- An earlier answer such as "allow for this session" also covers a check's question about the same call. A check's `NO` refuses the call in any case.
- One function, `createChecks()`, takes one list and covers both normal calls and calls that a lease allows.
- A check that names an unknown tool is an error at startup, so tools are registered before the checks.

## Scope

**In scope:**

- Add a portable function that takes the list of checks, the runner and the app's evidence function, and returns a hook and a matching `checkVerdicts`.
- Run every check that covers the call at the same time, once for each decision, and give the lease the same verdicts.
- Refuse on any `NO` or broken check, ask when a check can't decide, and otherwise return nothing.
- Name a check's refusal or question `check:<id>` in the decision's `rule`, which `Z8` reads.
- Refuse at startup a list that names one id twice.

**Out of scope** (name the todo that covers it):

- The runner (`Z3a`) and the fidelity check (`Z3c`).
- Counting `NO` verdicts against a model (`Z8`).
- A new "clarify" decision in the SDK's gate, which the owner did not choose.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/permissions/checks.ts` | (new) Portable hook and `checkVerdicts` from one list of checks |
| `packages/harness/src/permissions/index.ts` | Export it |
| `packages/harness/test/permissions/checks.test.ts` | (new) Decisions with a fake runner |
| `packages/harness/test/session/checks-session.test.ts` | (new) Whole turns with the real runner, a lease and an approval |
| `packages/harness/examples/shopping-lease.ts` | Extend the shopping example with one check |

## Steps

- [x] Get the owner's answers to the questions marked **before the start**.
- [ ] Build the function against a fake runner, keyed on the decision's context object so that the hook and the lease share a run.
- [x] Connect the real runner in a session test.
- [x] Cover the second decision that `Z13` adds and the one after an approval.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A check says `NO`, and a lease covers the call | The call is refused, and the decision's `rule` is `check:<id>` |
| A check can't decide, and a lease covers the call | A person is asked, and the reason names the check |
| A person approves that request, and the session resumes | The checks run again: a `NO` refuses the call, and "can't decide" lets it run |
| One check can't decide and another says `NO` | The call is refused |
| A check is broken, or its folder changed | The call is refused, and the reason says which |
| The evidence function throws | The call is refused |
| A lease requires a check that isn't on the list, or that doesn't cover the tool | The lease doesn't approve, and the remaining rules decide |
| A call with two checks of 200 ms each | Both run at the same time, and each once for that decision |
| `interactive: false`, and a check can't decide | The pipeline returns the ask, as it does for an ask rule today |
| A check can't decide, and a person's earlier sticky answer covers the call | The call runs, and nobody is asked again |
| Shadow mode, and a check can't decide | Nobody is asked, and the log holds shadow mode's allow |
| Shadow mode, and a check says `NO` | The log holds a deny |

## Acceptance criteria

- [ ] No verdict but `YES` lets a call go on without a refusal or a question, except under a person's earlier sticky answer.
- [ ] A lease with `requireCheckPass` approves only when every named check said `YES` in the same decision.
- [ ] A test counts the runs: one for each check and decision, with a lease or without one.
- [ ] The new file imports no Node module.

## Tests

At least 13 cases in `checks.test.ts` and 5 whole turns in `checks-session.test.ts`. A scripted model, no network.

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

- `packages/harness/README.md` and `llms.txt` (`--write`): the checks, the order of the pipeline, and where to keep the check files.
- The permissions guide in `packages/harness/docs/guides/harness/` and `apps/docs/src/content/docs/harness/`.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below. The judging of calls is built and tested in `checks.ts`, and `createChecks()` waits for the answers.

- **How does `createChecks()` start the checks?** The list names files, and a check's folder is fingerprinted when its runner is made, so the runners must exist at startup. A: `await createChecks({ checks, run: createCheckRunner, evidence, registry })` makes one runner for each file, and a list entry may set its own `timeoutMs`. B: `createChecks()` returns at once, and `run(file, input)` is a function that the app writes around runners it made itself. An app that makes a runner inside `run` would then never notice a changed folder. Recommendation: A.
- **What does the person see when a quotation is long or left out?** A check may quote up to 64 KiB. A: over 200 characters, the limit of a card's fields, the quotation is left out, and a sentence says that a quotation was left out and why. B: a long quotation is cut at 200 characters and marked as cut, and an unsafe one is named as left out. C: any length is shown, and an unsafe one disappears without a word, as the code does now. Recommendation: B.
- **What happens to a check's own reason when it holds hidden characters?** The person reads it as the check's words, and a careless check may copy page text into it. A: such a reason is replaced by a sentence that says so. B: it is shown as it is, as every hook's reason is today, and the docs tell authors to quote page text only in `span`. The CLI shows hidden characters as codes either way. Recommendation: A.

Each check adds a process start, 0.13 to 0.28 seconds in our test, and `Z13` runs the checks of a lease-covered call twice.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z3b`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z3b`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
