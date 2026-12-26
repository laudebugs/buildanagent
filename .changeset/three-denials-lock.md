---
"@buildanagent/agent-safety": minor
"@buildanagent/sdk": minor
"@buildanagent/protocol": minor
"@buildanagent/harness": minor
"@buildanagent/cli": minor
---

Breaking Changes: three denials in a row by a person now lock a tool. `Approvals.resolve()` then applies no answer to that tool's requests, a denial included, until an owner calls the new `Approvals.unlockDenialLockout()`. `resolve()` never throws for a lock. Its result has a new `locked` list, with the request, the case and the code `APPROVAL_DENIAL_FLOOD` for each answer left out. The other answers are applied. Read that list after each call. The lock is on by default, and nobody can unlock until you pass `lockoutOwners`, so set it. `maxConsecutiveDenials` changes the number and `denialCaseId` narrows what is counted. The count comes from the session log, so it holds after a restart.

Several public types grew, so an exhaustive `switch` needs a new case and a hand-written `Approvals` needs a new method and a `locked` list:

- `SessionEntry` and `SESSION_ENTRY_TYPES` gain `denial_lockout_unlocked`, `{ caseId, by }`, and `approval_requested` gains an optional `card`. `formatVersion` stays 1, and an earlier `parseEntry()` refuses a log that holds the new entry.
- `RejectionCause` gains `card_mismatch`, so the SDK's `ResolutionRejectionCause` and the `ai` adapter's `ApprovalRejectionCause` do too.
- `SafetyErrorCode` gains `invalid_card`, `unsafe_card_text` and `unsafe_card_padding`, and `HarnessErrorCode` gains `unlock_refused` and `approver_name_reserved`.
- `ClientCommand`, `CLIENT_METHODS` and `ClientResultMap` gain `approval/unlock`, `HarnessEvent` gains `denial_lockout`, and `ErrorCodes` gains `UnlockRefused` (-32005).
- `Approvals` gains `unlockDenialLockout()`, and `resolve()` returns the new `ResolveResult`.

Changed: an answer signed `by: "policy"`, the harness's own name, is now refused.

New: `buildCanonicalApprovalCard()` builds an approval card from a closed set of checked fields, with no place for text the model wrote. Each card needs `action` and `merchantOrTarget`, and `amount` and `currency` come together. `assertSafeCardText()` refuses bidi controls, control characters, invisible characters and extra spaces, and accepts every emoji on Unicode 17's lists. Pass the card to `signPending()` and `verifyResolution()` as `card`. A card that changed since the approval is refused with `card_mismatch`, and so is a card for a request signed without one. The amounts 49.9 and 49.90 give the same card hash. A field takes at most 200 characters, and an address 2,048.

New: `approvalCard` on `run()`, `continueRun()` and `createHarness()` builds a card for each call that needs approval. The request signs the card's hash, and the card is built and compared again right before the approved call runs, one approved call at a time.

In the harness, a sticky allowance covers a later call only while its card is the same, checked again right before the call runs.

If the `approvalCard` function throws or returns a bad card, the call is denied and nobody is asked. It may return `undefined` for a call that needs no card, so return a card for every tool that spends or sends. Without `approvalCard`, a request signs the same bytes as before, so stored pauses still verify. A validator built from the earlier JSON Schemas refuses `cardHash` and `card`, so rebuild it from the published schemas.

Changed: a sticky allowance, with or without a card, now covers a later call only once the log shows that its own call ran.

New: an `allow` from `beforeToolCall` may carry `confirm`, a function the run calls right before that one call. It returns nothing to let the call run, or a `ConfirmAsk` to ask a person instead, and no gate is asked again. A `confirm` that throws denies the call. A step with a `confirm` runs its calls one at a time.

Changed defaults: when `blockingApprovals()` blocks a call because its card changed, the model reads that it can call again to ask for a new approval. A call whose card can't be built has its own text too. `DEFAULTS_HASH` changes with them.

New: over the protocol, a `denial_lockout` event tells every watching client that an answer was not applied because its tool is locked, and `approval/unlock` unlocks it. The owner is the user the host bound the connection to, never a value the client sends. `approval/request` and `initialize` carry each request's card as an optional `card`, and `approval/list` as `pendingCards`.

New: `buildanagent rpc --allow-unlock` accepts `approval/unlock`, and the log records the unlock under `local`. Any program that holds the streams can then unlock a tool in the sessions it created or opened. The flag is off by default and grants nothing else. What the client sends behind an unlock is handled after it, and the limit of 128 unanswered commands covers the commands that wait.

New: one answer to an `approval/request` may cover several waiting requests for the same tool, input and card, and counts as one. `ResolveOptions.group` takes `"named"` for the same purpose.

New: when you answer about a tool you have denied three times in a row, `buildanagent chat` and `resume` offer to unlock it. One answer to several identical calls now counts once, and a tool whose `approvalReuse` forbids grouping is asked about call by call.
