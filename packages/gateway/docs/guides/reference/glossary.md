# Glossary

The terms the concept pages define, in alphabetical order, each with a link to the page that explains it.

Look up a word you meet in the concept pages here. Each of the 22 entries gives a one-sentence definition, in alphabetical order, and links to the page that explains the term.

## Twenty-two terms, from adapter to warning event

- **Adapter**: an object that talks to one provider, made with your own API key. `createModel()` binds one adapter to one model id. See [an adapter reaches each provider](../concepts/the-gateway.md#an-adapter-reaches-each-provider).
- **App**: the run option that holds what you know about the caller. Each tool reads it as `ctx.app`, so the model never supplies it. See [tools read the caller from `app`](../concepts/tools.md#tools-read-the-caller-from-app).
- **Approval**: a pause that stops a tool call until a person answers. See [approvals](../concepts/approvals.md).
- **Cache retention**: the `cacheRetention` option. It takes `"none"`, `"short"` or `"long"`, and each adapter maps it to its provider's cache controls. See [one option sets prompt caching](../concepts/the-gateway.md#one-option-sets-prompt-caching).
- **Cost**: the price of one answer in US dollars, in `cost.total`. It is `null` when the price is unknown. See [every answer carries its cost](../concepts/the-gateway.md#every-answer-carries-its-cost).
- **Cost basis**: the `basis` field of a cost, which says where the number came from: `"provider"`, `"catalog"` or `"unknown"`. See [every answer carries its cost](../concepts/the-gateway.md#every-answer-carries-its-cost).
- **Error terminal**: the event that ends a failed model call, with the content and usage so far. A failed call never throws. See [every stream follows four rules](../concepts/transcript-and-stream.md#every-stream-follows-four-rules).
- **Gate**: a `beforeToolCall` interceptor that returns `allow`, `deny` or `ask` for each tool call. See [a gate decides each tool call](../concepts/approvals.md#a-gate-decides-each-tool-call).
- **Gateway**: the part that makes every model call for your agent. It streams one set of events, retries a failed call, caches your prompt and prices each answer. See [the gateway](../concepts/the-gateway.md).
- **Price catalog**: the list of rates per million tokens that the gateway multiplies your usage by. You can replace it. See [every answer carries its cost](../concepts/the-gateway.md#every-answer-carries-its-cost).
- **Resolution**: a person's answer to a pending request: `allow` or `deny` for an approval, or an answer for a question. See [a resolution resumes the run](../concepts/approvals.md#a-resolution-resumes-the-run).
- **Retry**: a new attempt at a model call that failed before it streamed any content. The gateway retries a call twice by default. See [a retry happens only before output](../concepts/the-gateway.md#a-retry-happens-only-before-output).
- **Scripted adapter**: an adapter that plays answers from memory and sends no request, so a test needs no key. The SDK's `ScriptedModel` is one. See [an adapter reaches each provider](../concepts/the-gateway.md#an-adapter-reaches-each-provider).
- **Signed request**: the pending request that a run signs when a gate asks. Its signature covers the request's id, kind, call id, tool, input hash and policy version. See [an ask ends the run with a signed request](../concepts/approvals.md#an-ask-ends-the-run-with-a-signed-request).
- **Step**: one model call in a run. `stepIndex` counts steps from 0, and by default a run stops with `max_steps` after 20 steps. See [a run streams one closed set of events](../concepts/transcript-and-stream.md#a-run-streams-one-closed-set-of-events) and [nine reasons end a run](../concepts/stop-reasons.md#nine-reasons-end-a-run).
- **Stop reason**: the field of a result that says why a run ended. Nine reasons exist. See [nine reasons end a run](../concepts/stop-reasons.md#nine-reasons-end-a-run).
- **Stream**: the sequence of events that carries one model answer and follows four rules. See [every stream follows four rules](../concepts/transcript-and-stream.md#every-stream-follows-four-rules).
- **Terminal event**: the one event, `done` or `error`, that ends a stream and carries the finished assistant message. See [a stream ends in the message you keep](../concepts/transcript-and-stream.md#a-stream-ends-in-the-message-you-keep).
- **Tool**: how an agent acts on your systems. A tool is a name, a description, an input schema and an `execute` function. See [a tool has four parts](../concepts/tools.md#a-tool-has-four-parts).
- **Transcript**: the list of messages in a conversation, which you own. See [a transcript is a list of messages you own](../concepts/transcript-and-stream.md#a-transcript-is-a-list-of-messages-you-own).
- **Usage**: the tokens of one answer, counted in four classes: `uncachedInput`, `cacheRead`, `cacheWrite` and `output`. See [every answer carries its cost](../concepts/the-gateway.md#every-answer-carries-its-cost).
- **Warning event**: an event that reports something a call survived, such as an option the provider would reject. It can come anywhere between `start` and the terminal event. See [every adapter streams the same events](../concepts/the-gateway.md#every-adapter-streams-the-same-events).

Next, see [the versioning policy](versioning-policy.md).
