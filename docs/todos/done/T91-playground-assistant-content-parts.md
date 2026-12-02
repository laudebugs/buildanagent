# T91: Let a local run replay an assistant message whose text is parts

| Field | Value |
| --- | --- |
| ID | `T91` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-12-01 |
| Depends on | [T90e](../done/T90e-playground-script-only-checks-in-agents-and-langchain.md) |
| Size | S |

## Goal

The OpenAI Agents SDK's `06-session.ts` stopped on a local run with "the request is malformed". Its second run replays the first run's assistant message, and the SDK sends that message's text as a list of parts (`[{ "type": "text", "text": "…" }]`). The playground's request check accepted only a string or `null` for an assistant message's content, so the page refused the request. This todo accepts the list, as it already does for a user or system message, and reads its text parts as one string.

## Context

- [`apps/manual/src/playground/local-model/protocol.ts`](../../../apps/manual/src/playground/local-model/protocol.ts): `isMessage()`, whose assistant branch used `isText` for content.
- [`apps/manual/src/playground/local-model/messages.ts`](../../../apps/manual/src/playground/local-model/messages.ts): `textOf()`, which both bridges already call on an assistant message's content.
- `@openai/agents-openai`'s `extractAllAssistantContent()`, which turns an `output_text` item into a `text` part and a refusal into a `refusal` part.
- T90e's result paragraph, which listed this bug as left for a follow-up.

## Scope

**In scope**

- The assistant branch of `isMessage()` accepts `null`, a string, or a list of parts, as the other roles do.
- `ChatMessage`'s assistant content type says so, and the spike's `native-cases.ts` reads it through `textOf()`.

**Out of scope**

- Reading a `refusal` part's text: `textOf()` skips it, as it skips any part that is not text.
- `13-computer-use-approval.ts`, which never runs locally because chat completions refuses the computer tool.

## Tasks

- [x] Widen the assistant content type in `types.ts` and the check in `protocol.ts`.
- [x] Read assistant content through `textOf()` in `native-cases.ts`.
- [x] Add a request-check test and a bridge test.

## Acceptance criteria

- [x] `isChatRequest()` accepts an assistant message with text parts and rejects a number or a part with no `type`.
- [x] `engineMessagesOf()` joins an assistant message's text parts and drops a refusal part.
- [x] `tsc`, biome and the local-model tests pass.

## Tests

`test/local-model-engine.test.ts` (the request check) and `test/local-model.test.ts` (the WebLLM tools bridge).

## Docs to update

None.

## Risks and open questions

I did not rerun `06-session.ts` on a model in the browser, so the fix rests on the request check and the bridge tests.
