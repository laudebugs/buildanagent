---
"@buildanagent/agent-safety": minor
"@buildanagent/sdk": minor
"@buildanagent/protocol": minor
"@buildanagent/harness": minor
"@buildanagent/cli": minor
---

Breaking Changes: three denials in a row by a person now lock a tool. `Approvals.resolve()` then applies no answer to that tool's requests, a denial included, until an owner calls the new `Approvals.unlockDenialLockout()`. It never throws for a lock: its result has a new `locked` list, with the request, the case and the code `APPROVAL_DENIAL_FLOOD` for each answer it left out, and the other answers are applied. Read that list after each call. The lock is on by default, and nobody can unlock until you pass `lockoutOwners`, so set it. `maxConsecutiveDenials` changes the number and `denialCaseId` narrows what is counted. The count comes from the session log, so it holds after a restart.

Four types grew, so an exhaustive `switch` needs a new case and a hand-written `Approvals` needs a new method and a `locked` list:

- `SessionEntry` and `SESSION_ENTRY_TYPES` gain `denial_lockout_unlocked`, `{ caseId, by }`, and `approval_requested` gains an optional `card`. `formatVersion` stays 1, and an earlier `parseEntry()` refuses a log that holds the new entry.
- `RejectionCause` gains `card_mismatch`, so the SDK's `ResolutionRejectionCause` and the `ai` adapter's `ApprovalRejectionCause` do too.
- `SafetyErrorCode` gains `invalid_card`, `unsafe_card_text` and `unsafe_card_padding`, and `HarnessErrorCode` gains `unlock_refused`.
- `Approvals` gains `unlockDenialLockout()`, and `resolve()` returns the new `ResolveResult`.

New: `buildCanonicalApprovalCard()` builds an approval card from a closed set of checked fields, with no place for text the model wrote. Each card needs `action` and `merchantOrTarget`, and `amount` and `currency` come together. `assertSafeCardText()` refuses bidi controls, control characters, invisible characters and extra spaces, and accepts every emoji on Unicode 17's lists. Pass the card to `signPending()` and `verifyResolution()` as `card`. A card that changed since the approval is refused with `card_mismatch`, and so is a card for a request signed without one. The amounts 49.9 and 49.90 are the same.

New: `approvalCard` on `run()`, `continueRun()` and `createHarness()` builds a card for each call that needs approval. The request signs the card's hash, and the card is built and compared again before the approved call runs. Without `approvalCard`, a request signs the same bytes as before, so stored pauses still verify. A validator built from the earlier JSON Schemas refuses `cardHash` and `card`, so rebuild it from the published schemas.

New: `buildanagent chat` and `resume` offer to unlock a tool you denied three times in a row.
