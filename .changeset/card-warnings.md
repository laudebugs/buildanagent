---
"@buildanagent/agent-safety": minor
"@buildanagent/sdk": minor
"@buildanagent/protocol": minor
"@buildanagent/harness": minor
"@buildanagent/cli": minor
---

Breaking Changes: `SafetyErrorCode` gains `card_source_mismatch`, so an exhaustive `switch` needs a new case.

New: an approval card can hold `warnings`, a list of up to 10 warnings from the seller, such as "Final Sale", of 200 characters each. The card's hash covers them, so an approval no longer fits once a warning was added, dropped, reworded or moved. A card without warnings keeps its hash, so stored requests still verify.

New: `assertCardMatchesSource(card, { amount, currency, warnings })` in `@buildanagent/agent-safety` throws `card_source_mismatch` when the card lacks a warning of its source or shows another price. Call it in your `approvalCard` function, where an error denies the call and nobody is asked. All three values are required, so it can't check a call without a price.

New: the CLI prints each warning directly above "Allow?".

Update all your buildanagent packages together. An older client asks for the approval without showing the warnings, and the person can still approve. An older harness or SDK runs nothing when you approve a request whose card has warnings, because it knows only its own list of fields. The session log keeps `formatVersion` 1.

The words and punctuation of a warning must match. Capitals, extra spaces and how an accented letter is stored make no difference. Capitals follow no language's own rules, so the Turkish `ı` counts as `i`, and `İ` does not.

Changed: the CLI also prints blank characters such as U+2800 and U+3164, and the rest of the invisible characters that an approval card refuses, as escapes.
