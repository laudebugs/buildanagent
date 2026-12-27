---
"@buildanagent/harness": minor
---

New: `createCheckRunner()` in `@buildanagent/harness/permissions/node` runs a check, a small program of yours that judges one call, in a Node process of its own. The check has no network, no database modules, no other programs and no files outside its folder. It answers `YES`, `NO` or `CANNOT_ASSESS` with a reason, and the runner says when the check is broken or its folder has changed.

The wall stops accidents and not hostile code, so run only checks you trust. It needs Node 22.19 or later, and `createCheckRunner()` throws where the wall doesn't hold. An answer counts only when nothing in the check is still running. A check that never ends is stopped at its time limit, or soon after your app ends. It also works in the main process of an Electron app that keeps the `RunAsNode` fuse on. The pipeline doesn't use checks yet.
