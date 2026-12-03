# Gateway error codes

Every code that @buildanagent/gateway sets on a GatewayError: what happened, why and how to fix it.

`@buildanagent/gateway` throws a `GatewayError` and sets `code` to one of these 9 values. Read `error.code` to tell the causes apart, and test for the class with `isGatewayError()`, which also works across two copies of the package. The [table of all error codes](https://docs.buildanagent.fyi/reference/error-codes.md) lists every package.

## `missing_api_key`

**What happened.** An adapter factory refused your provider config before it made any request.

**Why.** `ProviderConfig.apiKey` is missing, not a string, or empty after trimming. The gateway never reads a key from the environment, so it has no fallback.

**Fix.** Read the key yourself, for example from `process.env`, and pass it as `apiKey`. A test that never reaches a provider can pass any non-empty string with a mock transport.

## `missing_caps`

**What happened.** `createModel()` refused a model id.

**Why.** The model is not in the price catalog, and the adapter has no default capabilities to fall back on, so the gateway cannot tell what the model supports.

**Fix.** Check the spelling of the id first, because a typo has the same effect. Then use an id the catalog lists, or pass your own `catalog` to `createModel()` with an entry for the model.

## `invalid_options`

**What happened.** The gateway refused an option you passed.

**Why.** Three things throw this code:

- `createModel()` got something that is not an adapter object, such as a bare model id, or a retry setting that is not a non-negative integer.
- A tool-name rule is malformed: its length limit is not an integer above 9, its characters are not a plain character class or leave out `_`, `0-9` or `a-f`, or a range joins unlike characters.
- A mock was set up wrongly: `mockTransport()` got an unknown wire API, or `startMockServer()` was asked to bind to an address that is not loopback.

**Fix.** Read the message, which names the function and the field. Pass an adapter object such as `anthropic({ apiKey })`, correct the rule or the setting, or bind the mock server to `127.0.0.1`, another `127.0.0.0/8` address or `::1`.

## `invalid_catalog`

**What happened.** The gateway refused a price catalog.

**Why.** The catalog does not match its schema. The message names the field and the problem. Examples are a negative price, a URL that is not `https`, a date that is not `YYYY-MM-DD`, tiers out of ascending order, a last tier with a limit, and one model listed twice.

**Fix.** Fix the field the message names. The check runs on a catalog passed to `createModel()` as well as on a JSON file, so a typed object can fail it too.

## `invalid_tool_name`

**What happened.** The gateway refused a tool name.

**Why.** The name breaks the canonical rule: 1 to 64 characters, each from `A-Z`, `a-z`, `0-9`, `_` or `-`. A space, a dot or a name over 64 characters fails.

**Fix.** Rename the tool to fit the rule. The message shows the name and its length.

## `invalid_message`

**What happened.** `createModel()` refused a transcript before it sent anything, so nothing was billed.

**Why.** A message has a role other than `user`, `assistant` or `tool`. A `system` message cast into the transcript is the usual cause, because a transcript has no system role.

**Fix.** Put system text in `ModelContext.system`. Remove any other message whose role the transcript does not have.

## `unexpected_request`

**What happened.** A mock transport or the mock server got a request that its script did not expect.

**Why.** Three checks throw it. The request went to another path than the one the mock serves. The script has no response left, because the code under test made more model calls than the script lists. Or the mock server's transport got a URL on another origin. Each message names only what differed: the expected path and the URL, the request number and the script's length, or the URL and the origin. The mock server also answers a bad request with a 400 whose error type is `unexpected_request`.

**Fix.** Add the missing response to the script, or fix the code under test so it makes the calls you meant. Point the request at the mock's own path and origin.

## `stream_contract`

**What happened.** `assertStreamContract()` found an event that breaks the stream rule, and threw a `StreamContractError`.

**Why.** A stream must open with `start` once, take each content index from `start` through `delta` events to `end` with one kind per index, and close with exactly one `done` or `error` event. A retry is allowed only before any output. The message gives the event's position.

**Fix.** Fix the adapter or test model that produced the stream. Read `position` on the error to find the first event that broke the rule.

## `model_requests_disabled`

**What happened.** An adapter refused to send a real request, and threw a `ModelRequestsDisabledError`.

**Why.** Real requests are off for the process, because `allowModelRequests(false)` ran, and the transport is not a mock. The gateway's shared test setup turns them off, so a test cannot reach a provider by accident.

**Fix.** Give the test a mock transport or a `ScriptedModel`. Do not turn requests back on in a test. See [keep tests offline](../../testing/offline.md).

Next, see [the SDK error codes](sdk.md).
