# Z12: Lock sandbox escalations after repeated denials

| Field | Value |
| --- | --- |
| ID | `Z12` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-4-adaptive-offense-board-and-read-only-taste-loop) |
| Depends on | Z2 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z12-denial-lockout-for-sandbox-escalations` |
| PR title | `feat(harness): lock sandbox escalations after repeated denials` |
| Size | S |
| PR | — |

## Goal

Stop an agent from wearing a person down with sandbox escalations, the requests to run a command outside the sandbox. Since Z2, three denials in a row lock a tool in an app that names its lockout owners, but an escalation is answered through `escalation()`, which that lockout does not cover. So an agent can still ask to leave the sandbox as often as it likes. The owner chose on 2026-12-24 to build this lockout as its own todo.

## Context

- [ADR 0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md): the denial lockout and what the owner decided about it.
- `packages/harness/src/session/denial-lockout.ts`: the count, the lock and the unlock's checks. It skips escalation requests on purpose.
- `packages/harness/src/sandbox/escalation.ts` and `packages/harness/src/session/escalation-log.ts`: how an escalation is asked for, answered and logged under the name `sandbox.escalation`.

## Scope

**In scope:**

- Count a person's denials of escalations from the session log, and refuse further answers once the limit is reached.
- Let an owner on `lockoutOwners` unlock escalations.
- Report a refused answer to the app, and offer the unlock in any host that already offers it for a tool.

**Out of scope:**

- The lockout of tool requests and code calls, which Z2 built.
- An approval card on an escalation request.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/session/denial-lockout.ts` | Count escalation denials |
| `packages/harness/src/sandbox/escalation.ts` | Refuse an answer while escalations are locked |
| `packages/harness/test/sandbox/` | Tests for the count, the lock, the unlock and a restart |
| `packages/harness/README.md` | Remove the sentence that says the lock does not cover an escalation |

## Steps

- [ ] Get the owner's answers to the open questions below before writing code.
- [ ] Extend the count and the lock to escalations, with the limit and the owner list `createApprovals()` already takes.
- [ ] Report the refused answer and write nothing for it.
- [ ] Add tests, TSDoc, the README change and a changeset.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Three escalations denied in a row by a person, then an answer to a fourth | The answer is refused, nothing is written and the request waits |
| Two denials, then an approval | The count starts over |
| A denial by the policy or by a classifier | Not counted |
| The process restarts while escalations are locked | They stay locked |
| An unlock by an id that is not on the owner list | Refused with `unlock_refused` |

## Acceptance criteria

- [ ] After three denials in a row, no answer lets a command leave the sandbox until an owner unlocks escalations.
- [ ] The tool and code-call lockout from Z2 behaves as before.

## Tests

- `packages/harness/test/sandbox/`: at least one test for each edge case above, on the memory store and the file store.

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

## Risks and open questions

Open, for the owner:

1. What do the denials count against: every escalation in the session, or each command or access level apart?
2. How does an app learn that its answer was refused: in the result of `escalation()`, as `resolve()` reports it, or as an error?
3. Do a tool's denials and the denials of its own escalations share one count?

## Implementation Record

None yet.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z12`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z12`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
