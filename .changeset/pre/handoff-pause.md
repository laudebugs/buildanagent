---
"@buildanagent/sdk": minor
"@buildanagent/agent-safety": minor
"@buildanagent/harness": minor
"@buildanagent/protocol": minor
---

Breaking Changes: `RunResult` has a tenth stop reason, `awaiting_handoff`, and a tool result's `pause` a second kind, `handoff`. Code that switches over every stop reason, or reads `pause.question` without checking `pause.kind`, needs a new case. `DEFAULTS_HASH` changes, because the texts for a handoff are new.

A tool can now stop a run so that a person takes over the browser, for example to sign in. It returns `pause: { kind: "handoff", handoff: { site, obstacle, partition } }`, and the run ends `awaiting_handoff` with a signed request. The person reports `finished` or `cancelled`.

A person's word alone never counts as proof. Pass the new `checkHandoff` option to `continueRun()`: it gets the request and the call's input, and answers `"confirmed"`, `"not_done"` or `"unknown"`. Without it the model reads that the result is unknown. The tool never runs again to find out.

A handoff reaches the person whatever the tool reported with it. If the tool reported a write outcome first, such as a placed order, the request signs its kind in the new `outcome` field, and the model reads that before anything else. In agent-safety, `signPending()` takes `outcome` for a handoff. A handoff signed by an earlier alpha no longer verifies.

An answer that doesn't fit leaves the handoff waiting, and a request that changed ends the run with `request_unverified`. A harness session can't wait for a handoff yet, so its tool gets an error result. The SDK's new capability is `interactive_handoff_v1`. A harness server and a session header leave it out until a session can wait for a handoff.

A question or a handoff that can't be signed now keeps the outcome that its tool reported. For such a question the model no longer reads that the call was not run, because the tool did run. A `pause` of an unknown kind throws `invalid_tool_result`, or `invalid_hook_result` when a hook returned it.
