# @buildanagent/cli

## 0.1.0-alpha.74

### Patch Changes

- Updated dependencies [6c544b2]
  - @buildanagent/harness@0.1.0-alpha.74
  - @buildanagent/gateway@0.1.0-alpha.74
  - @buildanagent/protocol@0.1.0-alpha.74
  - @buildanagent/sdk@0.1.0-alpha.74

## 0.1.0-alpha.73

### Patch Changes

- Updated dependencies [70e2415]
  - @buildanagent/sdk@0.1.0-alpha.73
  - @buildanagent/harness@0.1.0-alpha.73
  - @buildanagent/protocol@0.1.0-alpha.73
  - @buildanagent/gateway@0.1.0-alpha.73

## 0.1.0-alpha.72

### Patch Changes

- Updated dependencies [efd7093]
  - @buildanagent/harness@0.1.0-alpha.72
  - @buildanagent/gateway@0.1.0-alpha.72
  - @buildanagent/protocol@0.1.0-alpha.72
  - @buildanagent/sdk@0.1.0-alpha.72

## 0.1.0-alpha.71

### Patch Changes

- Updated dependencies [a1979cb]
  - @buildanagent/harness@0.1.0-alpha.71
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
  - @buildanagent/harness@0.1.0-alpha.70
  - @buildanagent/protocol@0.1.0-alpha.70
  - @buildanagent/gateway@0.1.0-alpha.70

## 0.1.0-alpha.69

### Patch Changes

- Updated dependencies [e6a38eb]
- Updated dependencies [e6a38eb]
- Updated dependencies [e6a38eb]
  - @buildanagent/harness@0.1.0-alpha.69
  - @buildanagent/protocol@0.1.0-alpha.69
  - @buildanagent/sdk@0.1.0-alpha.69
  - @buildanagent/gateway@0.1.0-alpha.69

## 0.1.0-alpha.68

### Patch Changes

- Updated dependencies [7b9f698]
  - @buildanagent/harness@0.1.0-alpha.68
  - @buildanagent/gateway@0.1.0-alpha.68
  - @buildanagent/protocol@0.1.0-alpha.68
  - @buildanagent/sdk@0.1.0-alpha.68

## 0.1.0-alpha.67

### Patch Changes

- Updated dependencies [8a938a6]
- Updated dependencies [8a938a6]
- Updated dependencies [8a938a6]
- Updated dependencies [8a938a6]
- Updated dependencies [8a938a6]
- Updated dependencies [8a938a6]
- Updated dependencies [8a938a6]
- Updated dependencies [8a938a6]
- Updated dependencies [8a938a6]
  - @buildanagent/harness@0.1.0-alpha.67
  - @buildanagent/sdk@0.1.0-alpha.67
  - @buildanagent/protocol@0.1.0-alpha.67
  - @buildanagent/gateway@0.1.0-alpha.67

## 0.1.0-alpha.66

### Patch Changes

- Updated dependencies [d16b687]
  - @buildanagent/harness@0.1.0-alpha.66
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

- 0d6cc48: `buildanagent resume` reports a stored question that you leave unanswered as `[clarification_requested]`. It said `[awaiting_approval]`, although nothing waited for an approval.
- Updated dependencies [0d6cc48]
- Updated dependencies [0d6cc48]
- Updated dependencies [0d6cc48]
  - @buildanagent/harness@0.1.0-alpha.65
  - @buildanagent/protocol@0.1.0-alpha.65
  - @buildanagent/sdk@0.1.0-alpha.65
  - @buildanagent/gateway@0.1.0-alpha.65

## 0.1.0-alpha.64

### Patch Changes

- Updated dependencies [23d171d]
  - @buildanagent/harness@0.1.0-alpha.64
  - @buildanagent/gateway@0.1.0-alpha.64
  - @buildanagent/protocol@0.1.0-alpha.64
  - @buildanagent/sdk@0.1.0-alpha.64

## 0.1.0-alpha.63

### Patch Changes

- Updated dependencies [9468ea2]
- Updated dependencies [9468ea2]
  - @buildanagent/sdk@0.1.0-alpha.63
  - @buildanagent/harness@0.1.0-alpha.63
  - @buildanagent/protocol@0.1.0-alpha.63
  - @buildanagent/gateway@0.1.0-alpha.63

## 0.1.0-alpha.62

### Patch Changes

- Updated dependencies [6a46cce]
- Updated dependencies [6a46cce]
  - @buildanagent/sdk@0.1.0-alpha.62
  - @buildanagent/harness@0.1.0-alpha.62
  - @buildanagent/protocol@0.1.0-alpha.62
  - @buildanagent/gateway@0.1.0-alpha.62

## 0.1.0-alpha.61

### Patch Changes

- Updated dependencies [ec26ce6]
- Updated dependencies [ec26ce6]
  - @buildanagent/harness@0.1.0-alpha.61
  - @buildanagent/protocol@0.1.0-alpha.61
  - @buildanagent/gateway@0.1.0-alpha.61
  - @buildanagent/sdk@0.1.0-alpha.61

## 0.1.0-alpha.60

### Patch Changes

- Updated dependencies [dea9bce]
  - @buildanagent/harness@0.1.0-alpha.60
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
  - @buildanagent/sdk@0.1.0-alpha.59
  - @buildanagent/protocol@0.1.0-alpha.59
  - @buildanagent/harness@0.1.0-alpha.59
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
  - @buildanagent/sdk@0.1.0-alpha.58
  - @buildanagent/protocol@0.1.0-alpha.58
  - @buildanagent/harness@0.1.0-alpha.58
  - @buildanagent/gateway@0.1.0-alpha.58

## 0.1.0-alpha.57

### Patch Changes

- Updated dependencies [750295e]
  - @buildanagent/sdk@0.1.0-alpha.57
  - @buildanagent/harness@0.1.0-alpha.57
  - @buildanagent/protocol@0.1.0-alpha.57
  - @buildanagent/gateway@0.1.0-alpha.57

## 0.1.0-alpha.56

### Patch Changes

- Updated dependencies [9405def]
  - @buildanagent/sdk@0.1.0-alpha.56
  - @buildanagent/harness@0.1.0-alpha.56
  - @buildanagent/protocol@0.1.0-alpha.56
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
  - @buildanagent/sdk@0.1.0-alpha.55
  - @buildanagent/protocol@0.1.0-alpha.55
  - @buildanagent/harness@0.1.0-alpha.55
  - @buildanagent/gateway@0.1.0-alpha.55

## 0.1.0-alpha.54

### Patch Changes

- Updated dependencies [a532a54]
  - @buildanagent/harness@0.1.0-alpha.54
  - @buildanagent/sdk@0.1.0-alpha.54
  - @buildanagent/protocol@0.1.0-alpha.54
  - @buildanagent/gateway@0.1.0-alpha.54

## 0.1.0-alpha.53

### Patch Changes

- 7d10331: Ship each package's guides inside the package, so a coding agent can read the docs of the installed version from `node_modules`. Each tarball gains a `docs/` folder: `docs/INDEX.md` names the package and version and lists the guides, `docs/guides/` holds the docs site's pages for the package as Markdown, and `docs/agents-snippet.md` holds a short `AGENTS.md` snippet for your repository. `llms.txt` now links the index, the snippet and the guides. No API changes.
- Updated dependencies [7d10331]
  - @buildanagent/gateway@0.1.0-alpha.53
  - @buildanagent/sdk@0.1.0-alpha.53
  - @buildanagent/protocol@0.1.0-alpha.53
  - @buildanagent/harness@0.1.0-alpha.53

## 0.1.0-alpha.52

### Patch Changes

- Updated dependencies [7d39762]
  - @buildanagent/gateway@0.1.0-alpha.52
  - @buildanagent/harness@0.1.0-alpha.52
  - @buildanagent/protocol@0.1.0-alpha.52
  - @buildanagent/sdk@0.1.0-alpha.52

## 0.1.0-alpha.51

### Patch Changes

- Updated dependencies [a87a043]
  - @buildanagent/harness@0.1.0-alpha.51
  - @buildanagent/gateway@0.1.0-alpha.51
  - @buildanagent/protocol@0.1.0-alpha.51
  - @buildanagent/sdk@0.1.0-alpha.51

## 0.1.0-alpha.50

### Patch Changes

- Updated dependencies [6d9d1c2]
  - @buildanagent/sdk@0.1.0-alpha.50
  - @buildanagent/harness@0.1.0-alpha.50
  - @buildanagent/protocol@0.1.0-alpha.50
  - @buildanagent/gateway@0.1.0-alpha.50

## 0.1.0-alpha.49

### Patch Changes

- 5115c8a: Breaking Changes: `HarnessEvent` gains an `answer_refused` member, `{ type: "answer_refused"; requestId: string; error: RpcError }`. A `switch` over a harness event's `type` that must stay exhaustive needs an `answer_refused` case. A server sends the event only to a connection that a host has bound to a user, so a server that binds no identity never sends it.
  
  A host can now bind a connection to a user, so the dispatcher checks `Resolution.by` instead of passing it on as the client sent it. Pass `identity: { userId }` to `stdioTransport()`, `webSocketTransport()`, `inProcessTransport()` or `Dispatcher.connect()`. The new `ConnectionIdentity` and `InProcessOptions` types describe it. On a bound connection, three rules apply:
  
  - An approval or clarification answer whose `by` names another user writes nothing. The connection gets an `answer_refused` event that carries the new `ErrorCodes.IdentityMismatch` (-32004), and it is asked again.
  - An answer without `by` is written with `by` set to the bound user.
  - A connection bound to a user other than the dispatcher's `userId` gets `IdentityMismatch` for every command, `initialize` included, and changes nothing.
  
  Another user's session id is still answered as a missing session, with `InvalidParams`. An identity whose `userId` is not a non-empty string throws `invalid_transport_options`. A connection with no identity behaves as before. `buildanagent rpc` still binds no identity, and its help text now says how a program gets `by` checked.
- Updated dependencies [5115c8a]
  - @buildanagent/protocol@0.1.0-alpha.49
  - @buildanagent/harness@0.1.0-alpha.49
  - @buildanagent/gateway@0.1.0-alpha.49
  - @buildanagent/sdk@0.1.0-alpha.49

## 0.1.0-alpha.48

### Patch Changes

- Updated dependencies [297a8a7]
  - @buildanagent/harness@0.1.0-alpha.48
  - @buildanagent/gateway@0.1.0-alpha.48
  - @buildanagent/protocol@0.1.0-alpha.48
  - @buildanagent/sdk@0.1.0-alpha.48

## 0.1.0-alpha.47

### Patch Changes

- Updated dependencies [59aae26]
  - @buildanagent/harness@0.1.0-alpha.47
  - @buildanagent/gateway@0.1.0-alpha.47
  - @buildanagent/protocol@0.1.0-alpha.47
  - @buildanagent/sdk@0.1.0-alpha.47

## 0.1.0-alpha.46

### Patch Changes

- 5c332ee: Stamp the harness's real version into each session header and `initialize` answer. `createHarness()` now defaults `harnessVersion` to the new `HARNESS_VERSION` export, not `0.0.0`. `buildanagent rpc` therefore reports the installed version in `serverInfo.version`.
- Updated dependencies [5c332ee]
  - @buildanagent/harness@0.1.0-alpha.46
  - @buildanagent/gateway@0.1.0-alpha.46
  - @buildanagent/protocol@0.1.0-alpha.46
  - @buildanagent/sdk@0.1.0-alpha.46

## 0.1.0-alpha.45

### Patch Changes

- Updated dependencies [a23a098]
  - @buildanagent/harness@0.1.0-alpha.45
  - @buildanagent/gateway@0.1.0-alpha.45
  - @buildanagent/protocol@0.1.0-alpha.45
  - @buildanagent/sdk@0.1.0-alpha.45

## 0.1.0-alpha.44

### Patch Changes

- Updated dependencies [0e70e6a]
  - @buildanagent/harness@0.1.0-alpha.44
  - @buildanagent/gateway@0.1.0-alpha.44
  - @buildanagent/protocol@0.1.0-alpha.44
  - @buildanagent/sdk@0.1.0-alpha.44

## 0.1.0-alpha.43

### Patch Changes

- @buildanagent/harness@0.1.0-alpha.43
  - @buildanagent/sdk@0.1.0-alpha.43
  - @buildanagent/gateway@0.1.0-alpha.43
  - @buildanagent/protocol@0.1.0-alpha.43

## 0.1.0-alpha.42

### Patch Changes

- Updated dependencies [fb7b198]
  - @buildanagent/harness@0.1.0-alpha.42
  - @buildanagent/gateway@0.1.0-alpha.42
  - @buildanagent/protocol@0.1.0-alpha.42
  - @buildanagent/sdk@0.1.0-alpha.42

## 0.1.0-alpha.41

### Patch Changes

- 87faee6: Link the protocol's and the CLI's reference index pages to their quick starts
- Updated dependencies [87faee6]
  - @buildanagent/protocol@0.1.0-alpha.41
  - @buildanagent/harness@0.1.0-alpha.41
  - @buildanagent/gateway@0.1.0-alpha.41
  - @buildanagent/sdk@0.1.0-alpha.41

## 0.1.0-alpha.40

### Patch Changes

- Updated dependencies [ff2ff26]
- Updated dependencies [3d843de]
  - @buildanagent/harness@0.1.0-alpha.40
  - @buildanagent/gateway@0.1.0-alpha.40
  - @buildanagent/protocol@0.1.0-alpha.40
  - @buildanagent/sdk@0.1.0-alpha.40

## 0.1.0-alpha.39

### Patch Changes

- Updated dependencies [c2a139a]
  - @buildanagent/harness@0.1.0-alpha.39
  - @buildanagent/gateway@0.1.0-alpha.39
  - @buildanagent/protocol@0.1.0-alpha.39
  - @buildanagent/sdk@0.1.0-alpha.39

## 0.1.0-alpha.38

### Patch Changes

- Updated dependencies [f28951d]
  - @buildanagent/harness@0.1.0-alpha.38
  - @buildanagent/gateway@0.1.0-alpha.38
  - @buildanagent/protocol@0.1.0-alpha.38
  - @buildanagent/sdk@0.1.0-alpha.38

## 0.1.0-alpha.37

### Patch Changes

- Updated dependencies [6fcd051]
  - @buildanagent/harness@0.1.0-alpha.37
  - @buildanagent/gateway@0.1.0-alpha.37
  - @buildanagent/protocol@0.1.0-alpha.37
  - @buildanagent/sdk@0.1.0-alpha.37

## 0.1.0-alpha.36

### Patch Changes

- Updated dependencies [0aa9bda]
  - @buildanagent/harness@0.1.0-alpha.36
  - @buildanagent/gateway@0.1.0-alpha.36
  - @buildanagent/protocol@0.1.0-alpha.36
  - @buildanagent/sdk@0.1.0-alpha.36

## 0.1.0-alpha.35

### Patch Changes

- Updated dependencies [c25b00d]
  - @buildanagent/harness@0.1.0-alpha.35
  - @buildanagent/gateway@0.1.0-alpha.35
  - @buildanagent/protocol@0.1.0-alpha.35
  - @buildanagent/sdk@0.1.0-alpha.35

## 0.1.0-alpha.34

### Patch Changes

- @buildanagent/harness@0.1.0-alpha.34
  - @buildanagent/sdk@0.1.0-alpha.34
  - @buildanagent/gateway@0.1.0-alpha.34
  - @buildanagent/protocol@0.1.0-alpha.34

## 0.1.0-alpha.33

### Patch Changes

- Updated dependencies [eea1862]
  - @buildanagent/harness@0.1.0-alpha.33
  - @buildanagent/gateway@0.1.0-alpha.33
  - @buildanagent/protocol@0.1.0-alpha.33
  - @buildanagent/sdk@0.1.0-alpha.33

## 0.1.0-alpha.32

### Patch Changes

- Updated dependencies [ec8a6e0]
- Updated dependencies [ec8a6e0]
  - @buildanagent/sdk@0.1.0-alpha.32
  - @buildanagent/harness@0.1.0-alpha.32
  - @buildanagent/protocol@0.1.0-alpha.32
  - @buildanagent/gateway@0.1.0-alpha.32

## 0.1.0-alpha.31

### Patch Changes

- Updated dependencies [06f0cc5]
  - @buildanagent/harness@0.1.0-alpha.31
  - @buildanagent/protocol@0.1.0-alpha.31
  - @buildanagent/gateway@0.1.0-alpha.31
  - @buildanagent/sdk@0.1.0-alpha.31

## 0.1.0-alpha.30

### Patch Changes

- Updated dependencies [29c4cec]
  - @buildanagent/harness@0.1.0-alpha.30
  - @buildanagent/gateway@0.1.0-alpha.30
  - @buildanagent/protocol@0.1.0-alpha.30
  - @buildanagent/sdk@0.1.0-alpha.30

## 0.1.0-alpha.29

### Patch Changes

- Updated dependencies [836f8d0]
  - @buildanagent/harness@0.1.0-alpha.29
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
  - @buildanagent/protocol@0.1.0-alpha.28
  - @buildanagent/harness@0.1.0-alpha.28
