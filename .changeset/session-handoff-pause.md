---
"@buildanagent/harness": minor
"@buildanagent/agent-safety": patch
---

A session can wait for a handoff, a step that only a person can do, such as signing in at a bank. The turn ends `awaiting_handoff`, and any process answers the request through `Approvals.resolve()` with `{ requestId, report }`, where the report is `finished` or `cancelled`. The new `checkHandoff` option of `createHarness()` finds out what really happened. An answer that doesn't fit throws `approval_refused` before the log holds it. The denial lockout, sticky allowances and grouped answers never cover a handoff. The `approval_wait` span says `finished` or `cancelled`. A handoff from `invokeTool()` still gives an error result.
