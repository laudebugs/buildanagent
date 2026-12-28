# Z3b: Judge calls with checks in the permission pipeline

| Field | Value |
| --- | --- |
| ID | `Z3b` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z1, Z2, Z3a, Z13 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z3b-check-hook-and-lease-verdicts` |
| PR title | `feat(harness): judge calls with checks before they run` |
| Size | M (200-400) |
| PR | [#624](https://github.com/laudebugs/buildanagent/pull/624) |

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
- `createChecks()` starts the checks: `await createChecks({ checks, run: createCheckRunner, evidence, registry })` makes one runner per file at startup, and a list entry may set `timeoutMs`.
- A quotation is cut at 200 characters and marked as cut. One with hidden characters is left out, and a sentence says so and why.
- Line breaks and repeated spaces in a quotation become single spaces before the check for hidden characters.
- A check's own reason that holds hidden characters is replaced by a sentence that says so. The check's name stays.
- When a person has approved a call and a check can't decide on the resume, their answer counts and the call runs. A check's `NO` still refuses it.

**What the owner decided on 2026-12-28, after the first review:**

- A check's own reason is cut at 200 characters too, and marked as cut.
- The option `run` of `createChecks()` is named `createRunner`. This replaces the name in the decision above.
- Look-alike double quotes in page text, such as `“`, `”`, `„`, `‟`, `″` and the full-width one, become `'`, so only our own marks are real double quotes.
- With `blockingApprovals()`, the checks don't run again after the person's answer. That is documented, and `Z14` fixes it.
- The checks judge every call of a step before the first one runs, and only a call that a lease allowed is judged again right before it runs. That is documented as a limit.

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
| `packages/harness/src/permissions/check-text.ts` | (new) A check's reason and quotation, made fit to show |
| `packages/harness/src/permissions/index.ts` | Export it |
| `packages/harness/test/permissions/checks.test.ts` | (new) Decisions with a fake runner |
| `packages/harness/test/session/checks-session.test.ts` | (new) Whole turns with the real runner, a lease and an approval |
| `packages/harness/examples/shopping-lease.ts` | Extend the shopping example with one check |
| `packages/harness/examples/shopping-checks.ts` | (new) The shop's listing and its list of checks, apart because an example file holds at most 100 lines |
| `packages/harness/examples/checks/real-sale/check.ts` | (new) That check |

## Steps

- [x] Get the owner's answers to the questions marked **before the start**.
- [x] Build the function against a fake runner, keyed on the decision's context object so that the hook and the lease share a run.
- [x] Connect the real runner in a session test.
- [x] Cover the second decision that `Z13` adds and the one after an approval.
- [x] Add tests, TSDoc and a changeset (`pnpm changeset`).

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

- [x] No verdict but `YES` lets a call go on without a refusal or a question, except under a person's earlier sticky answer.
- [x] A lease with `requireCheckPass` approves only when every named check said `YES` in the same decision.
- [x] A test counts the runs: one for each check and decision, with a lease or without one.
- [x] The new file imports no Node module.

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

No question for the owner is open.

Each check adds a process start, 0.13 to 0.28 seconds in our test, and `Z13` runs the checks of a lease-covered call twice.

## Implementation Record

`createChecks()` in `@buildanagent/harness/permissions` starts an app's checks and returns `{ hook, checkVerdicts }`. The owner's decisions are those in Context.

**What was built:**

- `checks.ts` judges a call once for each decision, keyed on the decision's context and the call, so the hook and the leases share the results. It imports only types from the runner's file, so it needs no Node module.
- `check-text.ts` prepares a check's words. The quotation comes last in the request's existing `reason`, so no data format changed. The first version claimed that page text couldn't end its quotation marks, but curly marks could seem to. Now every double quotation mark in the page's text, and each of the look-alikes we know, becomes `'`. Backslashes appear as they are.
- The shopping example has a check, `real-sale`, that its lease requires.

**Choices by the builder that a user could notice:**

1. A blank id and a check with no tools are errors at startup too.
2. A question names every check that can't decide, and its `rule` names the first. When several checks refuse, the first on the list is named.
3. When the evidence function throws, the rule is the hook's, such as `hook[0]`, and the model reads the error's message, as with any hook that fails.
4. The model reads the reason of a refusal, and never the quotation.
5. A check receives the tool's registered name, even when the call used an alias.
6. A check's reason gets the same single spaces as a quotation, so a line break alone doesn't replace it.
7. A tab is a control character and no line break or space, so a quotation or a reason that holds one is left out.
8. Hidden characters are looked for in the whole quotation, also in the part that the cut would drop.
9. The types are named `Check`, `Checks` and `ChecksOptions`. Two entries that name one file get a runner each.
10. A plain `"` in page text becomes `'` too, and so do more look-alikes than the owner named, among them primes, the marks of Chinese, Japanese and Hebrew, and a space that carries a double accent. Unicode's list of confusable characters was checked. Letters on it, such as the Yiddish double yod, stay.
11. An accent at the start of a quotation or a reason is dropped, because it would draw over our opening mark, and so is an invisible joiner that follows it. A joiner as the very first character counts as hidden, so the text is left out.
12. A quotation or a reason of which nothing can be shown, such as one letter with 300 accents, is left out "because none of it can be shown".
13. A reason that ends without a full stop gets one.
14. Everything else that `assertSafeCardText()` refuses still leaves the quotation out.
15. The cut comes after the tidying and never falls inside a character.

**Limits, all documented:**

- The checks judge every call of a step before the first one runs, and don't run again after an answer to `blockingApprovals()`.
- When another hook asks first, the person sees that hook's question. The docs say to put the checks' hook first.
- Aborting a turn doesn't stop a check that is running, because a hook gets no signal. The check ends by itself or at its time limit.
- The evidence function has no time limit.
- A runner holds no process between runs, and `check-watcher.ts` ends a running check when the app is gone. So nothing needs closing, and there is no function for it.
- Two single quotes in a row in page text can still look like a double one.

**Found in review and fixed:**

- The results were kept for each context only. A hook of the app that asked about two calls in one decision got the first call's verdict for both.
- The docs said that the checks run again after every approval. They do when an approval resumes a paused turn or code call.
- A quotation or a reason could appear as an empty text.
- Replacing look-alike quotes could remove a hidden character before the check for them. The check now comes first.

**Tests:** 54 cases in `checks.test.ts`, 7 whole turns with the real runner in `checks-session.test.ts`, and 2 more for the shopping example. The test that keeps the runner's files out of the portable entry ignores imports of types, which load nothing, and allows `check-text.ts` alone of the `check-*` files.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z3b`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z3b`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
