---
"@buildanagent/protocol": minor
"@buildanagent/harness": minor
---

New: a `tool_result` entry in the session log has an optional `outcome`, so a program can read what a call did without parsing text. It holds the kind of the write outcome the tool returned: `applied`, `not_applied`, `compensated`, `partial` or `unknown`. A write gets `unknown` when it threw, when a crash cut it off, or when the client that runs the tool closed, answered with an error, or sent something that is not a tool result. The rerun of a sandbox escalation follows the same rule. The harness fills the field in and never reads it from text. A client that runs a tool can't report an outcome yet.

When a tool returns an outcome and also asks the person a question, the question's `approval_requested` entry has the same optional `outcome`. The call's `tool_result` gets it once the question is answered, unless the call has to run again. Then the last run's outcome counts, with one exception: `not_applied` or `compensated` after an earlier `applied` gives `unknown`.

Read `applied` as done, `not_applied` and `compensated` as not done, and `partial` and `unknown` as unknown. An entry without the field can't tell you: its tool returned no outcome, its call never ran, a read-only call failed, or an older version wrote it.

The session log keeps `formatVersion` 1. Older versions of the packages load such a log and ignore the field. The JSON Schemas refuse fields they don't list, so validate a new log, or an `entry_appended` message, with the schema of this release.
