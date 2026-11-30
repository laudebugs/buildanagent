---
"@buildanagent/harness": patch
---

The egress proxy now half-closes a refused request's connection after its answer, so a client that is still sending a large body receives the 403 instead of a connection reset.
