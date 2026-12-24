---
"@buildanagent/agent-safety": minor
"@buildanagent/sdk": minor
"@buildanagent/protocol": minor
"@buildanagent/harness": minor
---

Breaking Changes: three denials in a row by a person now lock a tool. `createApprovals()` then refuses every answer to that tool's requests with `APPROVAL_DENIAL_FLOOD`, a denial included, until an owner calls the new `Approvals.unlockDenialLockout()`. The lock is on by default, and nobody can unlock until you pass `lockoutOwners`, so set it. `maxConsecutiveDenials` changes the number and `denialCaseId` narrows what is counted. The count comes from the session log, so it holds after a restart.

Four types grew, so an exhaustive `switch` needs a new case and a hand-written `Approvals` needs a new method:

- `SessionEntry` and `SESSION_ENTRY_TYPES` gain `denial_lockout_unlocked`, `{ caseId, by }`. `formatVersion` stays 1, and an earlier `parseEntry()` refuses a log that holds the entry.
- `RejectionCause` gains `card_mismatch`, so the SDK's `ResolutionRejectionCause` and the `ai` adapter's `ApprovalRejectionCause` do too.
- `SafetyErrorCode` gains `invalid_card` and `unsafe_card_text`, and `HarnessErrorCode` gains `APPROVAL_DENIAL_FLOOD` and `unlock_refused`.
- `Approvals` gains `unlockDenialLockout()`.

New: `buildCanonicalApprovalCard()` builds an approval card from a closed set of checked fields, with no place for text the model wrote. `assertSafeCardText()` refuses bidi controls, control characters and invisible characters. Pass the card to `signPending()` and `verifyResolution()` as `card`, and a card that changed since the approval is refused with `card_mismatch`. `SignedPendingRequest` has an optional `cardHash` for it. A request without a card signs the same bytes as before, so stored pauses still verify. A validator built from the earlier JSON Schemas refuses `cardHash`, so rebuild it from the published schemas.
