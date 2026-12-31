# @buildanagent/sdk

## 0.1.0-alpha.74

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.74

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

- @buildanagent/gateway@0.1.0-alpha.73

## 0.1.0-alpha.72

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.72

## 0.1.0-alpha.71

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.71

## 0.1.0-alpha.70

### Minor Changes

- ed0caac: An app can now hear how each handoff ended, for example to let the agent use a page again that a person had taken over. Pass `onHandoffEnd` to `run()`, `continueRun()`, `createHarness()` or `runCli()`. It gets the handoff's id, the call, the tool, what the tool handed over, and the ending: `confirmed`, `not_done`, `unknown`, `cancelled`, or `not_asked` when no person ever heard of the handoff.
  
  Each handoff has an id of its own, in every run and session, unless your own id generator (`idGenerator`, or `newId` in the harness) repeats one. A tool reads it from the new `ctx.handoffId()`, the signed request has it as its `id`, and `onHandoffEnd` gets it as `handoffId`. Code that builds a `ToolContext` itself, such as a test, must add the function.
  
  A run reports each handoff once, also when you stop it or when another call fails. After a crash the function can hear of one handoff twice, so write it so that a second call does no harm. A function that throws changes nothing that the model reads. A run emits `hook_error`. A code call, or a turn that died, puts the message in the logged result's `details.error`.

### Patch Changes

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

- @buildanagent/gateway@0.1.0-alpha.69

## 0.1.0-alpha.68

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.68

## 0.1.0-alpha.67

### Minor Changes

- 8a938a6: Let a gate's `ask` or `allow` carry `recheck`. Under `blockingApprovals()`, the run calls it right before a call that a person allowed, with the request and the approved input, and it allows the call or denies it with a reason. It is the function that `continueRun({ recheck })` takes, so one can serve both. The `recheck` of an `allow` is for a call that another gate asked about, and runs only after the person's yes. Every gate that `composeInterceptors()` joined then looks again through its `recheck`, or through its `confirm` when its `allow` has no `recheck`. A gate on its own that gives no `recheck` behaves as before. In a joined gate, an allow's `confirm` is now called again after the person's yes.
- 8a938a6: `continueRun({ recheck })` now asks about each approved call right before that call runs. Until now, it asked about all of them before the first one ran, so a change that one approved call made, such as closing an account, couldn't stop the next. Approved calls run one at a time when you pass `recheck`, as they do with `approvalCard`. The policy check comes before the card is built again. Aborting the run now also ends the wait for a `recheck` that doesn't answer.

### Patch Changes

- 8a938a6: Fixed: under `blockingApprovals()`, an input that a gate put in place went through the tool's schema twice. A schema that changes its input, such as one that doubles an amount, then ran the call with another input than the person had approved. The call now runs with exactly the approved input.
- 8a938a6: Fixed: when `continueRun()` asked several questions again and a gate then ended the run with an error, a call whose tool had already run got a result that said it was not run. It now gets no result, so its question can still be answered.
- @buildanagent/gateway@0.1.0-alpha.67

## 0.1.0-alpha.66

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.66

## 0.1.0-alpha.65

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.65

## 0.1.0-alpha.64

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.64

## 0.1.0-alpha.63

### Minor Changes

- 9468ea2: Add signed receipts to `@buildanagent/agent-safety`: a record of what an agent did in one turn and why, which anyone with the public key can check without the session log.
  
  `signReceipt()` takes seven steps, `goal`, `policy`, `evidence`, `check`, `approval`, `effect` and `reply`, and signs them with an `ed25519Signer()`. Each step holds the hash of the step before it, and the receipt holds the last step's. A step that didn't happen says `none`, one whose record a crash took says `lost`, and a tool that didn't say what it did leaves `not_reported`. A step can also say how long an approval holds, that an earlier answer covered the call, or that the tool returned an error. `verifyReceipt()` names what is wrong, such as a changed step, a forged signature or an unknown key.
  
  Each receipt also names the one before it in its session by `receiptHash()`. `verifyReceiptSeries()` lists every problem in a session's receipts, and with the newest hash it can tell when the last one is missing.
  
  The harness doesn't write receipts yet. `SafetyErrorCode`, which the SDK exports too, gains `invalid_receipt`.

### Patch Changes

- 9468ea2: `signPending()` now throws a `SafetyError`, code `invalid_pending`, when its `now` option returns no valid time. Before, it signed the request and then threw a plain `RangeError`.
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

- 6a46cce: A callback that throws a value with no text form, such as `Object.create(null)`, no longer makes the whole run reject. The run reports it as it reports any other failure. This covers `recheck`, `approvalCard`, `sleep`, observers, interceptors, a tool's `execute`, `repair` and `formatError`, a schema's validator, and `endRun()` of the OpenTelemetry observer.
- @buildanagent/gateway@0.1.0-alpha.62

## 0.1.0-alpha.61

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.61

## 0.1.0-alpha.60

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.60

## 0.1.0-alpha.59

### Minor Changes

- 72bb4ec: Breaking Changes: `SignedPendingRequest.kind` gains `"handoff"`, and `Resolution` gains `{ requestId, report, by? }` with `report` either `"finished"` or `"cancelled"`. Code that switches over either type needs a new case.
  
  New: `signPending()` signs a third kind of request, the handoff, for a step in the browser that only a person can do, such as a login at a bank. Its `handoff` field, of type `HandoffDetails`, holds the `https` site, a short name for what is in the way, the browser profile and an optional `https` address to open in the person's own browser. The signature covers all four. `signPending()` stores both addresses in their coded form, so a lookalike host name shows. It refuses a `question`, a `reason` or a `card` on a handoff.
  
  `verifyResolution()` accepts only `finished` or `cancelled` for a handoff. Requests signed before still verify.
  
  Nothing pauses with a handoff yet. Until the SDK can resume one, `continueRun()` throws `invalid_run_options` for a context that holds one, and `signedToolApproval()` denies the call.
  
  Update all your buildanagent packages together. An older version opens a session with a handoff, shows an ordinary approval in its place, and allowing it could start the call again. The session log keeps `formatVersion` 1.

### Patch Changes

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

- @buildanagent/gateway@0.1.0-alpha.54

## 0.1.0-alpha.53

### Patch Changes

- 7d10331: Ship each package's guides inside the package, so a coding agent can read the docs of the installed version from `node_modules`. Each tarball gains a `docs/` folder: `docs/INDEX.md` names the package and version and lists the guides, `docs/guides/` holds the docs site's pages for the package as Markdown, and `docs/agents-snippet.md` holds a short `AGENTS.md` snippet for your repository. `llms.txt` now links the index, the snippet and the guides. No API changes.
- Updated dependencies [7d10331]
  - @buildanagent/gateway@0.1.0-alpha.53

## 0.1.0-alpha.52

### Patch Changes

- Updated dependencies [7d39762]
  - @buildanagent/gateway@0.1.0-alpha.52

## 0.1.0-alpha.51

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.51

## 0.1.0-alpha.50

### Patch Changes

- 6d9d1c2: Update the validator, `@earendil-works/pi-schema`, from 1.5.2 to 1.7.0.
- @buildanagent/gateway@0.1.0-alpha.50

## 0.1.0-alpha.49

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.49

## 0.1.0-alpha.48

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.48

## 0.1.0-alpha.47

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.47

## 0.1.0-alpha.46

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.46

## 0.1.0-alpha.45

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.45

## 0.1.0-alpha.44

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.44

## 0.1.0-alpha.43

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.43

## 0.1.0-alpha.42

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.42

## 0.1.0-alpha.41

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.41

## 0.1.0-alpha.40

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.40

## 0.1.0-alpha.39

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.39

## 0.1.0-alpha.38

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.38

## 0.1.0-alpha.37

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.37

## 0.1.0-alpha.36

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.36

## 0.1.0-alpha.35

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.35

## 0.1.0-alpha.34

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.34

## 0.1.0-alpha.33

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.33

## 0.1.0-alpha.32

### Minor Changes

- ec8a6e0: Export the content helpers of the OpenTelemetry observer from @buildanagent/sdk/otel (inputMessagesJson, outputMessagesJson, systemInstructionsJson, resultParts and jsonValue), so a span rebuilt from a session log holds content in the format a live run writes

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.32

## 0.1.0-alpha.31

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.31

## 0.1.0-alpha.30

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.30

## 0.1.0-alpha.29

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.29

## 0.1.0-alpha.28

### Patch Changes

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
- Updated dependencies [7d87f8f]
  - @buildanagent/gateway@0.1.0-alpha.28

## 0.1.0-alpha.27

### Patch Changes

- Updated dependencies [a3db5d1]
  - @buildanagent/gateway@0.1.0-alpha.27

## 0.1.0-alpha.26

### Minor Changes

- 179e1e7: `SDK_VERSION` is now exported. It is the string `run_start.sdkVersion` carries, so a host that writes a session's header before the run starts, as the harness does, can stamp the same version.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.26

## 0.1.0-alpha.25

### Patch Changes

- e4395da: Document every export, so the generated API reference has a description for each function, class, interface and type
- Updated dependencies [e4395da]
  - @buildanagent/gateway@0.1.0-alpha.25

## 0.1.0-alpha.24

### Minor Changes

- 0785fba: Breaking Changes: `beforeModelCall` now returns `ModelCallPatch | ModelCallStop`, and `ModelCallPatch` gains `stop?: never`. Code that calls a hook itself and reads `patch?.system` or `patch?.activeTools` must narrow the result first. A patch that carried a stray `stop` key now ends the run when the key is valid text and throws `invalid_hook_result` when it is not. Remove the key.
  
  `beforeModelCall` can now return `{ stop: "reason" }`, which ends the run before that call, the first one included. Nothing is sent to the model, no `model_call_start` event is emitted, and the run ends `stopped` with the reason as `stoppedBy`. `composeInterceptors()` ends the check at the first stop. A program versioned apart from the SDK can check for the new `before_model_call_stop_v1` capability before it relies on a stop.
- 39d30d2: Breaking Changes: a pause now binds the run's `app` into its signed request as `appHash`, a MAC that the run's signer makes over the tagged canonical JSON of `app`. `continueRun()` checks it right after the signature, before the call and input checks. An `app` that is missing or different ends the run with an `error` result of kind `app_mismatch`, and in a run that has `app`, a request that fails its signature or shape check ends it with kind `request_unverified`, instead of being asked again for whoever resumed. A resume whose `app` has no canonical form ends with `app_unhashable`. Each ends with `run_end` and runs no approved call. Pass the original caller's `app` back, not the approver's.
  
  A run with a `beforeToolCall` gate now throws `invalid_run_options` at once for an `app` with no canonical JSON form, such as one holding a `Date`, because a pause could not bind it. `RejectionCause` and `RunError.kind` gain members, and `createPendingRequest()` accepts an `app`.
  
  A pause saved before this release has no `appHash`, binds nothing and still resumes with any `app`. A request signed with an `appHash` uses a second signature layout, so an older SDK refuses it.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.24

## 0.1.0-alpha.23

### Minor Changes

- c5536da: Breaking Changes: `run()` and `continueRun()` now require an `app` that has every app type the tools declare, so a typed tool beside an untyped one needs it, and `null` is refused. `AppRequired` is replaced by `AppFor`, which reads the type of the `tools` list. The second type parameter of both functions is now that list, not the app type, so drop it from a call such as `run<Triage, Session>()`.
  
  Note: a resumed run takes its `app` from the process that resumes it, and a signed request does not bind it, so store the original caller's `app` and pass it back.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.23

## 0.1.0-alpha.22

### Minor Changes

- a4ba3cb: Breaking Changes: `ToolContext` now has an `app` field, so a `ToolContext` you build by hand in a test needs one. The field comes from a new `app` option on `run()` and `continueRun()`, and `ToolDefinition` and `defineTool()` take a third type parameter for its type. The caller sets `app` when a run starts, each tool reads it as `ctx.app`, and the model never sees it. A run whose tools declare its type must pass it.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.22

## 0.1.0-alpha.21

### Patch Changes

- b450b28: Add `parentRun` to `RunOptions`, which `nestedRunDepth()` sets. A nested run's `run_start` now carries `parentRunId` and `parentCallId`, and `otelObserver()` places the run's span under the calling tool's span.
- @buildanagent/gateway@0.1.0-alpha.21

## 0.1.0-alpha.20

### Patch Changes

- f8df359: Add retryAfterMs to RunError when the failure that ended the run carried a retry-after hint
- Updated dependencies [5e87946]
  - @buildanagent/gateway@0.1.0-alpha.20

## 0.1.0-alpha.19

### Patch Changes

- 0b0d4a4: Fix ScriptedModel cloning a scripted tool_call's input only when it also generates a callId, so mutating an emitted input no longer corrupts the script or later runs of the same step
- @buildanagent/gateway@0.1.0-alpha.19

## 0.1.0-alpha.18

### Minor Changes

- c89c076: Breaking Changes: `SafetyErrorCode` gains `invalid_plan`, the code the safety package throws for a plan approval it can't sign or show, such as one whose steps are out of order. The SDK never throws it, but a `switch` over every code now needs a case for it.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.18

## 0.1.0-alpha.17

### Minor Changes

- 26aea2d: New: the SDK re-exports the safety package's `verifyResolution()`, with its `ResolutionCheck`, `VerifyResolutionOptions` and `PendingCall` types, so code that signs a request with `createPendingRequest()` can check a person's answer before the call runs, as `continueRun()` does. The check accepts any key the signer's ring holds.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.17

## 0.1.0-alpha.16

### Minor Changes

- 7840c5b: `run_start` now carries a real `defaultsHash` and `capabilities` instead of the reserved empty values. The SDK exports both: `DEFAULTS_HASH`, a SHA-256 over every default value, built-in prompt and tool description the SDK uses, and `CAPABILITIES`, the thirteen behaviours this release supports, such as `steering_v1`. A future change to a default changes the hash and is named in the changelog. Both packages now ship an `llms.txt` that indexes the README and lists every public export. The gateway README's `assertStreamContract()` example now passes `model.ref`, as `ModelAdapter.stream()` requires. No default, prompt or tool text changed.

### Patch Changes

- Updated dependencies [7840c5b]
  - @buildanagent/gateway@0.1.0-alpha.16

## 0.1.0-alpha.15

### Minor Changes

- a1a0e6a: Breaking Changes: `AgentEvent` and `AGENT_EVENT_TYPES` gain `raw`, so an exhaustive `switch` over `event.type` needs a `raw` case. `run()` and `continueRun()` gain `includeRaw` (default `false`): with it set, each model call asks the gateway for the provider's own events, and the run emits each as a `raw` event between `model_call_start` and `model_call_end`. The run's option alone decides, so `CallOptions` leaves `includeRaw` out. Raw events stay out of the transcript, the interceptors, the OpenTelemetry spans and recorded pairs, and a `StreamScript`'s raw events play only when the call sets `includeRaw`.

### Patch Changes

- Updated dependencies [a1a0e6a]
  - @buildanagent/gateway@0.1.0-alpha.15

## 0.1.0-alpha.14

### Minor Changes

- b7c1318: Breaking Changes: every `retry` event now carries a required `layer`, `"gateway"` for an HTTP request the model re-sends and `"turn"` for a model call the loop re-issues. Code that builds a `retry` event, such as a test fixture, must add it; code that reads one is unaffected. `run()` and `continueRun()` gain `turnRetries` (default 0, so a failure still ends the run `error`), `turnRetryDelayMs` and `sleep`: with `turnRetries` set, the loop calls the model again after a call that ended with a `retryable` error, such as a stream cut off after output began. Every attempt is its own step and counts against `maxSteps`. A failed attempt's usage and cost count in the result and the budget.

### Patch Changes

- Updated dependencies [b7c1318]
  - @buildanagent/gateway@0.1.0-alpha.14

## 0.1.0-alpha.13

### Minor Changes

- 738a91a: Breaking Changes: `SafetyErrorCode` gains three codes for the safety package's USD cap on AI SDK calls: `invalid_budget` for a cap that isn't a finite number of dollars, 0 or more; `budget_exceeded` for a call refused because it would pass the cap; and `unknown_price` for a call refused because its cost can't be checked. The SDK never throws them, but a `switch` over every code now needs a case for each. `SafetyError`'s `name` is now typed `string`, so a subclass can carry its own name.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.13

## 0.1.0-alpha.12

### Minor Changes

- 46f4a9c: Breaking Changes: `SdkErrorCode` gains `invalid_recording`, `recording_expired` and `recording_mismatch`, and `ScriptStep` gains `StreamScript`, so an exhaustive `switch` over either needs a case for each.
  
  New in `@buildanagent/sdk/testing`: `autoResponder()` answers like a cooperative model, calling one offered tool with input from `synthesizeInput()` and then answering in text. It never calls a tool on `DEFAULT_DENIED_TOOLS` (the shell, file-editing and screen tools of the agent SDKs we verify, such as `bash`, `exec_command`, `apply_patch`, `write` and `edit`), and `denyTools` adds names or patterns. `recordPairs(model, { providerVersion, expiresAt })` records each call as a normalised request and response with every credential header and API key left out of its options, and `replayPairs(pairs)` plays them back through a `ReplayModel`. A replay refuses an expired recording, one from another SDK release line, one whose stamp differs from `expect`, and a call that sends a request other than the recorded one, each with a `RecordingError`. `scriptedApprovals(answers)` answers approval requests in order through `blockingApprovals()`, `scriptedMcpServer()` lends namespaced third-party tools with scripted results, and `testSigner()` and `TEST_KEY_ID` re-export the safety package's fixed-key test signer. `ScriptedModel` also plays a `StreamScript`, a list of recorded events, exactly as recorded.

### Patch Changes

- Updated dependencies [46f4a9c]
  - @buildanagent/gateway@0.1.0-alpha.12

## 0.1.0-alpha.11

### Patch Changes

- e58c676: `SafetyErrorCode` gains `invalid_effect`, the code a guarded write's scope, business key or options throw when they break a rule. The SDK never throws it yet, but a `switch` over every code now needs a case for it.
- Updated dependencies [adddc21]
  - @buildanagent/gateway@0.1.0-alpha.11

## 0.1.0-alpha.10

### Minor Changes

- 0d5dede: Breaking Changes: `continueRun()` now resumes a paused context instead of refusing it, and refuses a context whose last assistant message has a tool call with no result and no pending request. That context used to reach the model with "No result was recorded for this tool call"; it now throws `SdkError` `invalid_run_options`, because its pause record was lost. A question from `clarificationTool()`, or any tool result with `pause`, now ends the run with the new stop reason `clarification_requested` and a signed `clarification` request in `pending`, instead of `stopped` with `stoppedBy: "clarification"`; the asking call gets no result until it is answered. `AgentEvent` gains `resolution_rejected`, so a `switch` over `RunResult["stopReason"]` or `AgentEvent["type"]` that was exhaustive needs a case for each.
  
  New: `continueRun(context, { resolutions, recheck })` verifies each waiting call's signed request with the run's `signer` and the input in `context.pendingInputs`. A verified `allow` runs the call once with the input its request signs and without `beforeToolCall`, after `recheck` allows it. A `deny` or an `answer` reaches the model as the call's result. A request or resolution that fails a check runs nothing, emits `resolution_rejected`, and asks again with a new request. Settling the requests is not a step. `blockingApprovals(handler)` answers approvals inside the run after emitting `approval_request`, and joins through `composeInterceptors()`. New exports: `ContinueOptions`, `ClarificationRequestedResult`, `ApprovalHandler`, `ApprovalDetails`, `ResolutionRejectionCause`, and the safety package's `Recheck` and `RejectionCause` types.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.10

## 0.1.0-alpha.9

### Minor Changes

- 645e006: Breaking Changes: a `beforeToolCall` gate that returns `ask` now pauses its call instead of blocking it. The run ends with the new stop reason `awaiting_approval`, whose `AwaitingApprovalResult` carries `pending`, one signed `SignedPendingRequest` per waiting call; `context.pending` holds the same requests, `context.pendingInputs` holds the input each one signs (the input the call would run with, after coercion, `repair` and any gate's replacement), and the new `approval_request` event reports each request with that input. An `ask` may carry an `input`, and `composeInterceptors()` passes an earlier gate's replacement on that way when a later gate asks.
  
  `idGenerator` now also makes request ids; one that repeats the run's id or an earlier request's id is replaced by a random UUID. A `switch` over `RunResult["stopReason"]` or `AgentEvent["type"]` that was exhaustive needs a case for each, and code that relied on `ask` blocking the call must now handle the pause. `continueRun()` throws `invalid_run_options` for a context with pending requests until it can resume them.
  
  New: the `signer` run option (default `ephemeralSigner()`), `createPendingRequest()`, which signs the same record outside a run, and re-exports of `ApprovalSigner`, `ephemeralSigner()`, `hmacSigner()`, `canonicalInputHash()`, `SignedPendingRequest`, `Resolution`, `SignPendingOptions`, `SafetyError` and `isSafetyError()` from the safety package, unchanged.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.9

## 0.1.0-alpha.8

### Minor Changes

- 835ad4c: New: `@buildanagent/sdk/otel` exports `otelObserver()`, an observer that turns a run into OpenTelemetry GenAI spans: one `invoke_agent` span, a `chat` span for each model call and an `execute_tool` span for each tool call. Spans carry no content unless you pass `captureContent: true`, and go only to the tracer you pass. The observer takes the trace context through the `parentContext` option and the required `childContext` option, offers `flush()` for `waitUntil`, and offers `endRun()` to end the spans of a run that threw. The subpath also exports the attribute-name constants, `SEMCONV_GENAI_COMMIT` and the structural types for the tracer and the observer. `@opentelemetry/api` is not a dependency of the SDK.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.8

## 0.1.0-alpha.7

### Minor Changes

- 6a9aedd: Breaking Changes: `AgentEvent` has a new `steer_applied` type, so an exhaustive `switch` over `event.type` stops compiling until it handles the new case. `SdkErrorCode` also gains `undelivered_message`.
  
  New: a `Run` has `steer(message)` and `followUp(message)`. Each queues a user message and returns a `DeliveryReceipt` (`id`, `kind`, `message`, `stepIndex`) once the message is in the transcript. A steer is applied before the next model call, never inside a running model call or tool batch. A follow-up waits until the run would end, then extends it by one step. Each message also emits one `steer_applied` event.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.7

## 0.1.0-alpha.6

### Minor Changes

- ced295e: Breaking Changes: `RunResult` has a new `budget` variant and `RunError.kind` a new `unknown_price` value, so an exhaustive `switch` over either stops compiling until it handles the new case. Every run now also ends `no_progress` after 3 identical failing tool calls in a row; pass `progress: false` to turn that off.
  
  New: `run()` takes `budgetUsd`. Before each call it projects the cost with `projectCallCost()` (now re-exported) and, if the call could pass the cap, ends the run `budget` without making it. A budgeted run on a model with no price ends with `error.kind: "unknown_price"` before its first call.
  
  New: a tool can declare `progressKey()`, and 5 calls with one key and no success end the run `no_progress`. `progress` changes both thresholds.
  
  New: `depth` and `maxDepth` set the nesting that tools read from `ctx`. `run()` throws `max_depth_exceeded` for a run nested past the cap, and `nestedRunDepth(ctx)` gives a spawning tool the options for its child run.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.6

## 0.1.0-alpha.5

### Minor Changes

- ea66aa6: Breaking Changes: an exhaustive `switch` over any of these needs the new cases.
  
  - `RunResult` has a new variant, `NoProgressResult` (`stopReason: "no_progress"`, with a `reason`).
  - `RunError.kind` has a new value, `"hook"`.
  - `AgentEvent` has two new event types, `context_transformed` and `hook_error`.
  - `SdkErrorCode` has two new codes, `invalid_hook_result` and `hook_failed`.
  
  `run()` also starts its loop one microtask later. `run.abort()` called right after `run()` now stops the run before its first model call, and does nothing once the run has its outcome and is ending. Nothing else changes for code that passes no hooks.
  
  Runs now take hooks. Six interceptors can change a run, and observers only watch it:
  
  - **`interceptors`** is one object with `transformContext`, `beforeModelCall`, `afterModelCall`, `beforeToolCall`, `afterToolCall` and `shouldStop`. Each takes one frozen event object and returns a replacement. `transformContext` and `beforeModelCall` change one request without touching the transcript, `activeTools` sends deferred tools, `beforeToolCall` allows, denies or rewrites a call in model order before any call of the step starts, `afterToolCall` replaces a result, and `shouldStop` ends a run `stopped` or `no_progress`, or keeps a text answer going.
  - **A throwing hook fails closed.** A failed gate denies the call, a failed `afterToolCall` withholds the result, and any other failed hook ends the run with `error.kind: "hook"`. `onFailure: "continue"` skips the failed hook instead. A hook that returns the wrong shape throws an `SdkError` with the new code `invalid_hook_result`.
  - **`composeInterceptors()`** joins several interceptor objects, with the order and merge rules in the README.
  - **`observers`** and **`run.on()`** deliver every event in order, each as a frozen copy. An observer that throws or rejects becomes a `hook_error` event and never changes the run. The run waits for observers before `agent_settled` and `run_end`, for at most the new `observerTimeoutMs` option (1 to 2147483647, default 10000) each time, and removes an observer that hasn't caught up by then.
  - **`tool_call_end.input`** holds the input a `beforeToolCall` gate put in place of the model's, when it replaced it.
  
  New events: `context_transformed` and `hook_error`. New types: `Interceptors`, `Observer`, the six event types, `ModelCallPatch`, `GateDecision`, `StopDecision`, `ToolResultPatch`, `HookEventBase`, `CallOptions`, `MaybePromise`, `OrNothing` and `NoProgressResult`.
  
  Inside the loop, a failure while recording one tool result now cancels the step's other tool calls, waits for them, and still records their results before it throws the error.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.5

## 0.1.0-alpha.4

### Minor Changes

- b929321: Breaking Changes: a step's tool calls now start together instead of one at a time. A tool that relied on running after the calls before it must set `executionMode: "sequential"`, which runs its whole step in the model's order. Two other changes reach every run. The run emits `tool_call_start` for all of a step's calls before the first one executes. `ToolFailure`'s `not_run` kind has a new `reason`, `"sibling_failed"`, so an exhaustive `switch` over it needs a case.
  
  When the model calls several tools in one response, the run checks each call in order, then starts them all at once and adds their results to the transcript in the model's order, whichever finishes first. New settings on `defineTool()`:
  
  - **`executionMode: "sequential"`** makes every call in that step run one at a time, in order.
  - **`resourceKey(input)`** names what a call touches, such as a file path. Calls with the same key never overlap and run in the model's order, even across tools.
  - **`firstParty` and `annotations.readOnlyHint`**: a first-party tool marked read-only, with no `effect`, lets its calls that share a key run together. The hint of a tool that isn't first party, such as an MCP tool, never changes scheduling.
  
  `ctx.signal` now also fires when a sibling call in the same step throws a programmer error (an `SdkError`), and a call still waiting for its key then gets an error result instead of running. A sibling's error result, such as invalid input or a tool that threw, cancels nothing. `defineTool()` throws `invalid_tool_definition` for an `executionMode` that isn't `"parallel"` or `"sequential"` and for a `resourceKey` that isn't a function, and a call whose `resourceKey` throws or returns a non-string throws the same error. The new types `ToolAnnotations` and `ToolExecutionMode` are exported.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.4

## 0.1.0-alpha.3

### Minor Changes

- 1adde94: Breaking Changes: the gateway's `StreamContractError` and `ModelRequestsDisabledError`, and the SDK's `UnexpectedModelCallError`, now extend their package's error class, which changes four things you may rely on:
  
  - `isGatewayError()` now returns true for `StreamContractError` and `ModelRequestsDisabledError`, and `isSdkError()` for `UnexpectedModelCallError`. If you check the guard before the class, check the class first, or switch on `code`: `stream_contract`, `model_requests_disabled` or `unexpected_model_call`.
  - `GatewayErrorCode` and `SdkErrorCode` have new members, so an exhaustive `switch` over either needs a case for each.
  - `GatewayError.name` and `SdkError.name` are typed `string`, not a string literal, because the subclasses set their own names. Compare `name` with a string, or use the guards.
  - The constructors of `ModelRequestsDisabledError` and `UnexpectedModelCallError` take one required `message` and no `ErrorOptions`. Pass the message alone.
  
  Run your agent with `run()`. The loop sends your system prompt and the user's message to the model, runs each tool the model calls, one at a time and in order, and sends the results back until the model answers without calling a tool. A tool whose `exposure` is `"deferred"` or `"hidden"` is never sent to the model.
  
  - **Stop reasons, not exceptions.** A run ends with a result whose `stopReason` is `done`, `max_steps`, `error`, `aborted` or `stopped`, the last when a `clarificationTool()` asked the user a question. `maxSteps` counts model calls and defaults to 20; reaching it emits a `warning` event with `code: "max_steps"`. An `error` result copies the failed call's `kind`, such as `overflow`, with its message and HTTP status. Only the `done` result carries `output`, so TypeScript rejects `result.output` until you have checked the stop reason. Every result carries the summed `usage` and `cost`, the messages the run added, and a `context` to continue from.
  - **Output tools end the run.** Pass an `outputTool()` as `output`: once the model calls it with input that passes the schema, the run ends `done` with the validated answer as `result.output`. A call that fails the schema spends one model call.
  - **`runOrThrow()` and `continueRun()`.** `runOrThrow(run)` returns a `done` result and throws a `RunStoppedError`, carrying the result and its context, for any other. `RunStoppedError.isInstance()` recognises it. `continueRun(context, options)` goes on from a stored context.
  - **Aborts leave a well-formed transcript.** `run.abort()` or the `signal` option stops the run. Every tool call keeps a result, calls that hadn't started get an error result, and the last message is an assistant message with `stopReason: "aborted"`.
  - **One closed set of events.** Iterating a run streams its events from the first one: `run_start`, the step and model-call events, the text, reasoning and tool-input deltas, the tool-call events, `retry`, `warning`, `error`, `abort`, `agent_settled` and `run_end`. `AGENT_EVENT_TYPES` lists every type, and a run emits no other.
  - **Errors you can recognise by code.** `SdkError` gains the codes `invalid_run_options`, `invalid_model_stream`, `run_stopped` and `unexpected_model_call`; `UnexpectedModelCallError` is now an `SdkError`. In the gateway, `StreamContractError` and `ModelRequestsDisabledError` are now `GatewayError`s, with the codes `stream_contract` and `model_requests_disabled`, so `isGatewayError()` returns true for them. The gateway also exports `addCost()`, which adds two costs by the rule a retried call's cost already follows.
  - **`ScriptedModel.assertComplete()` catches over-runs.** It now also throws when the model was called after its last scripted step. Behind `createModel()`, a run reports such a call as an `error` result, not a throw, so this check is what fails the test.

### Patch Changes

- Updated dependencies [1adde94]
  - @buildanagent/gateway@0.1.0-alpha.3

## 0.1.0-alpha.2

### Minor Changes

- 2d6d028: Define your agent's tools with `defineTool()`, `outputTool()` and `clarificationTool()`. This release only defines and checks tools: the loop that calls the model and runs them comes in a later release, and the rules below apply to every call it makes. A tool's input schema is either a Standard Schema that can describe itself as JSON Schema, such as a Zod 4.2 schema, or raw JSON Schema, draft 2020-12 or draft 7. `defineTool()` compiles the schema when you call it, so a broken tool throws at once.
  
  - **Validation and repair.** Each call's arguments are coerced by three listed rules, such as `"42"` to `42` for an integer field, and then validated. An optional `repair` hook gets one chance to fix invalid input.
  - **Errors the model can fix.** An unknown tool, invalid input or a throwing `execute` becomes an error result, never an exception. The model reads the failing JSON Pointer paths, the arguments it sent and an instruction not to substitute invented data. `formatError` replaces that text, and `redactErrors: true` keeps a thrown message out of the model's view and in `details`.
  - **Calls that never run.** No call runs from a response that stopped at the output limit, ended in an error or was aborted, and no call starts once the run is cancelled. Each such call gets an error result instead; after a cut-off response, the model is asked to send the call again.
  - **Write outcomes.** A tool that changes the world declares `effect: { kind: "write" }` and may return an `outcome`. The model reads the outcome's sentence and fields first, and every kind except `applied` marks the result as an error.
  - **`SdkError` for mistakes in your code.** The SDK throws `SdkError`, with a typed `code`, for a bad tool definition, a malformed tool result or an invalid outcome. `isSdkError()` recognises it.
  
  The SDK now needs Node 22.19 or later, the oldest release its validator, pi-schema 1.5.2, supports.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.2

## 0.1.0-alpha.1

### Minor Changes

- ee97e50: Breaking Changes: a reply whose usage the provider never reported now costs `null`, not $0, and a `ScriptedModel` script without `usage` now reports no usage. To keep a known zero in a test, pass `usage: {}`. In a budget, handle `cost.total === null`. Retries now wait as long as the provider asks, and stop when it asks for more than 60 seconds.
  
  - **Unreported usage costs `null`, not $0.** A reply that ends without usage now has `usage.unreported: true` and a cost of `{ total: null, basis: "unknown" }`. Common cases are a request whose connection fails before any response, an OpenAI-compatible stream without its usage chunk, and an Anthropic stream that never reports its final `output_tokens` after content began. Before, these were priced as a known $0, which a budget would count as free. `unreportedUsage()` builds such a record for an adapter you write. A provider-billed total still wins, and an HTTP error response still counts as zero tokens.
  - **Retries honour `retry-after`.** Both adapters read `retry-after` (seconds or an HTTP date) and `retry-after-ms` from a failed response and put the hint on `error.retryAfterMs`. `createModel()` waits for the longer of its backoff and the hint, capped at 60 seconds. A hint over 60 seconds ends the call with the `retryable` error and no `retry` event, so you can wait and call again. `quota`, `overflow` and `fatal` errors are still never retried.
  - **`ScriptedModel` scripts without `usage` report none.** Such a response's usage is now `unreported`, so it is priced as unknown. Pass `usage: {}` to script a response that reports zero tokens.

### Patch Changes

- Updated dependencies [ee97e50]
  - @buildanagent/gateway@0.1.0-alpha.1

## 0.1.0-alpha.0

### Minor Changes

- First public release, holding the testing export; the agent loop comes in a later release.
  
  - **`ScriptedModel`.** Plays back scripted responses, one per model call, and fails a test whose calls drift from the script: a call past the last step throws `UnexpectedModelCallError`, and `assertComplete()` throws if a step was never used.
  - **Deterministic helpers.** `fixedClock()` and `sequentialIds()` give the same clock readings and ids on every run.

### Patch Changes

- Updated dependencies
  - @buildanagent/gateway@0.1.0-alpha.0
