---
"@buildanagent/harness": patch
---

The egress proxy now half-closes a refused request's connection after its answer, so a client that is still sending a large body receives the 403 instead of a connection reset. The socket stays open for up to 1 second with no byte cap, about 12 times longer than before for a client that ignores the end of stream (measured: destroyed by 1.04 s), and under 200 concurrent flooding clients the memory use briefly rose to 335 to 442 MB from 224 MB on Node. A client that has not read the 403 within that second can still be reset.
