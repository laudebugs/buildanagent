---
"@buildanagent/sdk": minor
"@buildanagent/agent-safety": minor
"@buildanagent/harness": patch
---

A call that may repeat a write with an unknown outcome no longer runs unchecked.

A tool with `effect: { kind: "write" }` throws, or reports `unknown` or `partial`, and nobody knows whether the write went out. Until now, the next call of that tool simply ran, and an email or a payment could go out twice. Within one run, the SDK now holds that call:

- It asks the tool's new `effect.lookUp`, with a limit of 30 seconds or your `lookUpTimeoutMs`.
- Without a clear answer, it asks a person. The approval request lists and signs the earlier calls in `repeatOf`.
- When nobody can be asked, it refuses the call with the reason `POSSIBLE_REPEAT`, and the model goes on.

**Set the new run option `interactive: true` if your app can ask a person.** Otherwise a run without `blockingApprovals()` refuses such a call, unless your gate asks about it anyway. A tool that does no harm twice can say so with `effect.safeToRepeat`, and a tool with an `effect.businessKey` runs as before.

An identical retry of a call whose outcome allows `same_key` now runs under the first call's effect key: `ctx.callId` is the first call's id, and the new `ctx.ownCallId` is the call's own.

A run reports each held call with a `write_repeat` event, a paused run keeps its open writes in `context.openWrites`, and `CAPABILITIES` lists `repeat_protection_v1`. `DEFAULTS_HASH` changes, because the model reads new texts. If you build a `ToolContext` yourself, for example in a test, add `ownCallId`.

Requests signed before this release still verify. The harness doesn't hold repeated writes yet, so its sessions and its server don't list `repeat_protection_v1`.
