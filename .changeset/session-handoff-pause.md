---
"@buildanagent/harness": minor
"@buildanagent/protocol": minor
"@buildanagent/cli": minor
"@buildanagent/agent-safety": patch
---

Breaking Changes: the server's requests have a fourth method, `handoff/request`. A client that switches over every method needs a new case. A client that answers it with an error leaves the handoff waiting in the log.

A session can now wait for a handoff, a step that only a person can do, such as signing in at a bank. The turn ends `awaiting_handoff`, and any process answers the request through `Approvals.resolve()` with `{ requestId, report }`, where the report is `finished` or `cancelled`. One report is enough, whatever the quorum policy says, and the person who asked the agent may give it. An answer that doesn't fit throws `approval_refused` before the log holds it.

The new `checkHandoff` option of `createHarness()` and `runCli()` finds out what really happened. Without it, the agent reads that nobody confirmed the step.

The server sends `handoff/request` with the session and the signed request. The answer holds exactly one resolution, and `$/cancelRequest` withdraws the request. `initialize` and the session header list `interactive_handoff_v1`.

`buildanagent chat` and `resume` show the site, what is in the way and the address to open, and take `finished`, `cancelled`, `f` or `c`. Without `--json`, they and `run` print which site waits when nobody answers. When input ends, `chat` and `resume` name every step that still waits, approvals and questions included. They also say when an answer given just before was not used, because its step waits again or its call was cancelled before it ran.

A handoff from `invokeTool()` still gives an error result, because a code call has no turn that could wait. The `approval_wait` span says `finished` or `cancelled`.
