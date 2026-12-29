---
"@buildanagent/sdk": minor
"@buildanagent/harness": minor
---

**Fixed: a write could be skipped although the agent said it was done.** Some providers and local servers use a tool call's id again, for example because they count from zero in every message. `guardedWrite()` without a business key tells writes apart by that id. So a second message to the same person could be taken for the first one: it was never sent, and the agent read that it had taken effect. A second write with other content was refused with `IDEMPOTENCY_KEY_REUSED`. Now each call gets an id that no earlier call of the session had, so each write goes out. **If you can't update yet, set a business key for every tool that sends, pays, submits or deletes**, such as `email:{threadId}:{draftId}`.

**One case still needs that key after the update.** If a write's outcome is unknown (a crash, a timeout, an abort) and the model asks for it again, it goes out twice. With a provider that uses ids again, the second write was sometimes skipped by chance before. That no longer happens.

Fixed: when one message gave two calls the same id, a person could not answer the question about one of them, and the session could get stuck. The log could also name the wrong tool for a result. Each of the two calls now has its own id, question and result. No call had run without a yes.

The SDK replaces an id that is empty or already used with nine letters and digits, before any event, hook, tool or log sees the call. A `warning` event with `code: "call_id_changed"` carries the tool, the new `callId`, the model's `givenCallId` and the `reason`. A run warns for each repeat within one message, but only once for ids from earlier messages. The provider's dashboard still shows the id that the model gave.

Add `usedCallIds` to the options of `run()` and `continueRun()`. Pass it the ids of all earlier calls if your app shortens a long conversation before it goes on. The harness does this for you, from the session's log. `CAPABILITIES` lists the new behaviour as `unique_call_ids_v1`. Logs written before this release read as they did.

If you test with `recordPairs()` and `replayPairs()`, record again any run in which the model used an id twice. Such a recording from before this release no longer matches, because the next request now carries the new id. Other recordings still replay.
