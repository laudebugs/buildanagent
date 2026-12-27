---
"@buildanagent/sdk": minor
"@buildanagent/agent-safety": patch
"@buildanagent/harness": minor
"@buildanagent/protocol": minor
---

Breaking Changes: `RunResult` has a tenth stop reason, `awaiting_handoff`, and a tool result's `pause` a second kind, `handoff`. Code that switches over every stop reason, or reads `pause.question` without checking `pause.kind`, needs a new case. `DEFAULTS_HASH` changes, because the texts for a handoff are new.

A tool can now stop a run so that a person takes over the browser, for example to sign in. It returns `pause: { kind: "handoff", handoff: { site, obstacle, partition } }`, and the run ends `awaiting_handoff` with a signed request. The person reports `finished` or `cancelled`.

A person's word alone never counts as proof. Pass the new `checkHandoff` option to `continueRun()`: it gets the request and the call's input, and answers `"confirmed"`, `"not_done"` or `"unknown"`. Without it the model reads that the result is unknown. The tool never runs again to find out.

An answer that doesn't fit leaves the handoff waiting, and a request that changed ends the run with `request_unverified`. A harness session can't wait for a handoff yet, so its tool gets an error result. The new capability is `interactive_handoff_v1`.
