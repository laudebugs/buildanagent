---
"@buildanagent/harness": minor
---

Add `memoryLock()` to `@buildanagent/harness/session`, a `SessionLock` that keeps its locks in the process's memory, beside `memoryStore()` and `memoryIndex()`. It runs anywhere, its holds never expire, and a release frees a session only while the handle's token still holds it.
