---
"@buildanagent/harness": minor
---

Add `memoryLock()` to `@buildanagent/harness/session`, a `SessionLock` that keeps its locks in the process's memory, beside `memoryStore()` and `memoryIndex()`. It runs anywhere, its holds never expire, and a release frees a session only while the handle's token still holds it.

`TurnResult` gains `answer`, the model's answer as text: the text blocks of the turn's last message, joined, when that message is the model's, calls no tool and ended without an error or an abort. A turn that ends on a tool call or its result, a pause, a failed or aborted model call, or a message with no text has an `answer` of `undefined`.

The tool registry's `register()` and `registerAll()` take a definition from `defineTool()` as it is, typed input and host context included, with no cast and no registration object. A definition passed alone registers under its own name with the source `builtin` and every default. The parameter type widens to `ToolRegistration | ToolDefinition<unknown, unknown, unknown>`, so code that reads `Parameters<ToolRegistry["register"]>[0]` as a `ToolRegistration` should name `ToolRegistration` instead.
