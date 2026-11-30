---
"@buildanagent/harness": patch
---

The egress proxy now half-closes a refused request's connection after its answer, so a client that is still sending a large body receives the 403 instead of a connection reset. The socket stays open for up to 1 second with no byte cap. That is about 12 times longer than before for a client that ignores the end of stream (measured: destroyed by 1.04 s). Under 200 concurrent flooding clients, memory use on Node briefly rose from 224 MB to between 335 and 442 MB. A client that has not read the 403 within that second can still be reset.
