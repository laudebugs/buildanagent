---
"@buildanagent/harness": patch
"@buildanagent/cli": patch
---

Stamp the harness's real version into each session header and `initialize` answer. `createHarness()` now defaults `harnessVersion` to the new `HARNESS_VERSION` export, where it fell back to `0.0.0`, so `buildanagent rpc` reports the installed version in `serverInfo.version`.
