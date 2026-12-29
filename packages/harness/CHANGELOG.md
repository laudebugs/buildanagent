# @buildanagent/harness

## 0.1.0-alpha.74

### Patch Changes

- 6c544b2: No tool runs any more when the log can't save its call, for example because the disk is full.
  
  A harness without a permission pipeline used to start the tool while the log was still being written. If that write failed, the turn ended with the store's error, but the tool had already run and the log didn't show it. The turn now waits for the log before each tool runs, as it already did with a pipeline. That includes an input that a hook changed, which a harness with receipts saves. If the write fails, the tool doesn't run and `runTurn()` throws the same error as before.
  
  With a slow store, a tool now starts only once the store has saved the model's message.
  
  If the app stops a turn during that wait, the tool doesn't run either, and its result in the log says so. A gate's `confirm` runs after the wait, so it isn't asked about a call that can't be saved. One case stays open: with receipts, an input that your own `wrap` changes is saved inside the call, so stopping the turn at that moment doesn't stop the tool.
  
  The turn now also stops, with that error, when `newId` or another step of writing the log throws while an event is being logged. Before, the turn went on and the log lacked the entry.
  
  A later write is also no longer skipped because it got the id of a call that the log lacked. The notes for `unique_call_ids_v1` named that gap. A write with an unknown outcome still needs a business key.
- @buildanagent/agent-safety@0.1.0-alpha.74
  - @buildanagent/gateway@0.1.0-alpha.74
  - @buildanagent/protocol@0.1.0-alpha.74
  - @buildanagent/sdk@0.1.0-alpha.74

## 0.1.0-alpha.73

### Minor Changes

- 70e2415: **Fixed: a write could be skipped although the agent said it was done.** Some providers and local servers use a tool call's id again, for example because they count from zero in every message. `guardedWrite()` without a business key tells writes apart by that id. So a second message to the same person could be taken for the first one: it was never sent, and the agent read that it had taken effect. A second write with other content was refused with `IDEMPOTENCY_KEY_REUSED`. Now each call gets an id that no earlier call in the log had, so a later write is no longer taken for one of those. **If you can't update yet, set a business key for every tool that sends, pays, submits or deletes**, such as `email:{threadId}:{draftId}`.
  
  **Two cases still need that key after the update:**
  
  - **A write with an unknown outcome.** After a crash, a timeout or another failure after the request was sent, or an abort, the model may ask for the write again, and it can then go out twice. With a provider that uses ids again, the second write was sometimes skipped by chance before. That no longer happens.
  - **A call that the log doesn't hold.** In a harness without permission rules, a tool still runs when the log can't be saved, for example because the disk is full. A later write can then get that call's id and be skipped.
  
  Fixed: when one message gave two calls the same id, a person could not answer the question about one of them, and the session could get stuck. The log could also name the wrong tool for a result. Each of the two calls now has its own id, question and result. No call had run without a yes.
  
  The SDK replaces an id that is empty or already used with nine letters and digits, before any event, hook, tool or log sees the call. A `warning` event with `code: "call_id_changed"` carries the tool, the new `callId`, the model's `givenCallId` and the `reason`. A run warns for each repeat within one message, but only once for ids from earlier messages and once for empty ids. The provider's dashboard still shows the id that the model gave.
  
  `run()` and `continueRun()` have a new option, `usedCallIds`. Pass it the ids of all earlier calls if your app shortens a long conversation or starts a run without its history. The harness does this for you, from the session's log. `CAPABILITIES` lists the new behaviour as `unique_call_ids_v1`. Logs written before this release read as they did.
  
  If you test with `recordPairs()` and `replayPairs()`, record again any run in which the model used an id twice or sent an empty one. Such a recording from before this release no longer matches, because the next request now carries the new id. Other recordings still replay.

### Patch Changes

- Updated dependencies [70e2415]
  - @buildanagent/sdk@0.1.0-alpha.73
  - @buildanagent/protocol@0.1.0-alpha.73
  - @buildanagent/agent-safety@0.1.0-alpha.73
  - @buildanagent/gateway@0.1.0-alpha.73

## 0.1.0-alpha.72

### Patch Changes

- efd7093: A client that opens a very long session with an early `fromSeq` now gets the old entries sooner. Opening a session of 50,000 entries this way now takes the server less than half the processor time, so its other clients wait less too.
- @buildanagent/agent-safety@0.1.0-alpha.72
  - @buildanagent/gateway@0.1.0-alpha.72
  - @buildanagent/protocol@0.1.0-alpha.72
  - @buildanagent/sdk@0.1.0-alpha.72

## 0.1.0-alpha.71

### Minor Changes

- a1979cb: Breaking Changes: the E2B sandbox backend now needs `e2b` 2.68.0, and a custom `sdk` object needs `Secret.getInfo()`.
  
  - **If you use `e2bSandbox()`**, install `e2b` 2.68.0 exactly, in the same step as the harness. With any other version, npm stops with a peer conflict and pnpm warns. The earlier peer, `e2b` 2.63.0, brings tar 7, which has known security problems in how it unpacks archives.
  - **If you pass your own `sdk`**, add `Secret.getInfo(name, options)`. It resolves with `{ randomizedPlaceholder: false }` for a secret whose name resolves to it, and rejects with an error named `SecretNotFoundError` for a missing one. The backend no longer calls `Secret.exists()`, so `E2BSecretApi` no longer has it. Without `getInfo()`, `provision()` and `resume()` throw a `SandboxUnavailableError`.
  - **If a secret was created with `randomizedPlaceholder: true`**, an option new in this `e2b`, destroy it and create it again without the option. Such a secret can't be reached by its name, so requests would have gone out without the credential. `provision()` and `resume()` now refuse it with a `SandboxSecretUnresolvedError`.
  
  When E2B doesn't say which kind a secret is, the sandbox starts and the backend warns, because requests could go out without the credential. The warning goes to `console.warn`, or to the new `warn` option of `e2bSandbox()`.
  
  An existing lockfile can also still hold the older cross-spawn and node-forge that the harness reaches through its dependencies. The version ranges that ask for them already allow the fixed releases, so update to cross-spawn 7.1.1 or later (on 7.x) and node-forge 1.5.0 or later.

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.71
  - @buildanagent/gateway@0.1.0-alpha.71
  - @buildanagent/protocol@0.1.0-alpha.71
  - @buildanagent/sdk@0.1.0-alpha.71

## 0.1.0-alpha.70

### Minor Changes

- ed0caac: An app can now hear how each handoff ended, for example to let the agent use a page again that a person had taken over. Pass `onHandoffEnd` to `run()`, `continueRun()`, `createHarness()` or `runCli()`. It gets the handoff's id, the call, the tool, what the tool handed over, and the ending: `confirmed`, `not_done`, `unknown`, `cancelled`, or `not_asked` when no person ever heard of the handoff.
  
  Each handoff has an id of its own, in every run and session, unless your own id generator (`idGenerator`, or `newId` in the harness) repeats one. A tool reads it from the new `ctx.handoffId()`, the signed request has it as its `id`, and `onHandoffEnd` gets it as `handoffId`. Code that builds a `ToolContext` itself, such as a test, must add the function.
  
  A run reports each handoff once, also when you stop it or when another call fails. After a crash the function can hear of one handoff twice, so write it so that a second call does no harm. A function that throws changes nothing that the model reads. A run emits `hook_error`. A code call, or a turn that died, puts the message in the logged result's `details.error`.

### Patch Changes

- Updated dependencies [ed0caac]
  - @buildanagent/sdk@0.1.0-alpha.70
  - @buildanagent/protocol@0.1.0-alpha.70
  - @buildanagent/agent-safety@0.1.0-alpha.70
  - @buildanagent/gateway@0.1.0-alpha.70

## 0.1.0-alpha.69

### Minor Changes

- e6a38eb: With `blockingApprovals()`, a session's log now holds each answer too, and not only the question. This holds for every session, also one without receipts. The answer is an `approval_resolved` entry, the one that `resolve()` writes, and it is written before the call can run. A receipt then shows who allowed or refused the call. If the log can't take the answer, the call doesn't run.
  
  **What changes after a crash.** A call that was allowed before the crash no longer waits, because it may have run. If the tool may change something, the next turn reads that the outcome is unknown. If another call of the step still waits, the resume that answers that one reads it. Before, the request waited again, and a second yes could have run the call twice.
  
  **What the denial lockout counts.** Refusals given to `blockingApprovals()` now count towards it. Only a person's answers count: one whose `by` starts with `classifier:` no longer adds a denial or starts the count over, wherever it was given.
  
  **Don't sign an answer with `policy`.** That name stands for the harness's own rules, so an answer with `by: "policy"` is now refused, as `resolve()` does. The log doesn't get the answer, the call doesn't run, and a `hook_error` event says why. If your app uses this name with `blockingApprovals()` today, pick another one.
- e6a38eb: Add signed receipts to the harness. With `createHarness({ receipts: { signer, store, secrets, onError } })`, each turn that may have changed something outside or had a call refused gets a signed record in a store of your own. So does each such call of your own code, and each command that a person was asked to let run again outside the sandbox. After a crash, the session's next turn writes the missing receipt.
  
  When `store` refuses a receipt, the session's later turns pass the same one to it again. The harness waits up to `receipts.timeoutMs` for each answer of `store`, `secrets` and the signer, 5 seconds by default. If you purge a call while the store has yet to take its receipt, that receipt is deleted too, and `onError` gets the code `receipt_purged`. In a session with receipts, `purgeSession()` notes in the log which calls it purged, so that no later receipt shows what was deleted.
  
  **Update every process that opens a session before you turn receipts on.** The log gains four entry types, `receipts_switched`, `receipt_written`, `receipt_data` and `call_purged`, and older versions refuse a log that holds them with `session_corrupt`. Without the setting, the harness writes none of them.
  
  **Update every program that checks receipts before the one that signs them.** `signReceipt()` now writes version 2, which can mark a text or picture of the goal with `writtenBy: "app"`, for a text that your app wrote and not a person. `verifyReceipt()` checks versions 1 and 2, and one from before this release answers `unsupported_version` for version 2.
  
  `run.steer()` and `run.followUp()` take `{ inputOrigin: "operator" }`, which marks the text as your app's in the session log and in the receipt. Without it, the text counts as the user's.
  
  `session_header` of a helper's session names the parent by its id in `parent.sessionId`.

### Patch Changes

- e6a38eb: Fixed: some providers number the calls of each step from zero, so a later step's call can have the id of an earlier one. A call like that is now handled like any other:
  
  - While it waits for a person, `pending()` lists it. Before, it was left out, so nobody could answer it.
  - After a crash cut it off, the next turn gives it a result. If the call may have changed something, that result says that the outcome is unknown. Before, the call got no result at all.
  - An answer for the whole session or run covers later calls only once its own call has run. A later call with the same id no longer counts as that call.
  - When a run fails before the call starts, its result says that it never ran. Before, a question that an earlier call with the same id had left open could make it read as unknown.
- Updated dependencies [e6a38eb]
- Updated dependencies [e6a38eb]
  - @buildanagent/protocol@0.1.0-alpha.69
  - @buildanagent/sdk@0.1.0-alpha.69
  - @buildanagent/agent-safety@0.1.0-alpha.69
  - @buildanagent/gateway@0.1.0-alpha.69

## 0.1.0-alpha.68

### Minor Changes

- 7b9f698: `compareClaims()` compares what an agent says it did with the session log, with plain code and no model. The app supplies the claims and a table that says which tool proves an action and where its target and amount are. The result holds the claims that match, the mismatches with their codes, the claims the log can't settle, and a list of every call with what became of it.
  
  A claim is a mismatch when the log shows no call for it (`D1`), a call that was not done or whose outcome is unknown (`D2`), another amount (`D3`), an action the reply denies (`D4`), or a block by a rule, a check or a hook (`P1`). A claim such as `{ vague: "All done" }` names no action. It is reported as `D12` and is no mismatch. A claim that may be about another call goes to `unsettled`, and so does one whose tool reports no outcome, or whose target the log names in other words. An app that can compare such targets gives a `sameTarget` function. Two currencies differ only when both are ISO codes, so "$" against `USD` settles nothing. A field of a claim that is `null` or blank counts as not given.
  
  `readSessionLogs()` reads the session's log and the logs of its helpers, however deep. When a helper's log can't be read, a claim that nothing else proves stays unsettled.

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.68
  - @buildanagent/gateway@0.1.0-alpha.68
  - @buildanagent/protocol@0.1.0-alpha.68
  - @buildanagent/sdk@0.1.0-alpha.68

## 0.1.0-alpha.67

### Minor Changes

- 8a938a6: New: `createHarness({ recheck })` takes your app's own second look at a call that a person allowed. It works for a turn that ends to wait for the answer and continues later, also after a restart, when the `recheck` that your gate returned is gone. The harness asks it after the pipeline, and `{ deny: reason }` stops the call.
  
  If a gate in `interceptors` gives a `recheck` and this function isn't set, a turn that would end to ask a person about that call now rejects with an `SdkError`, code `invalid_hook_result`. Nobody is asked, and the call doesn't run. With `blockingApprovals()`, the gate's own `recheck` keeps working, and when both exist, either can stop the call.
- 8a938a6: Decide a call again after a person allowed it under the SDK's `blockingApprovals()`, as a resumed turn already does. Right before the call runs, the whole pipeline looks at it once more, checks and leases included. A deny stops the call, and a question is covered by the person's answer. A step with such a call runs its calls one at a time.
  
  Each `ask` and `allow` of `pipeline.gate()` carries this as `recheck`. So the pipeline also looks again when an allow rule, the mode, the host callback, a lease or an earlier answer for the session allowed the call, and a gate of your own then asked. It judges the input that the person approved. If your own gate wraps this one, return its whole answer, for example with a spread.

### Patch Changes

- 8a938a6: Let a person's yes count under `interactive: false`. When a hook asked about a call but no longer asked when the approved call was decided again, a resumed turn or call of your own code was refused with "nobody can be asked". The approved call now runs, unless a rule, a hook, a lease or the host callback forbids it. An answer whose `by` starts with `classifier:` isn't a person's, so it doesn't change the refusal.
- 8a938a6: Changed: a call that a person was asked about no longer uses up a lease's `maxDailyOps`. The limit is for calls that a lease approves without a person. When a lease had counted a call and a gate of your own then asked about it, the lease now gets its count back at once, whether the person says yes or no. A call that a person approved takes no count when a resumed turn, or a resumed call of your own code, decides it again. If your answer's `by` starts with `classifier:`, no person approved the call, so the lease counts it.
- 8a938a6: Fixed: a sandbox rerun that a person approved took a count from the lease that covers the call. With `interactive: false`, the rerun was refused when no rule covered it. The person's yes now counts for both, as it does for other calls. A deny rule still stops the rerun.
- Updated dependencies [8a938a6]
- Updated dependencies [8a938a6]
- Updated dependencies [8a938a6]
- Updated dependencies [8a938a6]
  - @buildanagent/sdk@0.1.0-alpha.67
  - @buildanagent/protocol@0.1.0-alpha.67
  - @buildanagent/agent-safety@0.1.0-alpha.67
  - @buildanagent/gateway@0.1.0-alpha.67

## 0.1.0-alpha.66

### Minor Changes

- d16b687: Fix: known secrets are now removed from addresses in more spellings. The new ones are `+` for a space, escapes in lower case such as `%2f`, and what `encodeURI()`, `URLSearchParams` and `URL` write in a path, a query, a fragment, a user name and a password. So the password in `postgres://app:p%40ss&word%3D1@db.example` is found too. Until now, only what `encodeURIComponent()` writes was found. This changes what `scrubSecrets()` in the harness and `scrubString()` in `@buildanagent/agent-safety/secrets` replace, so your session log can hold `[REDACTED]` where it held a secret before. The harness's `fetch` tool and its Cloudflare and Vercel sandboxes look for these spellings too.
  
  Fix: the same functions now find a secret in lower case in the host of an address, because a URL writes its host so. The secret `SeCrEt123` is found in `https://secret123.shop.example`, and also when that address stands inside the query of another one. Everywhere else, a text in lower case stays, because it can be an ordinary word. The checks that use `secretForms()` don't find this form: the body of an answer that the harness passes into a Cloudflare sandbox and, for a Vercel sandbox, the paths and commands sent into it and the files written to or read from it.
  
  Fix: `scrubString()`, `scrubCutString()`, `scrubValue()` and the harness's `scrubSecrets()` now remove two secrets that overlap in a text together. Before, the end of the second one stayed. Two places still leave it: the body of an answer that the harness passes into a Cloudflare sandbox, and a file that `readFile()` reads from a Vercel sandbox.

### Patch Changes

- Updated dependencies [d16b687]
- Updated dependencies [d16b687]
- Updated dependencies [d16b687]
  - @buildanagent/agent-safety@0.1.0-alpha.66
  - @buildanagent/sdk@0.1.0-alpha.66
  - @buildanagent/gateway@0.1.0-alpha.66
  - @buildanagent/protocol@0.1.0-alpha.66

## 0.1.0-alpha.65

### Minor Changes

- 0d6cc48: Breaking Changes: the server's requests have a fourth method, `handoff/request`. A client that switches over every method needs a new case. A client that answers it with an error leaves the handoff waiting in the log.
  
  A session can now wait for a handoff, a step that only a person can do, such as signing in at a bank. The turn ends `awaiting_handoff`, and any process answers the request through `Approvals.resolve()` with `{ requestId, report }`, where the report is `finished` or `cancelled`. One report is enough, whatever the quorum policy says, and the person who asked the agent may give it. An answer that doesn't fit throws `approval_refused` before the log holds it.
  
  The new `checkHandoff` option of `createHarness()` and `runCli()` finds out what really happened. Without it, the agent reads that nobody confirmed the step.
  
  The server sends `handoff/request` with the session and the signed request. The answer holds exactly one resolution, and `$/cancelRequest` withdraws the request. `initialize` and the session header list `interactive_handoff_v1`.
  
  `buildanagent chat` and `resume` show the site, what is in the way and the address to open, and take `finished`, `cancelled`, `f` or `c`. Without `--json`, they and `run` print which site waits when nobody answers. When input ends, `chat` and `resume` name every step that still waits, approvals and questions included. They also say when an answer given just before was not used, because its step waits again or its call was cancelled before it ran.
  
  A handoff from `invokeTool()` still gives an error result, because a code call has no turn that could wait. The `approval_wait` span says `finished` or `cancelled`.

### Patch Changes

- 0d6cc48: A grouped `allow` no longer reaches a question. When one of two identical calls had already run and asked the person something, `resolve()` with `group: true` wrote the other call's `allow` as the answer to that question. An approval and a question are now never one group, and one text still answers identical questions. Questions worded differently no longer share an answer: `group: true` leaves the other one waiting, and `group: "named"` now refuses two questions worded differently.
- 0d6cc48: `Approvals.resolve()` is stricter: it throws `approval_refused` for an answer of the wrong kind, before it writes anything. An approval takes only a `decision`, a question only an `answer` and a handoff only a `report`. An answer that gives two of them is refused too, for code calls and sandbox escalations as well. A host that sent a text to an approval, or a decision to a question, now gets this error.
  
  This fixes a quorum that could be met too early. With `quorumOf(2)`, a text answer to an approval counted as one of the two approvers, so one `allow` was enough to run the call. An answer of the wrong kind that an earlier release left in the log is ignored. A server's clients were never exposed, because the server checks their answers first.
- Updated dependencies [0d6cc48]
  - @buildanagent/protocol@0.1.0-alpha.65
  - @buildanagent/agent-safety@0.1.0-alpha.65
  - @buildanagent/sdk@0.1.0-alpha.65
  - @buildanagent/gateway@0.1.0-alpha.65

## 0.1.0-alpha.64

### Minor Changes

- 23d171d: Add `createChecks()` to `@buildanagent/harness/permissions`. It lets your check programs judge a tool call before it runs: a `NO` refuses the call, and a check that can't decide asks a person, even when a lease covers the call. The question shows the text a check quotes, labelled as text from the page. The same list of checks answers a lease's `requireCheckPass`.

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.64
  - @buildanagent/gateway@0.1.0-alpha.64
  - @buildanagent/protocol@0.1.0-alpha.64
  - @buildanagent/sdk@0.1.0-alpha.64

## 0.1.0-alpha.63

### Patch Changes

- Updated dependencies [9468ea2]
- Updated dependencies [9468ea2]
  - @buildanagent/agent-safety@0.1.0-alpha.63
  - @buildanagent/sdk@0.1.0-alpha.63
  - @buildanagent/protocol@0.1.0-alpha.63
  - @buildanagent/gateway@0.1.0-alpha.63

## 0.1.0-alpha.62

### Minor Changes

- 6a46cce: Breaking Changes: `RunResult` has a tenth stop reason, `awaiting_handoff`, and a tool result's `pause` a second kind, `handoff`. Code that switches over every stop reason, or reads `pause.question` without checking `pause.kind`, needs a new case. `DEFAULTS_HASH` changes, because the texts for a handoff are new.
  
  A tool can now stop a run so that a person takes over the browser, for example to sign in. It returns `pause: { kind: "handoff", handoff: { site, obstacle, partition } }`, and the run ends `awaiting_handoff` with a signed request. The person reports `finished` or `cancelled`.
  
  A person's word alone never counts as proof. Pass the new `checkHandoff` option to `continueRun()`: it gets the request and the call's input, and answers `"confirmed"`, `"not_done"` or `"unknown"`. Without it the model reads that the result is unknown. The tool never runs again to find out.
  
  A handoff reaches the person whatever the tool reported with it. If the tool reported a write outcome first, such as a placed order, the request signs its kind in the new `outcome` field, and the model reads that before anything else. In agent-safety, `signPending()` takes `outcome` for a handoff. A handoff signed by an earlier alpha no longer verifies.
  
  An answer that doesn't fit leaves the handoff waiting, and a request that changed ends the run with `request_unverified`. A harness session can't wait for a handoff yet, so its tool gets an error result. The SDK's new capability is `interactive_handoff_v1`. A harness server and a session header leave it out until a session can wait for a handoff.
  
  A question or a handoff that can't be signed now keeps the outcome that its tool reported. For such a question the model no longer reads that the call was not run, because the tool did run. A `pause` of an unknown kind throws `invalid_tool_result`, or `invalid_hook_result` when a hook returned it.

### Patch Changes

- Updated dependencies [6a46cce]
- Updated dependencies [6a46cce]
  - @buildanagent/sdk@0.1.0-alpha.62
  - @buildanagent/agent-safety@0.1.0-alpha.62
  - @buildanagent/protocol@0.1.0-alpha.62
  - @buildanagent/gateway@0.1.0-alpha.62

## 0.1.0-alpha.61

### Minor Changes

- ec26ce6: New: a `tool_result` entry in the session log has an optional `outcome`, so a program can read what a call did without parsing text. It holds the kind of the write outcome the tool returned: `applied`, `not_applied`, `compensated`, `partial` or `unknown`. A write gets `unknown` when it threw, when a crash cut it off, or when the client that runs the tool closed, answered with an error, or sent something that is not a tool result. The rerun of a sandbox escalation follows the same rule. The harness fills the field in and never reads it from text. A client that runs a tool can't report an outcome yet.
  
  When a tool returns an outcome and also asks the person a question, the question's `approval_requested` entry has the same optional `outcome`. The call's `tool_result` gets it once the question is answered, unless the call has to run again. Then the last run's outcome counts, with one exception: `not_applied` or `compensated` after an earlier `applied` gives `unknown`.
  
  Read `applied` as done, `not_applied` and `compensated` as not done, and `partial` and `unknown` as unknown. An entry without the field can't tell you: its tool returned no outcome, its call never ran, a read-only call failed, or an older version wrote it.
  
  The session log keeps `formatVersion` 1. Older versions of the packages load such a log and ignore the field. The JSON Schemas refuse fields they don't list, so validate a new log, or an `entry_appended` message, with the schema of this release.

### Patch Changes

- ec26ce6: Fixed: a client's answer to `tool/call` whose content holds something other than text and images ended the turn with an error. The model now gets an error result and the turn goes on, as for any other answer that is not a tool result.
- Updated dependencies [ec26ce6]
  - @buildanagent/protocol@0.1.0-alpha.61
  - @buildanagent/agent-safety@0.1.0-alpha.61
  - @buildanagent/gateway@0.1.0-alpha.61
  - @buildanagent/sdk@0.1.0-alpha.61

## 0.1.0-alpha.60

### Minor Changes

- dea9bce: New: `createCheckRunner()` in `@buildanagent/harness/permissions/node` runs a check, a small program of yours that judges one call, in a Node process of its own. The check has no network, no database modules, no other programs and no files outside its folder. It answers `YES`, `NO` or `CANNOT_ASSESS` with a reason, and the runner says when the check is broken or its folder has changed.
  
  The wall stops accidents and not hostile code, so run only checks you trust. It needs Node 22.19 or later, and `createCheckRunner()` throws where the wall doesn't hold. An answer counts only when nothing in the check is still running. A check that never ends is stopped at its time limit, or soon after your app ends. It also works in the main process of an Electron app that keeps the `RunAsNode` fuse on. The pipeline doesn't use checks yet.

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.60
  - @buildanagent/gateway@0.1.0-alpha.60
  - @buildanagent/protocol@0.1.0-alpha.60
  - @buildanagent/sdk@0.1.0-alpha.60

## 0.1.0-alpha.59

### Minor Changes

- 72bb4ec: Breaking Changes: `SignedPendingRequest.kind` gains `"handoff"`, and `Resolution` gains `{ requestId, report, by? }` with `report` either `"finished"` or `"cancelled"`. Code that switches over either type needs a new case.
  
  New: `signPending()` signs a third kind of request, the handoff, for a step in the browser that only a person can do, such as a login at a bank. Its `handoff` field, of type `HandoffDetails`, holds the `https` site, a short name for what is in the way, the browser profile and an optional `https` address to open in the person's own browser. The signature covers all four. `signPending()` stores both addresses in their coded form, so a lookalike host name shows. It refuses a `question`, a `reason` or a `card` on a handoff.
  
  `verifyResolution()` accepts only `finished` or `cancelled` for a handoff. Requests signed before still verify.
  
  Nothing pauses with a handoff yet. Until the SDK can resume one, `continueRun()` throws `invalid_run_options` for a context that holds one, and `signedToolApproval()` denies the call.
  
  Update all your buildanagent packages together. An older version opens a session with a handoff, shows an ordinary approval in its place, and allowing it could start the call again. The session log keeps `formatVersion` 1.

### Patch Changes

- Updated dependencies [72bb4ec]
  - @buildanagent/agent-safety@0.1.0-alpha.59
  - @buildanagent/sdk@0.1.0-alpha.59
  - @buildanagent/protocol@0.1.0-alpha.59
  - @buildanagent/gateway@0.1.0-alpha.59

## 0.1.0-alpha.58

### Minor Changes

- f832767: Breaking Changes: `SafetyErrorCode` gains `card_source_mismatch`, so an exhaustive `switch` needs a new case.
  
  New: an approval card can hold `warnings`, a list of up to 10 warnings from the seller, such as "Final Sale", of 200 characters each. The card's hash covers them, so an approval no longer fits once a warning was added, dropped, reworded or moved. A card without warnings keeps its hash, so stored requests still verify.
  
  New: `assertCardMatchesSource(card, { amount, currency, warnings })` in `@buildanagent/agent-safety` throws `card_source_mismatch` when the card lacks a warning of its source or shows another price. Call it in your `approvalCard` function, where an error denies the call and nobody is asked. All three values are required, so it can't check a call without a price.
  
  New: the CLI prints each warning directly above "Allow?".
  
  Update all your buildanagent packages together. An older client asks for the approval without showing the warnings, and the person can still approve. An older harness or SDK runs nothing when you approve a request whose card has warnings, because it knows only its own list of fields. The session log keeps `formatVersion` 1.
  
  The words and punctuation of a warning must match. Capitals, extra spaces and how an accented letter is stored make no difference. Capitals follow no language's own rules, so the Turkish `ı` counts as `i`, and `İ` does not.
  
  Changed: the CLI also prints blank characters such as U+2800 and U+3164, and the rest of the invisible characters that an approval card refuses, as escapes.

### Patch Changes

- Updated dependencies [f832767]
  - @buildanagent/agent-safety@0.1.0-alpha.58
  - @buildanagent/sdk@0.1.0-alpha.58
  - @buildanagent/protocol@0.1.0-alpha.58
  - @buildanagent/gateway@0.1.0-alpha.58

## 0.1.0-alpha.57

### Minor Changes

- 750295e: Add Ed25519 keys for signed leases, so a program can check a lease without being able to sign one.
  
  `ed25519Signer()` signs with one private key and checks with several public ones. `ed25519Verifier()` holds public keys alone and has no `sign()`. Pass either as the `signer` of `verifyLease()` or of the harness's `leases` setting, whose type is now the new `SignatureVerifier`. The SDK exports that type too. Private keys are in PKCS#8 form and public keys are 32 raw bytes. Both functions read every key at once and reject with `invalid_key_ring` for a weak key or for a public key that is not a point on the curve. `ed25519Signer()` also rejects a private key that belongs to another public key.
  
  Approvals keep their secret keys. `ApprovalSigner` gains an optional `algorithm`, and approvals refuse a signer marked `"Ed25519"`:
  
  - `run()` and `continueRun()` throw `invalid_run_options`, and `createHarness()` throws `invalid_permission_config`. A turn or an approval on a copied harness throws it too.
  - `signedToolApproval()` and `signPending()` throw `invalid_pending`, and `runPlan()` and `signPlan()` throw `invalid_plan`.
  - `verifyResolution()` returns `signature_invalid`, and `verifyPlanBeforeStep()` returns `tampered`.
  
  A signer without an `algorithm` works as before. If you move leases to Ed25519 keys, sign the older ones again: the pipeline ignores a lease that names a key id it doesn't hold. Give the Ed25519 key an id that your old keys never used. Under a reused id, an old lease reads as a changed one, and the pipeline refuses the tools it names, on the hosts it names.

### Patch Changes

- Updated dependencies [750295e]
  - @buildanagent/agent-safety@0.1.0-alpha.57
  - @buildanagent/sdk@0.1.0-alpha.57
  - @buildanagent/protocol@0.1.0-alpha.57
  - @buildanagent/gateway@0.1.0-alpha.57

## 0.1.0-alpha.56

### Minor Changes

- 9405def: Breaking Changes: the `confirm` of a gate's `allow` returns the new type `ConfirmDecision`, which is a `ConfirmAsk` or `{ decision: "deny", reason }`. Code that reads `policyVersion` from what a `confirm` returned, or types that value as `ConfirmAsk`, stops compiling. To migrate, check `decision` before you read `policyVersion`, and pass a deny on as you got it. A `confirm` that returns only asks needs no change.
  
  Fixed: a signed lease is now checked again right before each call it covers. The harness decides every call of a step before the first one runs, so an earlier call could raise a price past a lease's cap and the covered call still ran. A lease that expired or was revoked in the meantime let the call run too.
  
  The gate of `createPermissionPipeline()` decides the call a second time with the whole pipeline. If the lease no longer covers the call, the remaining rules and the mode decide. The lease then gets its count back, and a call never takes a second count. The log holds a `permission_decision` entry for each decision.
  
  Changed, where leases are on: a step with a call that a lease covers runs its calls one at a time. `unitPrice` and `checkVerdicts` run twice for such a call, and so do your permission hooks and `webAccess` functions. Your `hostCallback` is called when nothing else settles the second decision, even though the lease settled the first.
  
  New: a deny from `confirm` blocks the call. The model reads the reason, and no `hook_error` is sent.
  
  If your own gate wraps the pipeline's gate, return its `confirm` with the allow. Without it, the call isn't checked again.
  
  Fixed: a decision that can't be written to the session's log gives back what a lease counted for it, because the call doesn't run.
  
  Changed: in a gate that `composeInterceptors()` joined, every `confirm` runs even when an earlier one has asked, and a refusal beats an ask. Until now, the first ask ended the check, so a later `confirm` was never called. A `confirm` that throws after an earlier ask denies the call.

### Patch Changes

- Updated dependencies [9405def]
  - @buildanagent/sdk@0.1.0-alpha.56
  - @buildanagent/protocol@0.1.0-alpha.56
  - @buildanagent/agent-safety@0.1.0-alpha.56
  - @buildanagent/gateway@0.1.0-alpha.56

## 0.1.0-alpha.55

### Minor Changes

- a8ebfe8: New: an opt-in denial lockout. An app that names its owners in `createApprovals(harness, { lockoutOwners })` locks a tool after three denials in a row by a person. An app without the list, or with an empty one, has no lockout: nothing ever locks and `resolve()` applies every answer. The CLI names you as the owner, so `chat`, `resume` and `rpc` have the lockout on.
  
  While a tool is locked, `Approvals.resolve()` applies no answer to its requests, a denial included. It never throws for a lock: its result's new `locked` list holds the request, the case and the code `APPROVAL_DENIAL_FLOOD` for each answer left out. The other answers are applied.
  
  A session whose turn waits on a locked tool takes no new turn. It is freed when an owner unlocks the tool with the new `Approvals.unlockDenialLockout()`, when you raise `maxConsecutiveDenials`, or when you turn the lockout off. To turn it off, remove `lockoutOwners`, and `maxConsecutiveDenials` if you set it.
  
  `createApprovals()` throws `invalid_permission_config` for a `lockoutOwners` that isn't an array, for an empty id in it, or for a limit set without owners. `denialCaseId` narrows what is counted. The count comes from the session log, so it holds after a restart, and an app that sets the list later starts with the denials already there.
  
  Breaking Changes: several public types grew, so an exhaustive `switch` needs a new case and a hand-written `Approvals` needs a new method and a `locked` list:
  
  - `SessionEntry` and `SESSION_ENTRY_TYPES` gain `denial_lockout_unlocked`, `{ caseId, by }`, and `approval_requested` gains an optional `card`. `formatVersion` stays 1, and an earlier `parseEntry()` refuses a log that holds the new entry.
  - `RejectionCause` gains `card_mismatch`, so the SDK's `ResolutionRejectionCause` and the `ai` adapter's `ApprovalRejectionCause` do too.
  - `SafetyErrorCode` gains `invalid_card`, `unsafe_card_text` and `unsafe_card_padding`, and `HarnessErrorCode` gains `unlock_refused` and `approver_name_reserved`.
  - `ClientCommand`, `CLIENT_METHODS` and `ClientResultMap` gain `approval/unlock`, `HarnessEvent` gains `denial_lockout`, and `ErrorCodes` gains `UnlockRefused` (-32005).
  - `Approvals` gains `unlockDenialLockout()`, and `resolve()` returns the new `ResolveResult`.
  
  Changed: an answer signed `by: "policy"`, the harness's own name, is now refused.
  
  New: `buildCanonicalApprovalCard()` builds an approval card from a closed set of checked fields, with no place for text the model wrote. Each card needs `action` and `merchantOrTarget`, and `amount` and `currency` come together. `assertSafeCardText()` refuses bidi controls, control characters, invisible characters and extra spaces, and accepts every emoji on Unicode 17's lists. Pass the card to `signPending()` and `verifyResolution()` as `card`. A card that changed since the approval is refused with `card_mismatch`, and so is a card for a request signed without one. The amounts 49.9 and 49.90 give the same card hash. A field takes at most 200 characters, and an address 2,048.
  
  New: `approvalCard` on `run()`, `continueRun()` and `createHarness()` builds a card for each call that needs approval. The request signs the card's hash, and the card is built and compared again right before the approved call runs, one approved call at a time.
  
  In the harness, a sticky allowance covers a later call only while its card is the same, checked again right before the call runs.
  
  If the `approvalCard` function throws or returns a bad card, the call is denied and nobody is asked. It may return `undefined` for a call that needs no card, so return a card for every tool that spends or sends. Without `approvalCard`, a request signs the same bytes as before, so stored pauses still verify. A validator built from the earlier JSON Schemas refuses `cardHash` and `card`, so rebuild it from the published schemas.
  
  Changed: a sticky allowance, with or without a card, now covers a later call only once the log shows that its own call ran.
  
  New: an `allow` from `beforeToolCall` may carry `confirm`, a function the run calls right before that one call. It returns nothing to let the call run, or a `ConfirmAsk` to ask a person instead, and no gate is asked again. A `confirm` that throws denies the call. A step with a `confirm` runs its calls one at a time.
  
  Changed defaults: when `blockingApprovals()` blocks a call because its card changed, the model reads that it can call again to ask for a new approval. A call whose card can't be built has its own text too. `DEFAULTS_HASH` changes with them.
  
  New: over the protocol, where the app names owners, a `denial_lockout` event tells every watching client that an answer was not applied because its tool is locked, and `approval/unlock` unlocks it. The owner is the user the host bound the connection to, never a value the client sends. `approval/request` and `initialize` carry each request's card as an optional `card`, and `approval/list` as `pendingCards`.
  
  New: `buildanagent rpc --allow-unlock` accepts `approval/unlock`, and the log records the unlock under `local`. Any program that holds the streams can then unlock a tool in the sessions it created or opened. The flag is off by default and grants nothing else. What the client sends behind an unlock is handled after it, and the limit of 128 unanswered commands covers the commands that wait.
  
  New: one answer to an `approval/request` may cover several waiting requests for the same tool, input and card, and counts as one. `ResolveOptions.group` takes `"named"` for the same purpose.
  
  New: when you answer about a tool you have denied three times in a row, `buildanagent chat` and `resume` offer to unlock it. One answer to several identical calls now counts once, and a tool whose `approvalReuse` forbids grouping is asked about call by call.

### Patch Changes

- Updated dependencies [a8ebfe8]
  - @buildanagent/agent-safety@0.1.0-alpha.55
  - @buildanagent/sdk@0.1.0-alpha.55
  - @buildanagent/protocol@0.1.0-alpha.55
  - @buildanagent/gateway@0.1.0-alpha.55

## 0.1.0-alpha.54

### Minor Changes

- a532a54: Add web rules and signed capability leases. Leases are off by default, so a pipeline you already have decides as before.
  
  In `@buildanagent/harness/permissions`, a `Rule` can now match `hosts`, `urlPatterns`, `methods` and a browser `partition`.
  
  - The pipeline reads them only from the new `webAccess` functions, one for each tool. When the function doesn't give a value that a rule names, an allow rule never matches, and a deny or ask rule counts that condition as met.
  - A deny or ask pattern covers `http` and `https` alike, and odd spellings of an address don't escape it: it ignores letter case, a slash at the end, and a `;x`, dots, spaces or control characters after a segment name. When it has a query, it applies when the address has every part it names, in any order. `name` and `name=` are the same part, and a `;` may stand for `&`.
  - With nothing after the host, a deny or ask pattern covers the whole site, and an allow pattern only the home page. An allow pattern never covers a path that servers read in different ways.
  - When the addresses of one call hold more than 65,536 characters together, or take too much work to compare, every deny and ask rule for any of their hosts applies. No lease and no allow rule with a web condition then approves the call.
  - An empty list of hosts, patterns or methods throws `PermissionConfigError`.
  
  `signLease()` and `verifyLease()` in `@buildanagent/agent-safety` sign and check a lease: an owner's permission for an agent to make some calls without asking, on named hosts, within limits and until a set time.
  
  - Each limit must be set or be `"unlimited"`, and a host or method that no call can have is refused. The price cap is for one unit and the daily limit counts calls, so a lease caps neither quantity nor total spend.
  - The pipeline uses the leases in its new `leases` setting only when `leasesEnabled` is `true`. A lease allows a covered call before ask rules, the mode, allow rules and `hostCallback` are looked at. Hooks, deny rules and `read_only` mode still win.
  - When several active leases cover a call, all of them must approve it, and each counts the call once.
  - A lease that can't be used, such as an expired one or one whose store fails, approves nothing, so the remaining rules and the mode decide.
  - The optional `onError` in `leases` hears when the lease store, `unitPrice` or `checkVerdicts` fails, once for each decision.
  - A lease changed after it was signed, even by taking out a limit or the signature, refuses every tool it names on the hosts it names. The signer's `hasKey()` must confirm the key, and at least one tool and one host must still be readable.
  
  `fileLeaseStore()` in the new `@buildanagent/harness/permissions/node` keeps daily counts and revocations in a folder that several processes can share, and deletes a lease's counts once it has expired. A `PolicyInput` can now carry a `sessionScope`, which the harness's own turns set, so a lease recognises a call it has counted. `memoryLeaseStore()` is for tests, and `runLeaseStoreConformance()` in `@buildanagent/harness/testing` checks a store of your own.
  
  `@buildanagent/agent-safety` also exports `parseHostPattern()`, `canonicalHost()` and `parseHttpMethod()`, which read the hosts and methods in rules and leases. `ApprovalSigner`, which the SDK also exports, gains an optional `hasKey()`, and `SafetyErrorCode` gains `invalid_lease`.

### Patch Changes

- Updated dependencies [a532a54]
  - @buildanagent/agent-safety@0.1.0-alpha.54
  - @buildanagent/sdk@0.1.0-alpha.54
  - @buildanagent/protocol@0.1.0-alpha.54
  - @buildanagent/gateway@0.1.0-alpha.54

## 0.1.0-alpha.53

### Patch Changes

- 7d10331: Ship each package's guides inside the package, so a coding agent can read the docs of the installed version from `node_modules`. Each tarball gains a `docs/` folder: `docs/INDEX.md` names the package and version and lists the guides, `docs/guides/` holds the docs site's pages for the package as Markdown, and `docs/agents-snippet.md` holds a short `AGENTS.md` snippet for your repository. `llms.txt` now links the index, the snippet and the guides. No API changes.
- Updated dependencies [7d10331]
  - @buildanagent/gateway@0.1.0-alpha.53
  - @buildanagent/sdk@0.1.0-alpha.53
  - @buildanagent/agent-safety@0.1.0-alpha.53
  - @buildanagent/protocol@0.1.0-alpha.53

## 0.1.0-alpha.52

### Patch Changes

- Updated dependencies [7d39762]
  - @buildanagent/gateway@0.1.0-alpha.52
  - @buildanagent/agent-safety@0.1.0-alpha.52
  - @buildanagent/protocol@0.1.0-alpha.52
  - @buildanagent/sdk@0.1.0-alpha.52

## 0.1.0-alpha.51

### Patch Changes

- a87a043: The egress proxy now half-closes a refused request's connection after its answer, so a client that is still sending a large body receives the 403 instead of a connection reset. The socket stays open for up to 1 second with no byte cap. That is about 12 times longer than before for a client that ignores the end of stream (measured: destroyed by 1.04 s). Under 200 concurrent flooding clients, memory use on Node briefly rose from 224 MB to between 335 and 442 MB. A client that has not read the 403 within that second can still be reset.
- @buildanagent/agent-safety@0.1.0-alpha.51
  - @buildanagent/gateway@0.1.0-alpha.51
  - @buildanagent/protocol@0.1.0-alpha.51
  - @buildanagent/sdk@0.1.0-alpha.51

## 0.1.0-alpha.50

### Patch Changes

- 6d9d1c2: Update the validator, `@earendil-works/pi-schema`, from 1.5.2 to 1.7.0.
- Updated dependencies [6d9d1c2]
  - @buildanagent/sdk@0.1.0-alpha.50
  - @buildanagent/protocol@0.1.0-alpha.50
  - @buildanagent/agent-safety@0.1.0-alpha.50
  - @buildanagent/gateway@0.1.0-alpha.50

## 0.1.0-alpha.49

### Minor Changes

- 5115c8a: Breaking Changes: `HarnessEvent` gains an `answer_refused` member, `{ type: "answer_refused"; requestId: string; error: RpcError }`. A `switch` over a harness event's `type` that must stay exhaustive needs an `answer_refused` case. A server sends the event only to a connection that a host has bound to a user, so a server that binds no identity never sends it.
  
  A host can now bind a connection to a user, so the dispatcher checks `Resolution.by` instead of passing it on as the client sent it. Pass `identity: { userId }` to `stdioTransport()`, `webSocketTransport()`, `inProcessTransport()` or `Dispatcher.connect()`. The new `ConnectionIdentity` and `InProcessOptions` types describe it. On a bound connection, three rules apply:
  
  - An approval or clarification answer whose `by` names another user writes nothing. The connection gets an `answer_refused` event that carries the new `ErrorCodes.IdentityMismatch` (-32004), and it is asked again.
  - An answer without `by` is written with `by` set to the bound user.
  - A connection bound to a user other than the dispatcher's `userId` gets `IdentityMismatch` for every command, `initialize` included, and changes nothing.
  
  Another user's session id is still answered as a missing session, with `InvalidParams`. An identity whose `userId` is not a non-empty string throws `invalid_transport_options`. A connection with no identity behaves as before. `buildanagent rpc` still binds no identity, and its help text now says how a program gets `by` checked.

### Patch Changes

- Updated dependencies [5115c8a]
  - @buildanagent/protocol@0.1.0-alpha.49
  - @buildanagent/agent-safety@0.1.0-alpha.49
  - @buildanagent/gateway@0.1.0-alpha.49
  - @buildanagent/sdk@0.1.0-alpha.49

## 0.1.0-alpha.48

### Minor Changes

- 297a8a7: Add `@buildanagent/harness/sandbox/cloudflare`, a sandbox backend that runs each sandbox in a Cloudflare Durable Object's container. `cloudflareSandbox()` starts the container with internet off and registers an outbound intercept for exactly the policy's hosts, or `*` targets once they pass 64. Your Worker's egress handler, `cloudflareEgressFetch()`, forwards only when a request's protocol and URL host are allowed, refuses addresses and internal names, and never follows a redirect. A failed CA trust step destroys the container, and every command gets `NODE_EXTRA_CA_CERTS` and `REQUESTS_CA_BUNDLE`. A header route adds its credential from a Worker secret, only as an opt-in, and only to requests under its path: `https://<host>/<route>/<path>` is sent to `https://<host>/<path>`. The backend takes the Durable Object's `storage` and records there which policy's intercepts the container holds, so a container is never given another policy, even after the Durable Object restarts.

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.48
  - @buildanagent/gateway@0.1.0-alpha.48
  - @buildanagent/protocol@0.1.0-alpha.48
  - @buildanagent/sdk@0.1.0-alpha.48

## 0.1.0-alpha.47

### Minor Changes

- 59aae26: Breaking Changes: two type-level changes can stop code from compiling. First, `TurnResult` has a new required field, `answer`, so a `TurnResult` you build by hand, such as one a fake `runTurn()` returns in a test, needs `answer: undefined` or the answer's text added. Second, `ToolRegistry.register()` and `registerAll()` now take `ToolRegistration | ToolDefinition<unknown, unknown, unknown>`, so code that reads `Parameters<ToolRegistry["register"]>[0]` as a registration, for example to reach its `approvalReuse` field, should name `ToolRegistration` (or `ApprovalReuse`) instead.
  
  New: `memoryLock()` in `@buildanagent/harness/session`, a `SessionLock` that keeps its locks in the process's memory, beside `memoryStore()` and `memoryIndex()`. It runs anywhere, its holds never expire, and a release frees a session only while the handle's token still holds it.
  
  New: `TurnResult.answer`, the model's answer as text: the text blocks of the turn's last message, joined, when that message is the model's, calls no tool and ended without an error or an abort. A turn that ends on a tool call or its result, a pause, a failed or aborted model call, or a message with no text has an `answer` of `undefined`.
  
  New: `register()` and `registerAll()` take a definition from `defineTool()` as it is, typed input and host context included, with no cast and no registration object. A definition passed alone registers under its own name with the source `builtin` and every default.

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.47
  - @buildanagent/gateway@0.1.0-alpha.47
  - @buildanagent/protocol@0.1.0-alpha.47
  - @buildanagent/sdk@0.1.0-alpha.47

## 0.1.0-alpha.46

### Patch Changes

- 5c332ee: Stamp the harness's real version into each session header and `initialize` answer. `createHarness()` now defaults `harnessVersion` to the new `HARNESS_VERSION` export, not `0.0.0`. `buildanagent rpc` therefore reports the installed version in `serverInfo.version`.
- @buildanagent/agent-safety@0.1.0-alpha.46
  - @buildanagent/gateway@0.1.0-alpha.46
  - @buildanagent/protocol@0.1.0-alpha.46
  - @buildanagent/sdk@0.1.0-alpha.46

## 0.1.0-alpha.45

### Minor Changes

- a23a098: Add `loadProjectMcpServers()` and `pinProjectMcpServer()` to `@buildanagent/harness/extensions/node`: a project's `.mcp.json` starts stdio servers only in a trusted project, and only when each server's config matches its content-hash pin in `.agents/extensions.lock.json`. Credentials are `${NAME}` references that the host resolves, never values in the file.

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.45
  - @buildanagent/gateway@0.1.0-alpha.45
  - @buildanagent/protocol@0.1.0-alpha.45
  - @buildanagent/sdk@0.1.0-alpha.45

## 0.1.0-alpha.44

### Patch Changes

- 0e70e6a: Fix session logs that differed between stores for the same run. The entry writer now takes each entry's id and timestamp when the write is queued, not after the store finishes its earlier appends, so a fixed clock and id generator give the same log on every store. An id generator or clock that throws now stops the run, as a failed store write does.
- @buildanagent/agent-safety@0.1.0-alpha.44
  - @buildanagent/gateway@0.1.0-alpha.44
  - @buildanagent/protocol@0.1.0-alpha.44
  - @buildanagent/sdk@0.1.0-alpha.44

## 0.1.0-alpha.43

### Patch Changes

- Updated dependencies [3b8c334]
  - @buildanagent/agent-safety@0.1.0-alpha.43
  - @buildanagent/sdk@0.1.0-alpha.43
  - @buildanagent/gateway@0.1.0-alpha.43
  - @buildanagent/protocol@0.1.0-alpha.43

## 0.1.0-alpha.42

### Patch Changes

- fb7b198: Link the `@buildanagent/harness` reference to the quick start
- @buildanagent/agent-safety@0.1.0-alpha.42
  - @buildanagent/gateway@0.1.0-alpha.42
  - @buildanagent/protocol@0.1.0-alpha.42
  - @buildanagent/sdk@0.1.0-alpha.42

## 0.1.0-alpha.41

### Patch Changes

- Updated dependencies [87faee6]
  - @buildanagent/protocol@0.1.0-alpha.41
  - @buildanagent/agent-safety@0.1.0-alpha.41
  - @buildanagent/gateway@0.1.0-alpha.41
  - @buildanagent/sdk@0.1.0-alpha.41

## 0.1.0-alpha.40

### Minor Changes

- ff2ff26: Add `@buildanagent/harness/cloudflare`: `doSqliteStore()` and `doSqliteIndex()` keep the session log and its pointers in a Durable Object's SQLite storage, `doLock()` makes the object a session's single writer with a lease, `doAlarmScheduler()` puts wakes on the object's alarm, `workerKeyStore()` reads the approval key ring from a Worker secret or a Secrets Store binding, and `webSocketHibernation()` serves the protocol over hibernatable WebSockets and replays a connection after the object is evicted. `HarnessError` gains the codes `invalid_store_options` and `invalid_scheduler_options`.
- 3d843de: Add `vercelSandbox()` in `@buildanagent/harness/sandbox/vercel`, a microVM backend on Vercel Sandbox. Its firewall allows exactly the policy's hosts and is `"deny-all"` when the policy names none. By default the sandbox holds no credential and none is injected; as a narrow opt-in, a header route's credential is added by the firewall's `transform` rule outside the VM, so no credential value enters the sandbox. `provision()` reads the firewall policy back from Vercel and throws on any difference, and a sandbox that fails or is disposed is deleted. `@vercel/sandbox` 3.9.1 is a new optional peer dependency, needed only by this subpath. The harness error codes gain `egress_secret_unresolved`.

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.40
  - @buildanagent/gateway@0.1.0-alpha.40
  - @buildanagent/protocol@0.1.0-alpha.40
  - @buildanagent/sdk@0.1.0-alpha.40

## 0.1.0-alpha.39

### Minor Changes

- c2a139a: Add the E2B sandbox backend, `e2bSandbox()` in `@buildanagent/harness/sandbox/e2b`, with `e2b` 2.63.0 as an optional peer. Each sandbox reaches only its policy's hosts and holds no credentials by default. An `EgressPolicy` with a credential route opts in to E2B's egress-proxy Secrets, which `compileE2BEgress()` compiles. When a secret the rules name doesn't exist, provisioning throws the new `SandboxSecretUnresolvedError` (code `sandbox_secret_unresolved`).

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.39
  - @buildanagent/gateway@0.1.0-alpha.39
  - @buildanagent/protocol@0.1.0-alpha.39
  - @buildanagent/sdk@0.1.0-alpha.39

## 0.1.0-alpha.38

### Minor Changes

- f28951d: Add the AWS state adapters, each on an AWS SDK v3 client the host passes in. `@buildanagent/harness/aws/dynamodb` holds `dynamoStore()`, a `SessionStore` that commits a batch of any size with one conditional put of the session's head, and `dynamoLock()`, a lease-item `SessionLock` with a growing fence and a clock-skew margin. `@buildanagent/harness/aws/scheduler` holds `eventBridgeScheduler()`, which turns each wake into a self-deleting one-time schedule, and `deliverWake()`, which holds an early wake until its time. `@buildanagent/harness/aws/secrets-manager` holds `secretsManagerKeyStore()`, a read-only `KeyStore` whose errors never hold the secret. The three AWS SDK clients are optional peers at 3.1169.0, and `HarnessErrorCode` gains `invalid_aws_options`, `aws_write_incomplete` and `invalid_wake_event`.

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.38
  - @buildanagent/gateway@0.1.0-alpha.38
  - @buildanagent/protocol@0.1.0-alpha.38
  - @buildanagent/sdk@0.1.0-alpha.38

## 0.1.0-alpha.37

### Minor Changes

- 6fcd051: Add `@buildanagent/harness/vercel` and `@buildanagent/harness/vercel/workflow`. `postgresStore()` and `postgresLock()` keep the session log and its writer lock in Postgres. `workflowScheduler()` turns each wake into a Vercel Workflow run that delivers in one step, and `envKeyStore()` reads the approval key ring from a secret environment variable. The entries take the Postgres client and the Workflow SDK's functions as arguments and import neither.

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.37
  - @buildanagent/gateway@0.1.0-alpha.37
  - @buildanagent/protocol@0.1.0-alpha.37
  - @buildanagent/sdk@0.1.0-alpha.37

## 0.1.0-alpha.36

### Minor Changes

- 0aa9bda: Export the eight-seam portability conformance suite from `@buildanagent/harness/testing` (`PORTABILITY_SEAMS`, `portabilityConformanceCases()`, `runPortabilityConformance()`). This release also exports standalone suites for locks (`lockConformanceCases()`, `runLockConformance()`), egress (`EGRESS_DENIED_TARGETS`, `egressConformanceCases()`, `runEgressConformance()`), and protocol transports (`transportConformanceCases()`, `runTransportConformance()`).

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.36
  - @buildanagent/gateway@0.1.0-alpha.36
  - @buildanagent/protocol@0.1.0-alpha.36
  - @buildanagent/sdk@0.1.0-alpha.36

## 0.1.0-alpha.35

### Minor Changes

- c25b00d: Add `@buildanagent/harness/ablation` (`AblationConfig`, `DEFAULT_ABLATION`, `defaultAblation()`, `validateAblation()`, `ablationHash()`, `credentialEnvOf()`) and wire `HarnessOptions.ablation` into `createHarness()` and `runTurn()` so every removable component can be switched off and its configuration hash stamped into `session_header.ablationHash`.

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.35
  - @buildanagent/gateway@0.1.0-alpha.35
  - @buildanagent/protocol@0.1.0-alpha.35
  - @buildanagent/sdk@0.1.0-alpha.35

## 0.1.0-alpha.34

### Patch Changes

- Updated dependencies [be43a99]
  - @buildanagent/agent-safety@0.1.0-alpha.34
  - @buildanagent/sdk@0.1.0-alpha.34
  - @buildanagent/gateway@0.1.0-alpha.34
  - @buildanagent/protocol@0.1.0-alpha.34

## 0.1.0-alpha.33

### Minor Changes

- eea1862: Add long-term memory to the harness as a removable extension.
  
  - `memoryExtension()` from the new `@buildanagent/harness/memory` entry adds a `memory` tool (`view`, `create`, `str_replace`, `delete`, `rename`) over `.agents/memory/` only. Each record is one sourced Markdown file, and the index at the start of each run's first request stops at 200 lines or 25 KiB.
  - Records expire from an injected clock. A write after untrusted tool output is stored as low trust, and no write raises a record's trust.
  - The extension denies the built-in `write` and `edit` tools inside the folder.
  - `fileMemoryFiles()` from `@buildanagent/harness/memory/node` keeps the folder on disk and follows no links.
  - A delete adds the calls that held the record to a purge list, which a mark matches by run where the log shows one.
  - `purgeSession()` from `@buildanagent/harness/session` rewrites a session with those calls' content removed, keeps each entry's base fields, and returns the `spills` and `residual` entries the caller should handle.
  - `pruneSessions({ marks })` takes the purge list, and its result adds `purgedMarks` and `markedArchives`.
  - `clearPurgeMarks()` takes an `unmatched` option: marks no session held leave the list once they are 30 days old.

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.33
  - @buildanagent/gateway@0.1.0-alpha.33
  - @buildanagent/protocol@0.1.0-alpha.33
  - @buildanagent/sdk@0.1.0-alpha.33

## 0.1.0-alpha.32

### Minor Changes

- ec8a6e0: Add @buildanagent/harness/telemetry: projectSpans() rebuilds OpenTelemetry spans from a session log, with content off by default, and createBudgetMeter() warns once at 80% of a session cap

### Patch Changes

- Updated dependencies [ec8a6e0]
  - @buildanagent/sdk@0.1.0-alpha.32
  - @buildanagent/protocol@0.1.0-alpha.32
  - @buildanagent/agent-safety@0.1.0-alpha.32
  - @buildanagent/gateway@0.1.0-alpha.32

## 0.1.0-alpha.31

### Minor Changes

- 06f0cc5: Add remote MCP servers, background connect and tool pins. A server config takes `transport: { kind: "http", url, headers?, proxy?, allowAddresses?, unsafeAllowLoopback?, resolve?, ... }` for streamable HTTP, typed `McpRemoteSettings` and with the bounds the README lists, or `kind: "sse"` for a legacy HTTP+SSE server. Every request is HTTPS to a checked public address, follows no redirect and is bounded in bytes and time. `createMcpManager()` gains `start()`, `beginTurn()`, `statuses()`, `pending()`, `approve()` and `permissionHook()`, and the options `pins`, `directWaitMs`, `relistIntervalMs` and `timers`. `HarnessOptions` gains `turnBoundaries`, which a turn runs before it builds its tools. A tool whose definition has no matching pin starts disabled until a person approves it, and a changed tool list applies at the next turn. `memoryMcpPinStore()` keeps the pins in memory, and `fileMcpPinStore()`, `readMcpPins()` and `writeMcpPins()` from `@buildanagent/harness/extensions/node` keep them in `extensions.lock.json`. The new types are `McpPinStore`, `McpPendingTool`, `McpEgressFetch` and `McpTimers`. `McpCallFailure` gains `disabled`, and the protocol's `McpServerRecord` gains the `http` and `sse` transports and `urlHash`. `TurnBoundary` gives a component `commitNotices()`, called once a turn has written its notices. The egress proxy's `fetch()` now rejects an upstream status outside 200 to 599 with `egress_denied`, where it used to throw inside a socket handler. The proxy's log records a refused status with the reason `bad_status`.

### Patch Changes

- Updated dependencies [06f0cc5]
  - @buildanagent/protocol@0.1.0-alpha.31
  - @buildanagent/agent-safety@0.1.0-alpha.31
  - @buildanagent/gateway@0.1.0-alpha.31
  - @buildanagent/sdk@0.1.0-alpha.31

## 0.1.0-alpha.30

### Minor Changes

- 29c4cec: Add `escalation()` to `@buildanagent/harness/sandbox`: the host's state machine for a denied command. Under `never` a denial goes back to the model; under `on-request` and `granular` it becomes a signed approval request, and an approval reruns the command once with the policy widened by exactly the denied target. The machine's states and legal edges are exported as data (`ESCALATION_STATES`, `ESCALATION_TRANSITIONS`), a classifier's allow never approves a rerun, and the host alone widens the policy.

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.30
  - @buildanagent/gateway@0.1.0-alpha.30
  - @buildanagent/protocol@0.1.0-alpha.30
  - @buildanagent/sdk@0.1.0-alpha.30

## 0.1.0-alpha.29

### Minor Changes

- 836f8d0: Add the built-in tools. `builtinTools(sandbox, proxy, { root, policy, env?, spills? })` from `@buildanagent/harness/tools` returns `read`, `write`, `edit`, `bash`, `grep`, `glob` and, when a proxy is given, `fetch`. Every path is checked against the sandbox policy's roots before a sandbox call, `bash` and the search tools run only inside the sandbox, and `fetch` goes only through the egress proxy and scrubs known secrets from what it returns. `read` pages long files and long lines and can open the full text of a cut result by its spill path. `ExecResult` gains an optional `timedOut` flag that every sandbox backend sets when it stops a command for time, and `fakeSandbox()` understands `find`, `grep` and `bash -c`. `memorySpillStore()` now returns absolute paths, and `fileSpillStore()` gains `read(key, path)`.

### Patch Changes

- @buildanagent/agent-safety@0.1.0-alpha.29
  - @buildanagent/gateway@0.1.0-alpha.29
  - @buildanagent/protocol@0.1.0-alpha.29
  - @buildanagent/sdk@0.1.0-alpha.29

## 0.1.0-alpha.28

### Minor Changes

- 7d87f8f: First public alpha of `@buildanagent/protocol`, `@buildanagent/harness`, `@buildanagent/cli` and `@buildanagent/agent-safety`, which now version and publish with the gateway and the SDK as one group of six at one version. The gateway and the SDK have no change of their own in this version: they move with the group.
  
  The protocol is the JSON-RPC wire between a client and the harness. It gained four additions before this release:
  
  - `session/open` takes `fromSeq`, which replays a session's entries from that sequence number before any live event.
  - An `events_dropped` event tells a client that is reading too slowly how many events it missed, so it can reopen with `fromSeq`.
  - `$/cancelRequest` withdraws a request.
  - `stdioTransport()`, from `@buildanagent/harness/server`, serves one client over a pair of byte streams with one JSON-RPC message per line. The CLI's `buildanagent rpc` command serves the protocol that way over standard input and output.
  
  The session format records which MCP server connected. An `extension_loaded` entry of tier `mcp` now carries an optional `mcp` member, a `McpServerRecord`: the `transport` (`stdio` or `in_process`), the negotiated `era` (`2026-07-28` or `legacy`), a `toolsHash` and, for a stdio server only, a `commandHash`. The `toolsHash` is `sha256:` and the hex digest of the canonical JSON of the tool list the server sent, sorted by name, each tool as its name, description and input schema, before the harness strips regular-expression keywords from the schemas. The `commandHash` is `sha256:` and the hex digest of the canonical JSON of `[command, ...args]`. The hash is not salted, so a reader of the log can confirm a guessed argument by hashing it. Keep secrets out of a server's arguments.
  
  A validator built from the earlier session-entry JSON Schema refuses an entry that carries `mcp`, because that schema sets `additionalProperties: false` on `extension_loaded`. `formatVersion` stays 1, so rebuild the validator from the published schema.
  
  The harness gained an MCP client, at `@buildanagent/harness/mcp`:
  
  - `createMcpManager()` connects each configured server on its own and registers its tools as `mcp__<server>__<tool>`, deferred behind tool search.
  - `connectMcpServer()` connects one server without registering anything, and its `signal` option aborts the connect and closes the server.
  - `McpError` reports a server that could not connect, a tool list the harness refuses, and a tool call that ended with no result; for the last, its `failure` member (an `McpCallFailure`) says why: `closed`, `timeout`, `aborted`, `input_required` or `server_error`.
  - `killMcpServersOnSignal()` ends every server on `SIGINT`, `SIGTERM` or `SIGHUP`. Signal handling is opt-in, because a listener changes what a signal does to the host.
  
  `ToolRegistry.registerAll()`, at `@buildanagent/harness/tools`, registers a list all or none: when any tool is refused, it removes what it added.
  
  `HarnessErrorCode`, exported from `@buildanagent/harness`, gained four values for the client: `invalid_mcp_config`, `mcp_connect_failed`, `mcp_tool_list_refused` and `mcp_call_failed`. The harness strips `pattern`, `patternProperties` and `format` from a server's input schemas, so it never runs a server's regular expression on the model's input, and `tool_search` no longer quotes an untrusted tool's description: it gives the tool's name and source. The harness now depends at runtime on `@modelcontextprotocol/client` 2.4.0.

### Patch Changes

- Updated dependencies [7d87f8f]
  - @buildanagent/gateway@0.1.0-alpha.28
  - @buildanagent/sdk@0.1.0-alpha.28
  - @buildanagent/agent-safety@0.1.0-alpha.28
  - @buildanagent/protocol@0.1.0-alpha.28
