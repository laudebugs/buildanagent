---
"@buildanagent/harness": patch
---

A client that opens a very long session with an early `fromSeq` now gets the old entries sooner. For a session of 50,000 entries, the server needs less than half the processor time it needed before, so its other clients wait less too.
