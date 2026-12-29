---
"@buildanagent/sdk": minor
"@buildanagent/harness": minor
"@buildanagent/cli": minor
---

An app can now hear how each handoff ended, for example to let the agent use a page again that a person had taken over. Pass `onHandoffEnd` to `run()`, `continueRun()`, `createHarness()` or `runCli()`. It gets the handoff's id, the call, the site and one word: `confirmed`, `not_done`, `unknown`, `cancelled`, or `not_asked` when no person ever heard of the handoff.

Each handoff has an id of its own, in every run and session. A tool reads it from the new `ctx.handoffId()`, the signed request has it as its `id`, and `onHandoffEnd` gets it as `handoffId`. Code that builds a `ToolContext` itself, such as a test, must add the function.

A run reports each handoff once, also when you stop it or when another call fails. After a crash the function can hear of one handoff twice, so it must bear that. A function that throws emits `hook_error`, and the model reads the same text.
