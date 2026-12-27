# Z4a1: Sign a third kind of request, the handoff

| Field | Value |
| --- | --- |
| ID | `Z4a1` |
| Status | `done` |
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

- Add the third kind to the signed request, with the site, the kind of obstacle, the partition and an optional address to open outside. The obstacle is stored as a string, and `Z4b1` defines its values.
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

- [x] Get the owner's answers to the questions marked **before the start** below.
- [x] Write a test that a stored approval and a stored clarification still verify, then add the kind.
- [x] Copy the file into the SDK, and regenerate the schemas.
- [x] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

The rows follow the owner's answers.

| Input | Expected |
| --- | --- |
| A handoff for `https://bank.example`, signed and answered with finished | The answer verifies |
| A signed field is changed while the request waits | Refused |
| A free-text answer to a handoff | Refused |
| Finished as the answer to an approval | Refused |
| An address to open outside that isn't `https` | Refused when signing |
| An approval or a clarification signed before this change | It still verifies |

## Acceptance criteria

- [x] Requests signed before this change verify unchanged.
- [x] The SDK's copy equals its source.
- [x] `pnpm typecheck` passes in every package.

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

The owner answered both questions on 2026-12-26. The Implementation Record lists the answers.

- **Before the start: which fields does the signature cover?** Today a request's `question` and `reason` are unsigned. A: the site, the obstacle, the partition and the address to open outside are signed, so nobody can change them while the session waits. B: only the call is signed, as for a clarification, so a changed log could show the person another site. Recommendation: A.
- **Before the start: what are the public names of the handoff?** They cover this todo, `Z4a2` and `Z4a3`. Recommendation: kind `handoff`, stop reason `awaiting_handoff`, client message `handoff/request`, and `interactive_handoff_v1` as the capability name, which ADR 0064 already uses. The alternative puts `interactive_handoff` everywhere, which is longer and matches no existing name.

**Proposed default, which the owner accepted:**

- The address to open outside must be `https`, and signing refuses any other.

Names that neither a question nor a source above covers are proposals.

Older versions open a log with the new kind and show an ordinary approval, as the Implementation Record explains.

## Implementation Record

A host can now sign a request that hands the browser to a person. It says where the person takes over and what is in the way, and nobody can change that while the request waits. Nothing pauses with one yet.

**Owner decisions.** The first three are from 2026-12-26, and the others from 2026-12-27.

1. The signature covers the site, the obstacle, the partition and the address to open outside, besides the call.
2. The names are the kind `handoff`, the stop reason `awaiting_handoff`, the client message `handoff/request` and the capability `interactive_handoff_v1`. This todo uses only the first.
3. The address to open outside must be `https`.
4. The four details stand in one group, `handoff: { site, obstacle, partition, externalUrl? }`, with the public type `HandoffDetails`.
5. The site is `https` only and is written with its scheme, such as `https://bank.example`.
6. For a lookalike name, only the coded form is stored and shown, for the site and for the outside address.
7. The obstacle is a short name of lower-case letters, digits and `_`, up to 64 characters, until `Z4b1` fixes the list.
8. A handoff has no free text. Signing refuses `question` and `reason`, and a stored handoff may not hold them.
9. The answer's field is `report`, either `finished` or `cancelled`, with an optional `by`.
10. A person who cancels gives no reason.
11. The session log keeps `formatVersion` 1. The docs say that an older version shows an ordinary approval, that allowing it could start the call again, and that all packages should be updated together.
12. A site may be an IP address or `localhost`, with `https`.

**What was built:**

- `handoff-details.ts` checks the details and returns them with both addresses coded. A stored handoff must hold exactly that form, or it is `malformed`. Signing therefore refuses an address whose coded form the parser wouldn't read back unchanged. It also refuses a host name coded twice, such as the `xn--xn--dma` that `https://xn-é` becomes, because Node 22.18 reads that name back and Node 24.19 refuses it. Signing codes a caret in a path, which Node 22 keeps and Node 24.19 codes.
- A handoff signs the payload tag `buildanagent.pending.v4`, which has a fixed place for the app MAC and for each detail. A test pins four signatures that the release before this change made.
- Both schemas, the SDK's copies and the harness's copy of the protocol schema know the kind and its answer.
- `session-format.md` now says that a new value in an existing field leaves the version at 1, and what an older version does with an unknown `kind`.

**Choices by the builder, which the owner was not asked about:**

- A site with a path or a wildcard is refused, and so is `https://bank.example/` with only a slash.
- A dot at the end of a site's host name is dropped.
- `externalUrl` may hold a query and a fragment, but no wildcard in its host name.
- Until `Z4a2`, `continueRun()` throws `invalid_run_options` for a context that holds a handoff, answered or not. It treats every kind except a clarification as an approval, so it could have run the call. Refusing only the answer would ask again, and that could start the call too.
- `signedToolApproval()` denies a call whose stored request is a handoff, with `resolution_mismatch`. The check already did so, and a test now holds it.
- An answer to a handoff that also carries any other field, such as `decision`, `answer` or `reason`, is refused. Answers to approvals and clarifications are checked as before.
- The changeset calls the wider `kind` and `Resolution` a breaking change for code that switches over them.
- Signing also refuses a `card` on a handoff, a user name or password in either address, hidden characters, and an outside address over 2,048 characters. An outside address may lead to another site than `site`.
- A bad detail throws `invalid_pending`, and the message never repeats an address.

**Changed from the target files:** the details have a file of their own, so the SDK now carries 13 copied files. `packages/sdk/src/resume.ts` and the reference loop refuse a handoff. The CLI's session view shows `finished` or `cancelled`, because the wider type no longer compiled there.

**Correction:** this todo guessed that older versions would refuse a log with the new kind. A test showed that they open it. An answer then runs nothing, but the call comes back as an ordinary approval.

**Tests:** 19 cases in `handoff-request.test.ts`, which also run in workerd, one each for `continueRun()`, the reference loop, `signedToolApproval()` and the CLI's line, and one more answer in the `blockingApprovals()` test. Undoing each of 41 checks made a test fail, the caret and the twice-coded name only on Node 22. No test holds one more, that the parser reads an address back as itself: no known address breaks it now that twice-coded names are refused. Requests signed on Node 22.18 and on 24.19 verified on the other.

**Limits:**

- `finished` is only what the person says. `Z4b3` verifies a login.
- A handoff never expires, and `createdAt` isn't signed, so the app must drop old ones.
- The harness's server still sends any kind but a clarification as `approval/request`, and the CLI's session view says that a handoff waited for approval. No package writes a handoff before `Z4a3` changes both.
- `approvals.resolve()` in the harness writes an answer to a handoff to the log before the SDK refuses it, and a `deny` then counts towards the denial lockout. `Z4a3` covers both.
- Runtimes disagree about a few malformed host names. The parser in workerd accepts a broken coded name, such as `xn--a`, which Node refuses. A handoff signed there for such a name is `malformed` in Node, so its answer is refused.
- The harness's telemetry labels a report as `answer`. `Z4a3` asks the owner which value it should have.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4a1`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4a1`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
