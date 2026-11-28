---
"@buildanagent/harness": minor
---

Add `memoryLock()` to `@buildanagent/harness/session`, a `SessionLock` that keeps its locks in the process's memory, beside `memoryStore()` and `memoryIndex()`. It runs anywhere, its holds never expire, and a release frees a session only while the handle's token still holds it.

`TurnResult` gains `answer`, the model's answer as text: the text blocks of the turn's last message, joined, when that message is the model's, calls no tool and ended without an error or an abort. A turn that ends on a tool call or its result, a pause, a failed or aborted model call, or a message with no text has an `answer` of `undefined`.
