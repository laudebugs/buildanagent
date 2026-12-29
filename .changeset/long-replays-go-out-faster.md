---
"@buildanagent/harness": patch
---

A client that opens a very long session with an early `fromSeq` now gets the old entries sooner. Opening a session of 50,000 entries this way now takes the server less than half the processor time, so its other clients wait less too.
