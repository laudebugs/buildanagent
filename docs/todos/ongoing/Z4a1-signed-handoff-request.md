# Z4a1: Sign a third kind of request, the handoff

| Field | Value |
| --- | --- |
| ID | `Z4a1` |
| Status | `ongoing` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z2 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4a1-signed-handoff-request` |
| PR title | `feat(agent-safety): sign handoff requests` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z2` changed the same signed request and its payload tags. The SDK follows in `Z4a2` and the harness, the server and the CLI in `Z4a3`: the pause touches over 25 source files, too many for one pull request.

## Goal

Add the signed record behind a new pause: the agent stops and hands the browser to a person, for a login, a payment or a "prove you're human" page. It is a third kind beside the approval and the clarification, because the person must do something and not type an answer. This todo adds the record, its signature and its answer, and nothing pauses yet.

## Context

- `packages/agent-safety/src/pending.ts`: `SignedPendingRequest`, `signPending()` and `verifyResolution()`, which know two kinds, and the versioned payload tags.
- `packages/sdk/src/vendor/agent-safety/`: a copy of twelve files that a test keeps equal, so both change together.
- `packages/protocol/scripts/session-entry-schema.ts`: names the two kinds in the schema of a stored request.
- [ADR 0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md): asks for this pause. The owner's choice of two kinds on 2026-11-19 was about plan approvals ([SG5](../../plans/close-sdk-gaps.md#sg5-a-plan-approval-keeps-its-own-signature-separate-from-d5s-signed-request-kinds-accepted)).

**What the owner decided on 2026-12-26:**

- A handoff is a third signed kind of pause, with its own stop reason and client message.
- The person says finished or cancelled.

## Scope

**In scope:**

- Add the third kind to the signed request, with the site, the kind of obstacle, the partition and an optional address to open outside. The obstacle is stored as a string, and `Z4b1` defines its values (proposed).
- Add an answer that is either finished or cancelled, and refuse any other answer to a handoff.
- Give the new kind a payload tag of its own, so that stored approvals and clarifications still verify.
- Update both schemas, so a log can hold the request and its answer. `Resolution` is a closed union today.

**Out of scope** (name the todo that covers it):

- Pausing and resuming a run (`Z4a2`).
- The harness, the server's message and the CLI (`Z4a3`).
- Naming the obstacle (`Z4b1`) and verifying a login (`Z4b3`).

## Target files

| File | Change |
| --- | --- |
| `packages/agent-safety/src/pending.ts` and `packages/sdk/src/vendor/agent-safety/pending.ts` | The third kind, its payload and its answer |
| `packages/agent-safety/src/index.ts` | Export the new types |
| `packages/protocol/scripts/session-entry-schema.ts`, `packages/protocol/schema/session-entry.schema.json`, `packages/protocol/schema/protocol.schema.json` | The kind, its fields and its answer |
| `packages/harness/src/server/protocol.schema.json` | Copy of the protocol's schema |
| `packages/agent-safety/test/handoff-request.test.ts` | (new) Tests |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Write a test that a stored approval and a stored clarification still verify, then add the kind.
- [ ] Copy the file into the SDK, and regenerate the schemas.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

The rows assume the recommended answers below. Change them if the owner chooses otherwise.

| Input | Expected |
| --- | --- |
| A handoff for `bank.example`, signed and answered with finished | The answer verifies |
| A signed field is changed while the request waits | Refused |
| A free-text answer to a handoff | Refused |
| Finished as the answer to an approval | Refused |
| An address to open outside that isn't `https` | Refused when signing |
| An approval or a clarification signed before this change | It still verifies |

## Acceptance criteria

- [ ] Requests signed before this change verify unchanged.
- [ ] The SDK's copy equals its source.
- [ ] `pnpm typecheck` passes in every package.

## Tests

At least 10 cases in `packages/agent-safety/test/handoff-request.test.ts`.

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
- `docs/plans/build-sdk.md`, the note that the SDK keeps two request kinds, and `close-sdk-gaps.md` SG5: a dated line that points to this decision.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below.

- **Before the start: which fields does the signature cover?** Today a request's `question` and `reason` are unsigned. A: the site, the obstacle, the partition and the address to open outside are signed, so nobody can change them while the session waits. B: only the call is signed, as for a clarification, so a changed log could show the person another site. Recommendation: A.
- **Before the start: what are the public names of the handoff?** They cover this todo, `Z4a2` and `Z4a3`. Recommendation: kind `handoff`, stop reason `awaiting_handoff`, client message `handoff/request`, and `interactive_handoff_v1` as the capability name, which ADR 0064 already uses. The alternative puts `interactive_handoff` everywhere, which is longer and matches no existing name.

**Proposed defaults, which the owner has not decided:**

- The address to open outside must be `https`, and signing refuses any other.

Names that neither a question nor a source above covers are proposals.

Older versions will probably refuse a log with the new kind, as `Z2` accepted for its new entry type (decision 41).

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4a1`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4a1`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
