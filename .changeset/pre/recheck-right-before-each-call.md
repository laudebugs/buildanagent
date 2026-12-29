---
"@buildanagent/sdk": minor
---

`continueRun({ recheck })` now asks about each approved call right before that call runs. Until now, it asked about all of them before the first one ran, so a change that one approved call made, such as closing an account, couldn't stop the next. Approved calls run one at a time when you pass `recheck`, as they do with `approvalCard`. The policy check comes before the card is built again. Aborting the run now also ends the wait for a `recheck` that doesn't answer.
