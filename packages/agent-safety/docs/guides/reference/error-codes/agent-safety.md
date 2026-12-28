# Agent safety error codes

Every code that @buildanagent/agent-safety sets on a SafetyError: what happened, why and how to fix it.

`@buildanagent/agent-safety` throws a `SafetyError` and sets `code` to one of these 18 values. Read `error.code` to tell the causes apart, and test for the class with `isSafetyError()`, which also works across two copies of the package. The [table of all error codes](https://docs.buildanagent.fyi/reference/error-codes.md) lists every package.

## `invalid_outcome`

**What happened.** A write outcome was refused when it was built, before anything was recorded.

**Why.** The outcome breaks a rule:

- Its `reason` is not upper snake case of 63 characters or fewer, or its `operation` starts or ends with a space.
- A text field is blank.
- The kind is unknown.
- A kind lists effects it cannot have.
- `retry` is a value the kind does not allow, such as `same_key` with no `effectKey`.

**Fix.** Read the message, which names the field and the kind. Give `reason` a value such as `PAYMENT_DECLINED`, and give each text field real content. A failed write is an outcome you build with the right kind, never a thrown error.

## `invalid_input`

**What happened.** The package could not hash a tool input or write a receipt's value as JSON, or a tool's context failed its schema.

**Why.** Two things throw this code:

- The input, or a value you pass to `signReceipt()`, has no canonical JSON form. It holds `undefined`, `NaN` or an infinity, a hole in a sparse array, or a value that refers back to an object containing it. Or it holds a type JSON cannot carry, such as a `Date` or a class instance. A tool input with a lone surrogate has no such form either. In a value that you pass to `signReceipt()`, U+FFFD replaces the surrogate instead.
- A tool's context fails its `contextSchema` in the AI SDK adapter.

**Fix.** For a value without a JSON form, the message gives the path of the bad value. Convert it to plain JSON, for example `date.toISOString()`, or drop it. For a context failure, pass a context the schema accepts; the schema's issues are on `cause`.

## `invalid_key_ring`

**What happened.** A signer or key store refused its keys.

**Why.** The message says what is wrong and never holds a key's bytes. These are the causes:

- A key id is not 1 to 64 letters, digits, `.`, `_`, `:` or `-` starting with a letter or digit.
- A secret key is shorter than 32 bytes, or the ring holds no key.
- `current` names a key that the ring lacks.
- A stored key file is not valid JSON, has no string `current`, or holds a key that is not unpadded base64url.
- An Ed25519 public key is not 32 bytes, is not a point on the curve, or is so weak that anyone can sign for it.
- An Ed25519 private key is not in PKCS#8 form, or belongs to another public key.

**Fix.** Generate each secret key from at least 32 random bytes, give it a short plain id, and set `current` to one of the ids. Export an Ed25519 private key as `pkcs8` and its public key as `raw`.

## `invalid_pending`

**What happened.** A pending request could not be signed.

**Why.** `signPending()` refuses a request that breaks one of these rules:

- `id`, `callId` and `tool` must each be a non-empty, well-formed string, and an optional field such as `policyVersion` must not be blank.
- `kind` must be `approval`, `clarification` or `handoff`.
- A handoff needs `handoff`, and takes no `question`, `reason` or `card`. No other kind takes `handoff`.
- A handoff's `site` and `externalUrl` must be `https` addresses without a wildcard in the host name, and `site` takes no path.
- A handoff's addresses take no user name, password, space or hidden character, `externalUrl` takes at most 2,048 characters in its coded form, and `handoff` takes no other field.
- A handoff's `obstacle` must be a short name such as `login`, and its `partition` must be `public` or `auth`.
- The `now` option must return a valid time.
- The signer must not use Ed25519, which `signedToolApproval()` refuses too. Every signer also refuses to sign something that is not bytes.

**Fix.** Give each field the value its type needs. The message names the field, and never repeats an address. Sign with a signer that holds a secret key, such as `hmacSigner()`, because approvals refuse Ed25519 keys.

## `invalid_card`

**What happened.** An approval card, or the source it was checked against, was refused, so nothing was signed.

**Why.** `buildCanonicalApprovalCard()` takes a closed set of fields, and `signPending()` takes only a card the builder would have made. One of these rules broke:

- The object has a key outside the set, a symbol, a getter or an inherited property. `codedTargetUrl` counts as outside the set, because the builder makes it.
- A field is not a non-empty string, or `warnings` is not a plain list of them.
- `action` or `merchantOrTarget` is missing.
- `warnings` holds more than 10.
- A field or a warning is longer than 200 characters, or `targetUrl` or its coded form is longer than 2,048. Each Unicode code point counts as one character.
- `amount` is not plain decimal text such as `49.99`, `currency` is not three capital letters, or one of the two is there without the other.
- `targetUrl` is not a full `http` or `https` address, or it holds a user name or password.
- `artifactSha256` is not 64 lowercase hex digits.
- The source you gave `assertCardMatchesSource()` lacks a value, or has one in another form or a blank warning. The message then starts with "the card's source".

**Fix.** Read the message, which names the field. For a blank warning, check how your app reads the page, because it may have missed the text. Fill the card from the call itself, and pass `signPending()` the card exactly as the builder returned it.

## `unsafe_card_text`

**What happened.** A card's text was refused, so nothing was signed.

**Why.** The text holds a character that can hide or reorder what a person reads: a bidi control, a control character, a line break, a lone surrogate, an invisible character or one that draws as blank space. The message gives the field and the character's code point, such as `U+202E`. U+200C and U+200D are accepted only where Persian, Indian and similar spellings need them. Inside an emoji sequence that Unicode 17 lists, every character of the sequence is accepted.

**Fix.** Find where the text came from, because these characters are a common sign of spoofing. Refuse the call, or fill the field from a source you trust. Don't strip the character and carry on: the person would then approve text that differs from what the call sends.

## `unsafe_card_padding`

**What happened.** A card's text was refused, so nothing was signed.

**Why.** The text starts or ends with a space, or holds two spaces in a row. Such padding can push the real amount or address off the screen. Every Unicode space counts, such as the no-break space U+00A0. The message names the field.

**Fix.** Find where the text came from. When the extra spaces are part of an honest name, tidy the value where your app reads it, so that the card and the call use the same text.

## `card_source_mismatch`

**What happened.** `assertCardMatchesSource()` refused a card, because it says something else than its source.

**Why.** The card lacks a warning that the source gives, or shows another amount or currency. The message names the missing warnings, the first ten in their own words, and gives both prices when they differ. Hidden characters appear as escapes, such as `\u{202E}`.

**Fix.** Read the source again and build the card from what it says now. Copy each warning with its punctuation. If no card can hold a warning, because it is over 200 characters, holds a character that a card refuses, or is one of more than 10 different warnings, let a person make the purchase without the agent.

## `invalid_plan`

**What happened.** A plan could not be signed, shown or run.

**Why.** The message names the step or field. These are the causes:

- The steps are not an array, or fail `lintPlan()`, for example because they are out of order.
- A step lacks an id, tool or summary, has a class other than `compensable`, `pivot` or `retryable`, or sets a `businessKey` that is empty.
- A state read is not an array of `{ source, key, value }`, or one has a blank or malformed source or key, or two repeat a source and key.
- `expiresInMs` is under 1 or not finite, or `now()` plus `expiresInMs` is not a valid time.
- The plan's id from `generateId` is blank or malformed.
- `signPlan()` or `runPlan()` got an Ed25519 signer. Approvals need a secret key.
- A plan ledger's step index is not a whole number from 0 to 2147483647.
- `runPlan()` got a different number of steps than the plan signs, or a step that differs in id, tool, class or business key.
- A step's business key starts with `buildanagent.plan-compensation:`, which compensations use.
- A compensable step lacks `compensate`, a pivot or retryable step has `compensate` or `reconcileCompensation`, or a stored decision names a step the plan lacks.

**Fix.** Run `lintPlan()` on the steps and fix what it reports. Pass `runPlan()` the same steps you signed, give `compensate` and `reconcileCompensation` only to compensable steps, and keep a business key off the compensation prefix.

## `invalid_lease`

**What happened.** A capability lease could not be signed.

**Why.** The message names the field. These are the causes:

- `scope` names no tool or no host, or holds a field the lease doesn't have.
- A tool name holds a `*`.
- A host holds a `*` other than a leading `*.`, a scheme, a path or a port that doesn't exist, as in `shop.example:99999`.
- `allowedMethods`, `maxUnitPriceUsd` or `maxDailyOps` is left out. Each must hold a limit or `"unlimited"`.
- `allowedMethods` is empty or names something that is not an HTTP method, such as `PO ST`.
- `maxUnitPriceUsd` is negative or not finite, or `maxDailyOps` is not a whole number of at least 1.
- `expiresAt` is not a UTC timestamp such as `2027-01-31T00:00:00.000Z`, or it has passed.
- `policyVersion` is empty, or the id from `generateId` is not 1 to 64 letters, digits, `.`, `_`, `:` or `-`.

**Fix.** Correct the field. Write `"unlimited"` for a limit you don't want. Name each tool in full, and write a host as `www.shop.example` or `*.shop.example`.

## `invalid_receipt`

**What happened.** A receipt could not be signed.

**Why.** The message names the field. These are the causes:

- A field is missing, has the wrong form, or is one that a receipt doesn't have. `userId` and `previousReceiptHash` must always be there.
- The seven steps are not `goal`, `policy`, `evidence`, `check`, `approval`, `effect` and `reply`, once each and in this order.
- The steps between `goal` and `reply` don't name the same calls in the same order, name one call twice, or name none.
- A picture holds its data. A receipt takes its `mediaType` and `sha256` only.
- A list of messages, checks or answers, or a `commandPrefix`, is empty.
- An approval holds a `commandPrefix` without `heldFor`, or a refusal holds either.
- A time is not a UTC timestamp such as `2026-12-27T10:00:00.000Z`, or the `now` option returns no valid time.
- The signer's `algorithm` is not `"Ed25519"`, or its key id or signature is blank.

**Fix.** Correct the field. Write `{ status: "none" }` for a step that didn't happen or a user you have no id for, and `null` for the hash before the first receipt. Sign with `ed25519Signer()`.

## `invalid_byok_config`

**What happened.** A model provider's configuration was refused before any request.

**Why.** The message names the provider or guard. These are the causes:

- An `apiKey` is missing, empty, or has surrounding whitespace or a control character.
- A `baseURL` is empty, relative, not `https` (`http` passes only on a loopback host), carries a user name, query or fragment, or points at Vercel AI Gateway.
- A Cloudflare AI Gateway `baseURL` has a path that does not start `/v1/{account}/{gateway}/{provider}` for the provider you asked `explicitProvider()` for, because it names another provider or none.
- A `gatewayToken` is not printable ASCII, or comes with a base URL that is not one Cloudflare AI Gateway, `/v1/{account}/{gateway}`.
- `egressGuard` has no credential, a header other than `authorization` or `x-api-key`, or an empty value.
- `explicitProvider()` was asked for a provider other than `anthropic` or `openai`.

**Fix.** Pass the user's own key as `apiKey`, and an absolute `https` base URL. Match the provider in a Cloudflare gateway path to the provider you build, and give a `gatewayToken` only with a base URL that names one gateway. See [the own-key guard](../../agent-safety/own-key.md).

## `egress_refused`

**What happened.** The guard stopped a model request before it left.

**Why.** The request would go somewhere or carry something other than the configured key. It lacks the credential header, its header differs from the key, or it holds a second credential header. Its URL is outside the base URL. Or a WebSocket uses a subprotocol other than `realtime`, a scheme other than `wss` or `ws`, or no WebSocket implementation exists.

**Fix.** Send the request to the configured base URL with only the configured credential. If you build the request yourself, remove extra headers. The message says which check failed.

## `default_provider`

**What happened.** Code asked for a model by string id, and the guard refused.

**Why.** A string id such as `"openai/gpt-5"` goes through the AI SDK's default provider, which can use a credential nobody configured. After `assertNoDefaultProvider()` runs, every string id throws this code. The function itself throws it when another default provider is already set on `globalThis.AI_SDK_DEFAULT_PROVIDER`.

**Fix.** Build the model with `explicitProvider()` and pass that, never a string id. If another default provider is set, remove it first.

## `invalid_effect`

**What happened.** A guarded write's scope, business key or options were refused.

**Why.** These are the causes:

- An effect scope is not an object or has a blank field.
- A business key is blank.
- The options are wrong: a blank `operation`, an unknown `dedupe`, `dedupe: "reconcile"` with no `reconcile` hook, `dedupe: "unknown_only"` with one, or a `leaseMs` that is not a positive integer.

**Fix.** Fix the field the message names. A write that dedupes by `reconcile` needs the hook, and one that dedupes by `unknown_only` must not have it.

## `invalid_budget`

**What happened.** A cost guard refused its cap before it wrapped any model.

**Why.** `capUsd` is not a finite number of dollars of 0 or more, or `maxOutputTokens` is not a positive integer.

**Fix.** Pass `capUsd` as a number such as `5`, not a string, and `maxOutputTokens` as a whole number above 0.

## `budget_exceeded`

**What happened.** The cost guard refused a model call before it was sent, so the call cost nothing.

**Why.** What the run or session has already spent, plus calls in flight, plus the new call's projected worst-case cost, would pass the USD cap. The projection prices the prompt and the largest output the call may produce, which is `maxOutputTokens` or the model's catalog limit.

**Fix.** Raise the cap, shorten the prompt, or lower `maxOutputTokens` so the projection fits. The error is a `BudgetExceeded`, which `budgetRefusal()` finds even inside a retry error. See [the cost cap](../../agent-safety/cost-cap.md).

## `unknown_price`

**What happened.** The cost guard refused a model call because it could not tell what the call would cost.

**Why.** The guard fails closed when the price is unknown. The model has no catalog price, or none at this many input tokens. An earlier call reported no usage. The request holds a file whose size is unknown. Or the spend store returned something other than a number of dollars.

**Fix.** Add the model to the catalog, report usage for each call, give the guard a `fileSize` for files, or fix the spend store, as the message says. See [the cost cap](../../agent-safety/cost-cap.md).

Next, see [the agent-safety API reference](https://docs.buildanagent.fyi/reference/agent-safety.md).
