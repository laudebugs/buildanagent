---
"@buildanagent/agent-safety": minor
---

New: `isLoopbackHost(host)` tells whether a host is the computer itself: `localhost`, an address in `127.0.0.0/8` or `[::1]`. `egressGuard()`, `explicitProvider()` and `checkModelRoutes()` already used this rule, and still do.
