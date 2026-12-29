---
"@buildanagent/sdk": minor
"@buildanagent/harness": minor
"@buildanagent/cli": minor
---

An app can now hear how each handoff ended, for example to let the agent use a page again that a person had taken over. Pass `onHandoffEnd` to `run()`, `continueRun()`, `createHarness()` or `runCli()`. It gets the handoff's id, the call, the tool, what the tool handed over, and the ending: `confirmed`, `not_done`, `unknown`, `cancelled`, or `not_asked` when no person ever heard of the handoff.

Each handoff has an id of its own, in every run and session, unless your own id generator (`idGenerator`, or `newId` in the harness) repeats one. A tool reads it from the new `ctx.handoffId()`, the signed request has it as its `id`, and `onHandoffEnd` gets it as `handoffId`. Code that builds a `ToolContext` itself, such as a test, must add the function.

A run reports each handoff once, also when you stop it or when another call fails. After a crash the function can hear of one handoff twice, so write it so that a second call does no harm. A function that throws changes nothing that the model reads. A run emits `hook_error`. A code call, or a turn that died, puts the message in the logged result's `details.error`.
