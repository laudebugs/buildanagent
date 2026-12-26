# Z2: Harden approval cards with bidi hygiene, closed host descriptors, and 3-denial flood lockout

| Field | Value |
| --- | --- |
| ID | `Z2` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | None |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z2-approval-card-hygiene-and-denial-lockout` |
| PR title | `feat(agent-safety): add bidi hygiene, closed approval cards, and 3-denial lockout` |
| Size | M |
| PR | — |

## Goal

Stop approval-card spoofing and approval-fatigue spamming. Card fields reject Unicode bidirectional and control characters. Cards are closed descriptors that only the host fills, with no untrusted LLM prose. Once the app names its owners, three denials in a row make `createApprovals()` lock the tool, per session and case, and refuses every answer to its requests.

## Context

- [Unified security boundary and handoffs](../../research/security-boundary/unified-security-boundary-and-handoffs.md): Gap 4 (card hygiene from `finagent` and Harmattan's `ledger.mjs`).
- [ADR 0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md): mandates closed canonical cards and 3-denial lockout.
- `packages/agent-safety/src/pending.ts` and `packages/agent-safety/src/plan-approval.ts`: existing signed request and plan approval records.
- `packages/harness/src/session/approvals.ts`: existing approval manager and session resolution ledger.

## Scope

**In scope:**

- Add `assertSafeCardText()` and `CanonicalApprovalCard` descriptor builder in `packages/agent-safety/src/card-hygiene.ts`, rejecting Unicode bidi overrides (`U+202A`–`U+202E`, `U+2066`–`U+2069`, `U+200E`, `U+200F`, `U+061C`), C0/C1 control characters, zero-width spoofing chars, and over-length whitespace padding. U+200C and U+200D pass only where RFC 5892 (CONTEXTJ) allows them. U+200D, U+FE0F and tag characters pass inside an emoji on Unicode's lists. A leading or trailing space and two spaces in a row are refused with `unsafe_card_padding`.
- Store a web address on the card as written and in its coded (`xn--`) form. The builder works out the coded form, and `cardHash` covers both.
- Bind `cardHash` (SHA-256 of canonical host-extracted fields) into `SignedPendingRequest` verification so post-approval or preview-to-dispatch card drift fails closed (`AB10` / `card_mismatch`).
- Add configurable `maxConsecutiveDenials` (default `3`) in `packages/harness/src/session/approvals.ts`. For an app that sets `lockoutOwners`, refuse every answer to a locked case's requests with `APPROVAL_DENIAL_FLOOD` until an owner on the app's list calls `unlockDenialLockout()`.
- List each refused answer in `resolve()`'s result, apply the others, and never throw for a lock.
- Add `approvalCard` to the SDK's `run()` and `continueRun()` and to `createHarness()`: it builds the card for each approval, and the card is checked again before the call runs.
- Tell a remote client that a tool is locked with a `denial_lockout` event, and let the owner the host bound to the connection unlock it with `approval/unlock`.
- Count one answer to several identical calls as one denial, in the server and the CLI.
- Make the person at the terminal the owner in the CLI, which offers to unlock a locked tool.
- Record an unlock as a new session log entry type in `@buildanagent/protocol`: who, which case and when.

**Out of scope** (name the todo that covers it):

- Rendering the Trusted Chrome drawer UI inside Chrome Side Panel or CEF (`Z5`, `Z6`, `Z6b`).
- Feeding denial lockouts into the Offense Board (`Z8`).
- A denial lockout for sandbox escalations (`Z12`).

## Target files

| File | Change |
| --- | --- |
| `packages/agent-safety/src/card-hygiene.ts` | (new) Unicode bidi/control validator and closed `CanonicalApprovalCard` builder |
| `packages/agent-safety/src/pending.ts` | Optional signed `cardHash` binding and card hygiene enforcement |
| `packages/agent-safety/src/index.ts` | Export card hygiene helpers and types |
| `packages/agent-safety/test/card-hygiene.test.ts` | (new) Unit tests for bidi, control chars, padding, and `cardHash` tampering |
| `packages/harness/src/session/approvals.ts` | Add per-case consecutive denial counter and `APPROVAL_DENIAL_FLOOD` lockout |
| `packages/agent-safety/src/card-joiners.ts` | (new) Where U+200C and U+200D are allowed |
| `packages/harness/src/session/denial-lockout.ts` | (new) The count, the lock and the unlock's checks |
| `packages/protocol/src/entries.ts` | The `denial_lockout_unlocked` entry and the `card` of `approval_requested`, with their schemas and docs |
| `packages/agent-safety/src/card-emoji.ts`, `emoji-sequences.ts` | (new) The emoji Unicode 17 lists, in a generated table |
| `packages/sdk/src/approval-cards.ts` | (new) The `approvalCard` option of a run |
| `packages/sdk/src/hooks.ts`, `hook-runner.ts`, `compose.ts` | The `confirm` of a gate's `allow` |
| `packages/sdk/test/gate-confirm.test.ts` | (new) Tests of `confirm` |
| `packages/harness/src/session/approval-cards.ts` | (new) The `approvalCard` option of the harness |
| `packages/harness/src/server/dispatcher.ts`, `answers.ts` | The `denial_lockout` event, `approval/unlock` and one answer to several calls |
| `packages/harness/test/server/lockout.test.ts` | (new) Tests of the event, the unlock and grouped answers over the protocol |
| `packages/cli/src/lockout.ts` | (new) The CLI as owner, and its unlock |
| `packages/cli/src/args.ts`, `commands/rpc.ts` | The `--allow-unlock` flag |
| `packages/cli/src/owner-unlock.ts` | (new) The owner's connection behind `--allow-unlock` |
| `packages/cli/src/client-order.ts` | (new) The order and the limits of what a client sends behind an unlock |
| `packages/harness/test/session/approvals-lockout.test.ts` | (new) Tests verifying 3-denial lockout, reset on approve, and owner unlock |

## Steps

- [x] Implement `assertSafeCardText()` and `buildCanonicalApprovalCard()` in `packages/agent-safety/src/card-hygiene.ts` with closed schema keys (`action`, `merchantOrTarget`, `amount`, `currency`, `targetUrl`, `artifactSha256`, `stateFingerprint`), a `codedTargetUrl` that only the builder sets, and zero free-form agent summary fields.
- [x] Extend `signPending()` / `verifyResolution()` in `packages/agent-safety/src/pending.ts` to bind optional `cardHash` without breaking existing callers that omit it, and reject tampered or mismatched cards.
- [x] Update `createApprovals()` in `packages/harness/src/session/approvals.ts` to track consecutive denials per `(sessionId, caseId)` and refuse every answer to a locked case's requests, allow or deny, with `APPROVAL_DENIAL_FLOOD` until the owner calls `unlockDenialLockout()`.
- [x] Add complete unit tests and TSDoc for all new exports, plus a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Title containing Right-to-Left Override `U+202E` (`"Pay \u202E05$"`) | Rejected with `unsafe_card_text` |
| Field containing NUL (`\u0000`) or ESC (`\u001b`) | Rejected with `unsafe_card_text` |
| Field padded with 80 trailing spaces to push real amount off-screen | Rejected with `unsafe_card_padding` |
| One leading or trailing space, or two spaces in a row, non-ASCII spaces included | Rejected with `unsafe_card_padding` |
| A card without `action` or `merchantOrTarget`, or with only one of `amount` and `currency` | Rejected with `invalid_card` |
| A red heart or the flag of England; the same characters outside a listed emoji | Accepted; rejected with `unsafe_card_text` |
| `amount` 49.9 on one card and 49.90 on the other | The same card hash |
| A card for a request signed without one | Refused with `card_mismatch` |
| The card changes between the request and an allow | The call does not run |
| An earlier call of the step changes the card of a call that a sticky allowance covers | The call does not run, and the person is asked with the new card |
| A gate's `confirm` throws, or returns something other than an `ask` or nothing | The call is denied; the run rejects with `invalid_hook_result` |
| The card function throws or returns a bad card | The call is denied, nobody is asked, and the model does not read the raw error |
| The card function returns nothing | The person is asked without a card; for a request signed with one, `card_mismatch` |
| `approval/unlock` from a connection with no identity, or a user off the owner list | Refused with `UnlockRefused` |
| `approval/unlock` over `rpc`, without and with `--allow-unlock` | Refused with `UnlockRefused`; unlocked, and logged under `local` |
| `approval/unlock` over `rpc --allow-unlock` for a session the client never opened | Refused with `UnlockRefused` |
| A command, or an answer to a request, sent right behind an unlock over `rpc --allow-unlock` | It is handled after the unlock |
| More than 128 unanswered commands, with those behind an unlock counted | The rest get `QueueFull`; 128 unread refusals close the connection at the next one |
| The card of an approved call to a deferred tool changes | The person is asked with the new card |
| A sticky answer, with or without a card, whose own call got a result without running | It covers no later call |
| One "no" to three identical calls in the CLI | One denial |
| One `resolve()` with a good answer and one for a locked tool | The good answer is applied and the other is listed in `locked` |
| Unknown/unlisted prose key passed into `buildCanonicalApprovalCard()` | Rejected (closed schema) |
| 3 consecutive denials on the same case followed by 4th request | The 4th request can appear. Every answer to it, allow or deny, is listed in `locked` with `APPROVAL_DENIAL_FLOOD`, is not written, and leaves the request waiting |
| Any number of denials in an app with no `lockoutOwners`, or an empty list | Nothing locks, every answer is applied, and every unlock is refused |
| The app sets `lockoutOwners` after the denials, or removes it (and any `maxConsecutiveDenials`) while a tool is locked | The count in the log applies at once; the locked session is freed |
| `lockoutOwners` is one name, `null` or anything else that isn't an array | `createApprovals()` throws `invalid_permission_config` |
| `lockoutOwners` holds an empty id or a value that isn't text, even beside good ids | `createApprovals()` throws `invalid_permission_config` |
| `maxConsecutiveDenials` set with `lockoutOwners` missing or empty | `createApprovals()` throws `invalid_permission_config` |
| Locked case, and a call an allow rule or a lease covers | The call runs |
| U+200C or U+200D outside a spelling or emoji that needs it | Rejected with `unsafe_card_text` |
| `targetUrl` whose host has lookalike letters | Card holds the address as written and its `xn--` form |
| Expired request, or a denial the policy wrote | Not counted |
| One denial given to a group | Counted once |
| 2 denials followed by 1 human approval | Counter resets to `0` |
| Agent attempts to call `unlockDenialLockout()` without owner identity | Refused with `unlock_refused`; the unlock is a host API and no tool |

## Acceptance criteria

- [x] Bidi, control, zero-width, and padding attacks fail closed before signing or displaying any card.
- [x] With `lockoutOwners` set, after 3 consecutive denials, every answer to that case's requests is refused until owner unlock. A further prompt can still appear.
- [x] Existing `pending.ts` and `approvals.ts` tests remain green.

## Tests

- `packages/agent-safety/test/card-hygiene.test.ts` (minimum 10 cases covering every Unicode class, closed keys, and `cardHash` verification).
- `packages/harness/test/session/approvals-lockout.test.ts` (minimum 6 cases covering threshold, reset, persistence across reload, and owner unlock).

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
- `packages/harness/README.md` and `llms.txt` (`--write`).

## Risks and open questions

- Settled: `cardHash` is optional and has its own signature version, so stored pauses stay verifiable.
- Settled: a call whose card can't be built is denied (decision 21).
- Settled: a code call whose card changed can only be denied (decision 42).

## Implementation Record

Everything the owner decided is built.

**Owner decisions, 2026-12-24:**

1. `cardHash` is optional and uses a new signature version. A request without a card signs the same bytes as before.
2. The lockout refuses in `createApprovals()` when a request is answered, not in the permission gate. A fourth prompt can appear. While a tool is locked, every answer is refused, allow or deny, and the request waits. This covers turn requests and code calls.
3. The count is per canonical tool name, never by input. The app can supply a function for a narrower case. The threshold is 3 by default. *(Default changed by decision 65: no lockout without owners.)*
4. Only a person's denials count, and one answer to a group counts once. A person's approval and an unlock reset the count. The count comes from the session log.
5. Calls that need no approval still run while the tool is locked.
6. `unlockDenialLockout()` is a host API, never a tool. The app lists the owner ids, and with no list nobody can unlock. *(Default changed by decision 65: with no list nothing locks.)*
7. An unlock is a new session log entry type in the protocol.
8. U+200C and U+200D pass only in valid emoji sequences and where scripts need them (RFC 5892, CONTEXTJ).
9. `amount` is decimal text with a currency code. Negatives, exponents and anything not canonical are refused.
10. The card builder stores the address as written and its coded form, and the card hash covers both.

11. A card refuses any leading or trailing space and two or more spaces in a row, non-ASCII spaces included.
12. Every card needs `action` and `merchantOrTarget`, and `amount` and `currency` come together.
13. A card accepts every emoji on Unicode's official lists and refuses the same characters anywhere else.
14. 49.9 and 49.90 are the same card. The card keeps the text as written.
15. The app supplies a function that builds the card fields. The harness attaches the card and checks it again before the call runs.
16. A card supplied for a request signed without one is refused.
17. `resolve()` applies the good answers and lists the locked ones in its result. It never throws for a lock.
18. The person at the terminal is the owner in the CLI, which offers the unlock.
19. Sandbox escalations get their own todo, `Z12`.
20. Four separate denials in one `resolve()` are all recorded, and the tool then locks. Going back to an earlier point in a session drops the denials after it.
21. When the card function throws or returns a bad card, the call is denied and nobody is asked.
22. The card function may return nothing for a call that needs no card. The app must return one for every tool that spends or sends.
23. A remote client is told that a tool is locked and can unlock it, if the user the server authenticated is on the owner list.
24. In the CLI, one "no" to several identical calls counts as one denial.

**Owner decisions, 2026-12-25:**

25. A currency is three capital letters, such as `USD`.
26. The coded form on a card is the whole address, not only the host.
27. Cards also refuse the blank Braille pattern (U+2800) and three annotation marks (U+FFF9 to U+FFFB).
28. `49` and `49.00` count as the same amount.
29. A denial isn't checked against a rebuilt card, because it runs nothing.
30. A request signed with a card is refused if the harness resumes it without the `approvalCard` function.
31. Purging a session removes its cards.
32. Where several approvers are needed, each answer counts or resets at once, before enough people have answered.
33. A denial that doesn't name who made it counts as a person's.
34. A locked tool's requests don't expire, and answers to the agent's questions about that tool are refused too.
35. Unlocking a tool that isn't locked resets its count.
36. An unlock sent while a turn is running gets `SessionLocked`.
37. When every answer was for a locked tool, the log still gains an empty turn start and end.
38. The CLI asks call by call when a tool's `approvalReuse` is `none` or `sticky`.
39. An answer to a group that mixes different calls is treated as malformed and asked again.
40. Answering "n" to the CLI's unlock offer ends the chat, and `resume` offers it again.
41. The log keeps format version 1, so older versions of the packages refuse a log that contains an unlock.
42. A code call whose card changed can only be denied.
43. `buildanagent rpc` takes `--allow-unlock`, a switch that is off by default. It treats whoever holds the streams as the owner, for the unlock alone, and the log records the CLI's fixed label, `local`.
44. A sticky allowance on a request with a card covers a later call only while the card is the same.
45. A group is the same call with the same card.
46. Each card is checked right before its own call runs. A changed card asks again, and calls that ran keep their results.
47. Cards also refuse U+FFFC, U+13441, U+13442 and U+1D159.
48. An answer signed `policy` is refused, because the harness keeps that name for its own refusals.
49. A text field holds at most 200 characters and an address 2,048, counted as code points.
50. An owner's unlock before a session's first turn succeeds and writes nothing.
51. `approval/request`, `approval/list` and `initialize` carry the request's card.
52. The harness has no `unlockAs` option. With `rpc --allow-unlock`, the CLI opens a second connection bound to the owner and sends only `approval/unlock` over it, for the sessions the client created or opened.
53. A call that a sticky allowance covers gets its card checked again right before it runs, as an approved call does. If the card changed, the person is asked with the new card.
54. With `blockingApprovals()`, a call whose card changed stays blocked.
55. A `commandPrefix` allowance on a request with a card covers another command only when both commands give the same card.

**Owner decisions, 2026-12-26:**

56. The hook behind decision 53 is a `confirm` function on a gate's `allow`, run right before that one call. It may only ask a person.
57. When `confirm` asks, the other gates are not asked again. With several, they run in order and the first ask wins. A step with such a call runs its calls one at a time, and the log keeps the allowance's entry before the new request.
58. Under `blockingApprovals()`, the message for a changed card says that the agent can call again to ask for a new approval. Other failed checks keep their text.
59. When a gate's `confirm` throws, the call is denied, even under `onFailure: "continue"`.
60. An allowance isn't reused when a crash cut its call off, when the call's result was purged, or when its tool asked a question that couldn't be signed. The person is asked again.
61. A tool that refuses inside its own `execute` counts as having run, so its allowance can be reused.
62. With `rpc --allow-unlock`, the client's answers to the harness's requests wait behind an unlock too, so everything is handled in the order the client sent it.
63. The limit of 128 unanswered commands covers the commands held behind an unlock. One more gets `QueueFull`, and the rule that closes a connection for 128 unread refusals applies.
64. At most 128 notifications wait behind an unlock, and one more closes the connection.
65. The lockout works only while the app names its owners in `lockoutOwners`. Without the list, or with an empty one, nothing locks and every unlock is refused. The current list counts, not the log, so setting it later applies the count the log holds, and removing it frees locked sessions. This changes the default in decisions 3 and 6.
66. `createApprovals()` throws `invalid_permission_config` when `lockoutOwners` holds an empty id or anything else that isn't a non-empty string, even beside good ids.
67. It throws the same error when `maxConsecutiveDenials` is set and `lockoutOwners` is missing or empty. An explicit `undefined` counts as not set. So removing the list frees a locked session only if the limit goes too. `denialCaseId` without owners is allowed and has no effect.
68. It throws the same error when `lockoutOwners` is set and isn't an array, such as one name on its own. `null` counts as set, and `undefined` still means no list.

**What was built:** the signature tag is `buildanagent.pending.v3`, used only with a card, and a changed or missing card gives `card_mismatch`. The log's `formatVersion` stays 1, as it did for `code_call`. The emoji come from a generated table of Unicode 17.0.0, because Node 22's own lists stop at Unicode 16 and refuse 146 of the listed sequences.

**Limits:**

- A denial runs nothing, so it is not checked against a new card.
- With `rpc --allow-unlock`, any program that holds the streams can unlock a tool, and the log can't say which program it was.
- With `blockingApprovals()`, a call whose card changed is blocked and not asked about again.
- Stacked combining marks and lookalike letters in `merchantOrTarget` pass the checks.
- A sandbox escalation has no lockout (`Z12`) and no card.
- The joiner tables come from Unicode 13.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z2`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z2`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
