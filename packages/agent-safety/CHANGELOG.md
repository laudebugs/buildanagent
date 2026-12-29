# @buildanagent/agent-safety

## 0.1.0-alpha.74

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.74

## 0.1.0-alpha.73

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.73

## 0.1.0-alpha.72

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.72

## 0.1.0-alpha.71

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.71

## 0.1.0-alpha.70

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.70

## 0.1.0-alpha.69

### Minor Changes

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

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.67

## 0.1.0-alpha.66

### Minor Changes

- d16b687: New: `isLoopbackHost(host)` tells whether a host is the computer itself: `localhost`, an address in `127.0.0.0/8` or `[::1]`. `egressGuard()`, `explicitProvider()` and `checkModelRoutes()` already used this rule, and still do.
- d16b687: Fix: known secrets are now removed from addresses in more spellings. The new ones are `+` for a space, escapes in lower case such as `%2f`, and what `encodeURI()`, `URLSearchParams` and `URL` write in a path, a query, a fragment, a user name and a password. So the password in `postgres://app:p%40ss&word%3D1@db.example` is found too. Until now, only what `encodeURIComponent()` writes was found. This changes what `scrubSecrets()` in the harness and `scrubString()` in `@buildanagent/agent-safety/secrets` replace, so your session log can hold `[REDACTED]` where it held a secret before. The harness's `fetch` tool and its Cloudflare and Vercel sandboxes look for these spellings too.
  
  Fix: the same functions now find a secret in lower case in the host of an address, because a URL writes its host so. The secret `SeCrEt123` is found in `https://secret123.shop.example`, and also when that address stands inside the query of another one. Everywhere else, a text in lower case stays, because it can be an ordinary word. The checks that use `secretForms()` don't find this form: the body of an answer that the harness passes into a Cloudflare sandbox and, for a Vercel sandbox, the paths and commands sent into it and the files written to or read from it.
  
  Fix: `scrubString()`, `scrubCutString()`, `scrubValue()` and the harness's `scrubSecrets()` now remove two secrets that overlap in a text together. Before, the end of the second one stayed. Two places still leave it: the body of an answer that the harness passes into a Cloudflare sandbox, and a file that `readFile()` reads from a Vercel sandbox.
- d16b687: New: `@buildanagent/agent-safety/secrets` removes known secrets from text. `scrubString(text, secrets)` replaces each secret with `[REDACTED]`, whether it stands as written, percent-encoded, escaped inside JSON or in base64. `scrubValue(value, secrets)` does the same in every string and key of a plain value. The entry imports nothing and runs anywhere Web Crypto does. The code comes from the harness, which now uses it from here, and `scrubSecrets()` keeps its name and signature.

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.66

## 0.1.0-alpha.65

### Patch Changes

- 0d6cc48: Breaking Changes: the server's requests have a fourth method, `handoff/request`. A client that switches over every method needs a new case. A client that answers it with an error leaves the handoff waiting in the log.
  
  A session can now wait for a handoff, a step that only a person can do, such as signing in at a bank. The turn ends `awaiting_handoff`, and any process answers the request through `Approvals.resolve()` with `{ requestId, report }`, where the report is `finished` or `cancelled`. One report is enough, whatever the quorum policy says, and the person who asked the agent may give it. An answer that doesn't fit throws `approval_refused` before the log holds it.
  
  The new `checkHandoff` option of `createHarness()` and `runCli()` finds out what really happened. Without it, the agent reads that nobody confirmed the step.
  
  The server sends `handoff/request` with the session and the signed request. The answer holds exactly one resolution, and `$/cancelRequest` withdraws the request. `initialize` and the session header list `interactive_handoff_v1`.
  
  `buildanagent chat` and `resume` show the site, what is in the way and the address to open, and take `finished`, `cancelled`, `f` or `c`. Without `--json`, they and `run` print which site waits when nobody answers. When input ends, `chat` and `resume` name every step that still waits, approvals and questions included. They also say when an answer given just before was not used, because its step waits again or its call was cancelled before it ran.
  
  A handoff from `invokeTool()` still gives an error result, because a code call has no turn that could wait. The `approval_wait` span says `finished` or `cancelled`.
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

- 3b8c334: Link the reference to the quick start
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

- be43a99: The AI SDK adapters are now tested against `ai` 7.0.173, `@ai-sdk/anthropic` 4.0.105, `@ai-sdk/openai` 4.0.118 and `@ai-sdk/provider-utils` 5.0.81. The optional peers name exactly those releases, so a project on any other release, such as `ai` 7.0.162, now gets a peer warning.
- @buildanagent/gateway@0.1.0-alpha.34

## 0.1.0-alpha.33

### Patch Changes

- @buildanagent/gateway@0.1.0-alpha.33

## 0.1.0-alpha.32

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
