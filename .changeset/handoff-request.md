---
"@buildanagent/agent-safety": minor
"@buildanagent/sdk": minor
"@buildanagent/protocol": minor
"@buildanagent/harness": minor
"@buildanagent/cli": minor
---

Breaking Changes: `SignedPendingRequest.kind` gains `"handoff"`, and `Resolution` gains `{ requestId, report, by? }` with `report` either `"finished"` or `"cancelled"`. Code that switches over either type needs a new case.

New: `signPending()` signs a third kind of request, the handoff, for a step in the browser that only a person can do, such as a login at a bank. Its `handoff` field, of type `HandoffDetails`, holds the `https` site, a short name for what is in the way, the browser profile and an optional `https` address to open in the person's own browser. The signature covers all four. `signPending()` stores both addresses in their coded form, so a lookalike host name shows, and refuses a `question`, a `reason` or a `card` on a handoff.

`verifyResolution()` accepts only `finished` or `cancelled` for a handoff. Requests signed before still verify.

Nothing pauses with a handoff yet. Until the SDK can resume one, `continueRun()` throws `invalid_run_options` for a context that holds one, and `signedToolApproval()` denies the call.

Update all your buildanagent packages together. An older version opens a session with a handoff, shows an ordinary approval in its place, and allowing it could start the call again. The session log keeps `formatVersion` 1.
