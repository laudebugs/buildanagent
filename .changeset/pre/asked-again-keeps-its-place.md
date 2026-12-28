---
"@buildanagent/sdk": patch
---

Fixed: when `continueRun()` asked several questions again and a gate then ended the run with an error, a call whose tool had already run got a result that said it was not run. It now gets no result, so its question can still be answered.
