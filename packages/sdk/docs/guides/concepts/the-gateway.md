# The gateway

The gateway calls a model through one adapter, streams every answer as the same events, retries failed calls, caches prompts and prices each answer.

The gateway makes every model call for your agent, whichever provider answers. It streams one set of events, retries a failed call, caches your prompt and prices each answer. You need this to know what happens between your agent and a provider.

## An adapter reaches each provider

An adapter is an object that talks to one provider, and you make it with your own API key. `createModel()` binds one adapter to one model id, and the result is the model your code calls. The gateway ships two adapters. `anthropic()` speaks Anthropic's Messages API, and `openaiChat()` (shown as `openai-chat`) speaks OpenAI's Chat Completions API and the servers that copy it. A scripted adapter plays answers from memory and sends no request, so a test needs no key.

**Figure: A call goes from your code through the gateway to one adapter.** Your code calls one model, and the gateway passes each call to an adapter. The anthropic and openai-chat adapters reach a provider's API, and a scripted adapter sends no request.

Make a model with the adapter for your provider. Each adapter takes the key you pass it and never reads one from the environment:

**Anthropic**

```ts title="make-model.ts"
/** Binds the Anthropic adapter, made with a key from your secret store, to one model id. */
export function makeModel(apiKey: string): Model {
  return createModel({ adapter: anthropic({ apiKey }), id: "claude-opus-5-5" });
}
```

**OpenAI**

```ts title="make-openai-model.ts"
/** Binds the OpenAI adapter, made with a key from your secret store, to one model id. */
export function makeOpenAiModel(apiKey: string): Model {
  return createModel({ adapter: openaiChat({ apiKey }), id: "gpt-5.4-mini" });
}
```

The gateway streams, retries, caches and prices every call, whichever adapter you pass. An adapter implements one method, `stream()`, and `createModel()` adds `complete()`, retries, caching and pricing around it. The scripted adapter below is that method and nothing more:

```ts title="03-scripted-adapter.ts"
const adapter: ModelAdapter = {
  specificationVersion: "v1",
  api: "scripted",
  provider: "scripted",
  defaultCaps: { contextWindow: 10_000, maxOutputTokens: 1_000, images: false, reasoning: false },
  async *stream(ref): AsyncGenerator<ModelEvent> {
    const block = { type: "text" as const, text: "Refunds take five days." };
    const cost = { total: null, basis: "unknown" as const, currency: "USD" as const };
    const message: AssistantMessage = {
      role: "assistant",
      content: [block],
      model: ref,
      stopReason: "stop",
      usage: unreportedUsage(),
      cost,
    };
    yield { type: "start" };
    yield { type: "text_start", index: 0 };
    yield { type: "text_delta", index: 0, delta: block.text };
    yield { type: "text_end", index: 0, block };
    yield { type: "done", message };
  },
};
const model = createModel({ adapter, id: "scripted-model" });
const answer = await model.complete(context);
```

The SDK's `ScriptedModel` is a scripted adapter that plays the answers you list, one for each call. [Your first agent](../start/first-agent.md) runs a model with the Anthropic adapter.

## Every adapter streams the same events

`model.stream()` yields one event sequence for every adapter: a `start` event, each content block's start, deltas and end, and one terminal event, `done` or `error`. The terminal event carries the finished assistant message. `model.complete()` folds the stream into that message for you.

Two more events can appear. A `retry` event comes after `start` and before any content when the gateway retries a failed call. A `warning` event reports something the call survived, such as an option the provider would reject, and can come anywhere between `start` and the terminal event. [The transcript and the stream](transcript-and-stream.md) states the four rules of the sequence.

This code reads a stream's text as it arrives and keeps the closing message:

```ts title="01-text-stream.ts"
const { model, requests } = scripted("Streams arrive in pieces.");
const context: ModelContext = {
  system: "You are terse.",
  messages: [{ role: "user", content: [{ type: "text", text: "Stream something." }] }],
  tools: [],
};
const deltas: string[] = [];
let answer: AssistantMessage | undefined;
for await (const event of model.stream(context)) {
  if (event.type === "text_delta") deltas.push(event.delta);
  if (event.type === "done" || event.type === "error") answer = event.message;
}
```

## A retry happens only before output

A call that fails before the model has streamed any content is retried twice by default. The first retry waits 2 seconds and the second waits 4. Each wait doubles and never passes 60 seconds. Set `retries` in `createModel()` to change the count, or to 0 to turn retries off.

Four rules keep a retry from doing harm:

1. Once a content event has reached you, the gateway never retries, because a second attempt would replay text you have already seen.
2. Only an error of kind `retryable`, such as a rate limit or an overloaded server, is retried. A `quota`, `overflow` or `fatal` error ends the call at once.
3. When the provider says how long to wait, the gateway waits at least that long, up to the 60-second cap.
4. A provider that asks for more than 60 seconds ends the call at once, with no retry. The error keeps its `retryAfterMs`, so your code can wait that long and call again.

The examples below share a small setup. This is a long system prompt, called `policy`:

```ts title="04-retries-caching.ts"
const policy = Array.from({ length: 400 }, (_, i) => `Refund rule ${i}: refund within 30 days.`).join("\n");
```

This code makes a model over `stub`, a test double for Anthropic's Messages API that answers the HTTP statuses you queue:

```ts title="04-retries-caching.ts"
const stub = anthropicStub();
const adapter = anthropicOver(stub);
const model = createModel({ adapter, id: "claude-sonnet-5-5", sleep: instantly });
```

This helper asks one question with `cacheRetention` set to `"short"`, which the caching section explains:

```ts title="04-retries-caching.ts"
const ask = (model: Model, question: string, system = policy, extra: ModelCallOptions = {}) =>
  model.complete(
    { system, messages: [{ role: "user", content: [{ type: "text", text: question }] }], tools: [] },
    {
      cacheRetention: "short",
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      ...extra,
    },
  );
```

In this code the provider answers HTTP 529 once. The gateway retries, and the caller sees only the answer:

```ts title="04-retries-caching.ts"
stub.failures.push(529);
const first = await ask(model, "How long do refunds take?");
const retries = stub.requests.length - 1;
```

A failed attempt still costs tokens, so the final message's usage and cost add up every attempt.

## One option sets prompt caching

The `cacheRetention` option takes `"none"`, `"short"` or `"long"`. Each adapter maps it to its provider's cache controls, and leaving it out means `"short"`. The Anthropic adapter puts up to three cache breakpoints, on the system prompt, the last tool and the last block of the last user message. `"short"` asks for the 5-minute cache, `"long"` asks for the 1-hour cache and `"none"` sends no breakpoint. OpenAI caches prompts on its own, so the OpenAI-compatible adapter acts on the option only for a model the gateway marks as taking explicit cache breakpoints or extended retention.

The first call with a long system prompt writes the prompt to the cache. The next call with the same prompt reports the tokens it read from the cache:

```ts title="04-retries-caching.ts"
const second = await ask(model, "And for exchanges?");
const cacheRead = second.usage.cacheRead;
```

## Every answer carries its cost

Every assistant message arrives with its usage and its cost. Usage counts four classes of token: `uncachedInput`, `cacheRead`, `cacheWrite`, which is split by lifetime into `5m` and `1h`, and `output`. Reasoning tokens count as output. The cost is in US dollars, in `cost.total`. The gateway multiplies each class by its rate in a price catalog, which lists rates per million tokens, and you can replace the catalog.

The cost's `basis` says where the number came from. `"provider"` means the adapter reported a total that the provider billed. `"catalog"` means the gateway multiplied your usage by the catalog's rates. `"unknown"` means the catalog lacks the model, or the provider never reported usage, and `total` is `null`. The gateway never guesses a zero, because a budget that counts an unknown price as free never stops.

This code reads a closing message's usage and cost, priced at Claude Sonnet 5.5's rates:

```ts title="02-stream-usage.ts"
const { model } = scripted(ANSWER, { usage: TOKENS, modelId: "claude-sonnet-5-5" });
const context: ModelContext = {
  system: "You are terse.",
  messages: [{ role: "user", content: [{ type: "text", text: "What does a cache read cost?" }] }],
  tools: [],
};
const deltas: string[] = [];
let answer: AssistantMessage | undefined;
for await (const event of model.stream(context)) {
  if (event.type === "text_delta") deltas.push(event.delta);
  if (event.type === "done" || event.type === "error") answer = event.message;
}
if (answer === undefined) throw new Error("the stream ended without a closing event");
const { uncachedInput, cacheRead, cacheWrite, output } = answer.usage;
const { total, basis } = answer.cost;
```

**Output**

```text
ok - the text arrives in several deltas (11)
ok - the deltas join to the whole answer
ok - total input is the three input classes together (3,000)
ok - usage reports the uncached input tokens (1,000)
ok - usage reports the cache-read tokens (1,500)
ok - usage reports the cache-write tokens, by lifetime (500, 0)
ok - usage reports the output tokens (200)
ok - the price comes from the catalog, since the provider billed no total
ok - the shipped catalog lists Claude Sonnet 5.5
ok - each class times its own catalog rate is 5,400,000 nano-dollars (5400000)
ok - the message's cost is the same $0.0054 (0.0054)
ok - billing every input token at the uncached rate would cost more
```

The example then checks what the stream returned and prints one line for each check: first the text deltas, then the usage numbers, the catalog and the price. The scripted model reports 1,000 uncached input tokens, 1,500 cache-read tokens, 500 cache-write tokens and 200 output tokens, so the catalog prices the answer at $0.0054.

The [gateway's API reference](https://docs.buildanagent.fyi/reference/gateway.md) lists every export of the package.

Next, see [why a run stops](stop-reasons.md).
