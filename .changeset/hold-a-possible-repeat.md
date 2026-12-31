---
"@buildanagent/sdk": minor
"@buildanagent/agent-safety": minor
"@buildanagent/harness": patch
---

Breaking Changes: `ToolContext` has a new required field, `ownCallId`. If you build a `ToolContext` yourself, for example in a test, add it. A call that may repeat a write with an unknown outcome also no longer runs unchecked.

When a tool with `effect: { kind: "write" }` throws, returns `isError: true` without an `outcome`, or reports `unknown` or `partial`, nobody knows whether the write went out. Until now, the next call of that tool simply ran, and an email or a payment could go out twice. Within a run, and the runs that continue it, the SDK now holds that call:

- It asks the tool's new `effect.lookUp`, with a limit of 30 seconds or your `lookUpTimeoutMs`. A write that it finds also stops the other calls of that message that may repeat it. The tool's next result tells the model which writes were found.
- Without a clear answer, it asks a person. The approval request lists and signs the earlier calls in `repeatOf`. A yes counts for that one call. Another call of the same message that may repeat an earlier one needs its own yes. If the allowed call never starts, the next one asks again.
- When nobody can be asked, it refuses the call with the reason `POSSIBLE_REPEAT`, and the model goes on.

**Return a `not_applied` outcome for a failure that changed nothing**, such as a rejected address. A plain error result counts as unknown, so the tool's next call is held.

**Set the new run option `interactive: true` if your app can ask a person.** Otherwise a run without `blockingApprovals()` refuses such a call, unless your gate asks about it anyway. A tool that does no harm twice can say so with `effect.safeToRepeat`. A tool with an `effect.businessKey` runs as before.

**At 100 open writes, one yes does more.** The run then holds the tool's next call even if `safeToRepeat` is a function that clears it. The yes clears the list and covers the other calls of that message that repeat none of the 100. After a pause, those calls run without an answer of their own.

An identical retry of a call whose outcome allows `same_key` now runs under the first call's effect key: `ctx.callId` is the first call's id, and the new `ctx.ownCallId` is the call's own.

**Store the whole `context` of a result, protected like the messages.** Whatever the stop reason, its new `openWrites` lists the writes that aren't settled, with the input that each tool ran with. `continueRun()` reads the list from there. A new `run()` with the old messages as `history` takes the list in its new `openWrites` option.

A run reports each held call with a `write_repeat` event, and `CAPABILITIES` lists `repeat_protection_v1`. `DEFAULTS_HASH` changes, because the model reads new texts.

Requests signed before this release still verify. The harness doesn't hold repeated writes yet, so its sessions and its server don't list `repeat_protection_v1`.
