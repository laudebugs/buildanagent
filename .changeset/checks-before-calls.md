---
"@buildanagent/harness": minor
---

Add `createChecks()` to `@buildanagent/harness/permissions`. It lets your check programs judge a tool call before it runs: a `NO` refuses the call, and a check that can't decide asks a person, even when a lease covers the call. The question shows the text a check quotes, labelled as text from the page. The same list of checks answers a lease's `requireCheckPass`.
