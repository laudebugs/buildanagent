# SDK error codes

Every code that @buildanagent/sdk sets on a SdkError: what happened, why and how to fix it.

`@buildanagent/sdk` throws a `SdkError` and sets `code` to one of these 13 values. Read `error.code` to tell the causes apart, and test for the class with `isSdkError()`, which also works across two copies of the package. The [table of all error codes](https://docs.buildanagent.fyi/reference/error-codes.md) lists every package.

## `invalid_tool_definition`

**What happened.** A tool was refused before the run started.

**Why.** The tool breaks a rule:

- Its name is not a string or does not fit the canonical rule.
- Its description is not a string, or `execute` is not a function.
- `exposure` is not `direct`, `deferred` or `hidden`, or `executionMode` is not `parallel` or `sequential`. `resourceKey` or `progressKey` is not a function.
- Its input schema is not draft 2020-12 or draft 7, does not compile, or a Standard Schema cannot describe it as JSON Schema.
- Two tools share a name.

**Fix.** Read the message, which names the tool and the field. Rename or repair the tool. A `resourceKey` function that throws, or returns anything but a string, throws this code when the tool is called.

## `invalid_tool_result`

**What happened.** A tool returned something the pipeline cannot use, so it threw.

**Why.** The tool's `execute` returned a value that is not an object whose `content` is a list of text and image blocks, or it returned a write outcome that agent-safety refuses. A failure you want the model to see is not thrown this way.

**Fix.** Return `{ content: [{ type: "text", text }] }`, and build a write outcome with the agent-safety helpers. To report a failure to the model, return a result with `isError: true` instead of throwing.

## `invalid_run_options`

**What happened.** `run()` or `continueRun()`, or a helper next to them, refused an option.

**Why.** An option has the wrong type or range:

- The model is not from `createModel()`.
- `maxSteps`, `turnRetries`, `turnRetryDelayMs`, `budgetUsd`, `depth` or `maxDepth` is out of range.
- `signer`, `sleep`, an observer or an interceptor is not what it must be.
- `signer` uses Ed25519. Approvals need a secret key, so pass a signer that holds one, such as `hmacSigner()`.
- `app` has no canonical JSON form.
- A steering message is empty.
- `continueRun()` got a context it cannot resume, such as two pending requests with one id.

**Fix.** The message names the option. Pass a model from `createModel()`, keep numbers in range, and give `app` plain JSON. For `continueRun()`, pass the `context` that the earlier run returned, unedited.

## `invalid_model_stream`

**What happened.** A model call threw because the model's stream ended without a final message.

**Why.** The stream closed with neither a `done` nor an `error` event. The stream rule requires exactly one of them last.

**Fix.** Make the model end its stream with `done` or `error`. Check a custom model with `assertStreamContract()` from the gateway's testing export.

## `max_depth_exceeded`

**What happened.** A run that a tool started was refused because it nested too deep.

**Why.** Each run a tool starts is one level deeper than the tool's own run. A run at a depth above `maxDepth`, which defaults to 2, is refused. The tool that started it sees the thrown error, which the run turns into an error result for the model.

**Fix.** Pass `depth: ctx.depth + 1` and `maxDepth: ctx.maxDepth` from the tool's context. Raise `maxDepth` only if you want deeper nesting.

## `invalid_hook_result`

**What happened.** An interceptor returned something its hook does not allow, and the run threw.

**Why.** A hook broke its return rule:

- `beforeToolCall` returned no decision, a decision other than `allow`, `deny` or `ask`, `deny` without a reason, or a replacement input that the tool's schema rejects.
- `beforeModelCall` returned a stop or patch with a wrong field, or `activeTools` that names a tool the run lacks.
- `afterModelCall` returned a message that is not an assistant message.
- `afterToolCall` returned content that is not a list of text and image blocks.

**Fix.** Return what the hook's type states. The message names the hook and the field.

## `hook_failed`

**What happened.** An interceptor threw, and the run failed closed.

**Why.** A hook threw while `interceptors.onFailure` was `fail_closed`, which is the default. Only four hooks raise this code: `transformContext`, `beforeModelCall`, `afterModelCall` and `shouldStop`. The run catches it and ends with an `error` result whose `error.kind` is `hook`, so your code never sees it thrown. If an abort caused the failure, the run ends `aborted` instead. A failed `beforeToolCall` denies the call, and a failed `afterToolCall` withholds the result. Neither creates this code, and the run goes on.

**Fix.** Fix the hook; the `hook_error` event and the result's message say which one failed and why. For a hook that is only advisory, such as logging, set `onFailure` to `continue`, which skips a failed hook and goes on.

## `run_stopped`

**What happened.** `runOrThrow()` threw a `RunStoppedError` because the run did not finish.

**Why.** The run ended with a stop reason other than `done`, such as reaching `maxSteps`, pausing for an approval or an error. The error carries the whole result and the context to continue from.

**Fix.** Read `stopReason` and `result` on the error. For a paused run, resume with `continueRun()` and the context. Use `run()` instead, and read the result, if you expect a run to stop early. See [stop reasons](../../concepts/stop-reasons.md).

## `undelivered_message`

**What happened.** A `steer()` or `followUp()` message was never applied.

**Why.** The run had already ended, or it ended before reaching the next step boundary where a message is delivered.

**Fix.** Treat the rejected promise as a message that did not arrive. To keep the text, start a new run or `continueRun()` with it.

## `unexpected_model_call`

**What happened.** A `ScriptedModel` was called more often than its script allows.

**Why.** Each call takes the next response in the script. The code under test made more model calls than the script lists, which is an `UnexpectedModelCallError`.

**Fix.** Add the missing response to the script, or fix the code under test so it makes the calls you meant. See [test with ScriptedModel](../../testing/scripted-model.md).

## `invalid_recording`

**What happened.** `recordPairs()` or `replayPairs()` refused a recording.

**Why.** The options or the pairs are malformed. These are the causes:

- `recordPairs()` has a `providerVersion` that is missing or blank.
- `expiresAt` is not an ISO 8601 time or is not later than the recording time, or a custom clock returns a time that is not ISO 8601.
- `replayPairs()` got an empty list, a pair lacking a stamp, a request or response events, or a stamp whose `expiresAt` is not a time.

**Fix.** Pass a `providerVersion` and a future `expiresAt` when you record, and a clock that returns ISO 8601 times. Pass the whole recorded list when you replay. A hand-edited recording file is the usual cause of the replay cases, so record it again.

## `recording_expired`

**What happened.** `replayPairs()` refused a recording because it is out of date.

**Why.** The time of the replay is at or past the `expiresAt` in the recording's stamp.

**Fix.** Record it again, as the message says. Set a later `expiresAt` if you want it to last longer.

## `recording_mismatch`

**What happened.** `replayPairs()` found that the recording does not match what you asked for.

**Why.** Pairs have different stamps. The recording was made with another release line of the SDK. A stamp field, such as the provider version, differs from the one you expect. Or a call sent a request that differs from the recorded one, and the message names the first difference. The replay model throws that mismatch inside the run, and `assertComplete()` throws the first one again, so a test fails even when the run ended in an `error` result.

**Fix.** Record again with the current SDK, or change the code under test back to the request it recorded. Call `assertComplete()` in teardown.

Next, see [the changelog](https://docs.buildanagent.fyi/reference/changelog.md).
