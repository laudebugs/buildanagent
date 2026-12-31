---
title: "Stopping: caps, stop conditions and structured output"
summary: An agent stops when the model answers, when a condition you wrote holds, or when a cap runs out, and each SDK counts and reports that end in its own way. A schema then turns the answer into a typed object. The schema fixes the object's shape, not whether it is true.
opening: question
sources: [ai-sdk-loop-control, langgraph-graph-api, claude-agent-sdk-agent-loop, claude-agent-sdk-tool-search, openai-agents-running-agents, ai-sdk-generating-structured-data, claude-agent-sdk-structured-outputs, anthropic-structured-outputs, ghosh-truthgate, buildanagent-sdk-readme]
glossary: [agent-loop, stop-condition, tool, stop-reason, structured-output]
switchTo: [B11, B14]
---


How many times may an agent call its model before something stops it? The eight SDKs this book verifies answer from one to five hundred, as of November 2026. The Vercel AI SDK's `generateText` makes one model call unless you ask for more, and Google's ADK allows five hundred. Pi and the Claude Agent SDK set no cap, so a model that keeps asking for tools keeps getting them. [[tbl:default-caps]] lists all eight. The GitHub Copilot SDK has no cap you can set, so your code must end its runs with `session.abort()`{checked=row-76}.

A cap may be what ended your run, and the SDK may not say so. An agent loop ends in one of three ways. The model answers without asking for a tool. A stop condition you wrote holds. Or a cap runs out. The model decides the first end, you decide the second, and the SDK's authors decide the third, which you can override. A run that ends well still returns prose. Your program usually needs an object with known fields. Set the cap in your SDK's unit, read why a run ended before you trust its answer, and check the answer against a schema.

## A cap stops a run after a set count, and each SDK counts in its own unit

Buy :analogy[a bus ticket good for three rides]{#bus-ticket}. After the third ride the ticket is spent, whether or not you have reached your destination. The ticket counts rides and knows nothing about where you are going. A step cap works the same way. It ends the loop after a set number of steps, whatever the model was about to do next.

In the AI SDK, you set the cap with `stopWhen`. [[ch:call-workflow-loop]] used the same option to raise `generateText` above its default of one step. The SDK checks it after each step whose model call asked for tools. The docs say `stopWhen` "controls when to stop execution when there are tool results in the last step" [@ai-sdk-loop-control]. `isStepCount(3)` holds once the run has three steps, so the loop ends after the third model call even if that call asked for another tool.

The four tabs below each end a run at a cap.

::::tabs
:::listing[Our SDK]{#cap-ours file="packages/sdk/examples/07-stop-step-cap.ts" region="step-cap" replay}
::note[The scripted model answers with three calls to `ping` and never with text, so only the cap can end this run. A strict `ScriptedModel` fails a run that asks for a fourth response.]{#script}
::note[`maxSteps` counts model calls, so this run may make three. Without it, a run may make 20.]{#cap}
::note[Besides its result, the run reports the cap as a `warning` event whose `code` is `"max_steps"`. A caller that never reads the result can still log it.]{#warning}
::note[`result.stopReason` is `"max_steps"`: the run returned a result instead of throwing, and it never reached `"done"`.]{#result}
:::
::listing[Vercel AI SDK]{#cap-ai file="verify/vercel-ai-sdk/examples/07-agent-stop-conditions.ts" region="step-cap"}
:::listing[LangChain]{#cap-langchain file="verify/langchain/examples/06-recursion-limit.ts" region="attempt"}
::note[`config` is the run's second argument, and `recursionLimit` sits at its top level. Call `attempt()` without `recursionLimit`, and LangGraph uses its default of 25.]{#limit}
::note[At the limit LangGraph throws `GraphRecursionError`. `attempt` catches it and returns it with the number of model calls the run made.]{#thrown}
:::
:::listing[Claude Agent SDK]{#cap-claude file="verify/claude-agent-sdk/examples/04-max-turns.ts" region="max-turns" replay}
::note[The task needs three turns: one for a `ToolSearch` call that loads the search tool's definition, one to call the search, and one to answer with text.]{#task}
::note[`maxTurns: 1` leaves no turn for the answer, so the run ends in an `"error_max_turns"` result with no final answer.]{#max-turns}
:::
::::

The result check in our tab ends with `{ script: true }`{checked=row-156}, because only the script keeps calling `ping` until the cap. The playground skips that check when a real model runs the listing; [[ch:testing-offline-and-a-first-agent]] explains the mark.

Each SDK's cap counts its own unit:

- **An OpenAI Agents SDK turn** is one model call.
- **An ADK call** is one model call.
- **A step on our SDK** is one model call, and `maxSteps` counts them. In the recorded run of [[lst:cap-ours]], `maxSteps: 3` let exactly three requests reach the model. The tool the third response called still ran, so its result is in `result.messages`, but no fourth request carried it [@buildanagent-sdk-readme].
- **An AI SDK step** is one model call and the tools it ran. In the recorded run of [[lst:cap-ai]], `isStepCount(3)` let exactly three requests reach the model.
- **A LangGraph super-step** is one round in which the graph runs the nodes that have work to do [@langgraph-graph-api]. LangChain's agent runs the model and the tools as separate nodes, so one model call and its tool round take two super-steps. The default of 25 allowed 13 model calls in [[lst:cap-langchain]], and a limit of 5 allowed 3.
- **A Claude Agent SDK turn** is one pass through the loop. The final text answer is a turn too, so the docs say to count "each turn with tool calls, plus one for the final text-only response" [@claude-agent-sdk-agent-loop]. In [[lst:cap-claude]], the single turn went to a `ToolSearch` call, so the run ended with no answer [@claude-agent-sdk-tool-search].

A ride is always one ride, but a step is not always one model call. The same cap number therefore allows different amounts of work. A cap of 25 allows 25 model calls in OpenAI's unit and 13 in LangChain's. In Claude's unit it allows 24 tool-calling turns plus the answer. [[tbl:default-caps]] sets the defaults side by side, with what each SDK does when its cap fires.

:::table[Each SDK's default cap, the unit it counts, and what happens when it fires, as of November 2026]{#default-caps}
| SDK and entry point | Option | Default | Counts | At the cap |
| --- | --- | --- | --- | --- |
| Our SDK `run()` | `maxSteps` | 20 | Model calls | Returns a `max_steps` result and emits a `warning` event |
| AI SDK `generateText` | `stopWhen` | `isStepCount(1)` | Steps | Returns normally |
| AI SDK `ToolLoopAgent` | `stopWhen` | `isStepCount(20)` | Steps | Returns normally and logs a warning |
| OpenAI Agents SDK `run()`{checked=row-18} | `maxTurns` | 10 | Turns | Throws `MaxTurnsExceededError`{checked=row-18} |
| Cloudflare Think | `maxSteps`{checked=row-19} | 10 | AI SDK steps | Ends the turn, as the AI SDK does |
| Cloudflare `AIChatAgent`{checked=row-83} | None of its own: the `stopWhen` your code passes to `streamText` | `isStepCount(1)`, the AI SDK's | AI SDK steps | Ends the turn, as the AI SDK does |
| LangChain `createAgent` | `recursionLimit` | 25 | Graph super-steps | Throws `GraphRecursionError` |
| Google ADK `Runner`{checked=row-20} | `maxLlmCalls`{checked=row-20} | 500 | Model calls | Throws `LlmCallsLimitExceededError`{checked=row-20} |
| Claude Agent SDK `query()` | `maxTurns` | No limit | Turns | Yields an `"error_max_turns"` result, then throws |
| Pi | None | No limit | | |
| GitHub Copilot SDK | None exposed | None you can set | | Your code ends the run with `session.abort()`{checked=row-76} |
:::

[[fig:default-caps]] puts the same defaults on one scale, in model calls, so the SDKs can be compared. The defaults span more than two orders of magnitude, so the scale is logarithmic: 1, 10 and 100 sit the same distance apart.

:::figure[The SDKs' default caps on one scale, from one model call to five hundred]{#default-caps}
::svg{alt="A horizontal logarithmic scale of model calls, marked 1, 10, 100 and 500. Eight default caps sit on it at five marks: at 1, the AI SDK's generateText and Cloudflare's AIChatAgent, whose cap of 1 is streamText's default; at 10, the OpenAI Agents SDK's run and Cloudflare Think; at 13, LangChain's createAgent; at 20, the AI SDK's ToolLoopAgent and our SDK's run; and at 500, Google ADK. A box below the scale says that Pi and the Claude Agent SDK set no default cap, and that the GitHub Copilot SDK exposes none."}
:::

A default cap is a safety net, not a fit for your task. The `ToolLoopAgent` sets twenty steps as "a safety measure to prevent runaway loops that could result in excessive API calls and costs" [@ai-sdk-loop-control]. One number has to suit every task, so it suits none of yours well.

A timeout is not a cap, because it stops the wait and not the work. The Copilot SDK's `sendAndWait`{checked=row-23} stops waiting after 60 seconds by default, but its type declarations say the timeout "does not abort in-flight agent work".

We repeat the advice of [[ch:call-workflow-loop]]: set your own cap on every agent. Count the model calls in the longest run its task legitimately needs, add room for a retry or two, then convert the total to your SDK's unit. The order-status request in that chapter needs three model calls: a lookup, a customs lookup and an answer. A cap of five or six leaves room for a failed call or two. That margin is our judgement, because no source we found measures how often real agents hit a default cap. Set yours from the longest legitimate run, not from the default.

## A budget cap stops a run on cost, and one SDK checks before each call

A cap on model calls bounds cost only indirectly, because one call can be cheap or expensive. Some SDKs cap spend directly. The Claude Agent SDK's `maxBudgetUsd`{checked=row-25} stops a run once its estimated cost passes a limit. Its docs warn that the check runs after each response, so "spend can therefore pass the cap by up to the cost of that one response", and running subagents can push it further before they stop [@claude-agent-sdk-agent-loop]. Leave headroom under the amount you mean to spend.

Our SDK's `budgetUsd`{checked=row-101} checks before the call instead. Before each model call, the run works out the most that call could cost, from the model's prices and output limit. It adds that to the spend so far. If the sum could pass the cap, the run ends `budget`{checked=row-101} without sending the call [@buildanagent-sdk-readme]. We tested this on one scripted 30-step run, not live traffic. Across 29 cap settings, our check never passed the cap. A check after each response passed it by $0.0105 on average, nearly the full cost of the call that crossed the cap [@buildanagent-sdk-readme]. The price is unspent budget: the projection assumes the model writes its whole output allowance, so the run left $0.054 of the cap unused on average.

## Every run has two stop reasons: one from the model and one from the loop

Ask the capped run in [[lst:cap-ai]] why it ended, and the AI SDK answers `"tool-calls"`. That answer is true but also misleading. The model's last response ended by asking for a tool, so that is why the model stopped writing. However, the loop stopped because the cap ran out. Since version 7.0.181, a second field reports the loop's side: `stoppedBy`{checked=row-168} is `"stop-condition"` here. A run therefore has two stop reasons, and you need both: one for each model response and one for the run as a whole.

The model's stop reason comes back with every response. The AI SDK calls it a finish reason and defines seven, including `"stop"`, `"length"` and `"tool-calls"`. The result's `finishReason`{checked=row-30} is "taken from the final step". The Claude Agent SDK passes on Anthropic's names: `"end_turn"` when the model finished, `"max_tokens"` when it hit the output limit and `"refusal"` when it declined [@claude-agent-sdk-agent-loop]. The loop uses this reason to decide whether to go on. In the AI SDK, any finish reason other than `"tool-calls"` ends the loop [@ai-sdk-loop-control].

The run's stop reason says why the loop ended. The SDKs report it in four ways:

- **Our SDK:** a cap returns a `max_steps` result and emits a `warning` event, as the capped run in [[lst:cap-ours]] does.
- **AI SDK:** a capped run returns like a finished one, without an error, so your code has to read `stoppedBy`{checked=row-169}. It says that a stop condition ended the loop, but not which one: a cap and a done tool both report `"stop-condition"`. To tell them apart, check whether the done tool returned a result: `result.staticToolResults`{checked=row-169} holds it. The call alone proves nothing, because one with invalid input ends the run too. Only the `ToolLoopAgent`'s default cap also logs a warning.
- **OpenAI Agents SDK, LangChain and ADK:** a cap throws an error. OpenAI's `errorHandlers`{checked=row-33} option can turn a `maxTurns` error into a final output instead [@openai-agents-running-agents].
- **Claude Agent SDK:** one result message holds both reasons. Its `subtype`{checked=row-32} is the run's reason, such as `"success"`, `"error_max_turns"` or `"error_max_budget_usd"`. Its `stop_reason`{checked=row-32} is the model's reason for its last response. Error results "still carry session_id and cost", so you can resume a capped run with a higher limit.

In our SDK, the run's stop reason is `result.stopReason`. Only a `done` result can have `result.output`, so TypeScript rejects a read of it until the code has checked `stopReason`{checked=row-104} [@buildanagent-sdk-readme]. The two stop reasons also stay apart in the data: the capped run's last model response finished with `"tool_calls"`, while its result says `"max_steps"`.

Read the run's stop reason before you read its answer. Three kinds of run can return text: one the model ended, one your condition ended and one a cap cut off. Only the first two are finished. A finished run ended on purpose, but the task may still have failed.

## A run can end on purpose when the model calls a done tool

Sometimes you want the loop to end as soon as the model does one particular thing. A done tool does this: the model calls it to say it is finished. Both tabs below give the model a done tool called `finalAnswer` and end the loop when the model calls it. The AI SDK's tab uses the stop condition `hasToolCall("finalAnswer")`. Ours builds `finalAnswer` with `outputTool()`, and an accepted call to it ends the run `done`.

::::tabs
:::listing[Our SDK]{#stop-on-done-ours file="packages/sdk/examples/08-stop-done-tool.ts" region="done-tool" replay}
::note[`outputTool()` builds a tool whose input is the run's answer. Passing it as `output` tells the run that an accepted call to it ends the run.]{#done-tool}
::note[`maxSteps: 10` is the second condition: the run ends at the output call or at the tenth model call, whichever comes first.]{#either}
::note[The answer is `result.output`, typed by the schema. It exists only on a `done` result, so this line checks `stopReason` first.]{#answer}
:::
:::listing[Vercel AI SDK]{#stop-on-done file="verify/vercel-ai-sdk/examples/07-agent-stop-conditions.ts" region="stop-when" replay}
::note[`finalAnswer` is an ordinary tool. Calling it is how the model says it is done, and its argument carries the answer.]{#done-tool}
::note[An array of conditions stops at the first one that holds: a step that called `finalAnswer`, or ten steps, whichever comes first.]{#either}
:::
::::

Both replays take two steps. The model calls `ping` and gets "pong", then calls `finalAnswer` with the answer "42". In the AI SDK, `hasToolCall("finalAnswer")` now holds, and the replay never asks for the scripted third answer. In our SDK, "42" passes the tool's schema, so the run ends `done` and `result.output` holds it [@buildanagent-sdk-readme].

Our SDK also has a stop condition like the AI SDK's. A `shouldStop`{checked=row-108} hook runs after each step. When it returns `{ stop: "hook", reason }`{checked=row-108}, the run ends `stopped`{checked=row-108} and `stoppedBy`{checked=row-108} holds the reason you gave. The second run in `packages/sdk/examples/08-stop-done-tool.ts` ends this way when the model calls a plain `finish` tool. We would use the output tool when the model's last act is an answer, and the hook when your own code decides the run is over.

A done tool also shapes the answer. Its input schema works like the schema every tool in [[ch:tools]] declares, and it makes the model's last act fill in typed fields instead of writing prose.

## A schema checks the shape of an answer, not whether it is true

A schema guarantees an answer's shape, and it guarantees nothing about whether the answer is right. :analogy[A jelly mould]{#jelly-mould} shaped like a rabbit works the same way: any jelly you pour in comes out a rabbit, whether it tastes right or not. A schema can make every answer an object with a `category` and an `urgent` flag. It cannot make the category the right one.

Your code gives the SDK a schema, and the SDK sends it with the request and asks for JSON. It then parses the answer and checks it against the schema before your code sees it. The AI SDK's docs say why: "LLMs can produce incorrect or incomplete structured data" [@ai-sdk-generating-structured-data]. Both tabs below sort a support ticket into a category. The AI SDK's tab uses `Output.object` with the schema in [[lst:triage-schema]]. Ours puts the same schema in `outputTool()`, so the answer is a call to a tool whose input the schema checks.

::listing[The triage schema: a category from three values and an urgency flag]{#triage-schema file="verify/vercel-ai-sdk/examples/05-structured-output.ts" region="schema"}

::::tabs
:::listing[Our SDK]{#triage-output-ours file="packages/sdk/examples/09-stop-triage-output.ts" region="triage" replay}
::note[`outputTool()` sends the schema as the tool's input schema, and its `name` and `description` tell the model what the tool is for.]{#output}
::note[This scripted answer breaks the schema: `"refund"` is not a listed category, and `urgent` is missing. The run does not end. It sends the model the failure as an error result.]{#refund}
::note[`result.output` takes its type from the schema once the line has checked `stopReason`, so this assignment type-checks. The example also holds a line that fails to compile when it reads `result.output` unchecked.]{#typed}
:::
:::listing[Vercel AI SDK]{#triage-output file="verify/vercel-ai-sdk/examples/05-structured-output.ts" region="output-object" replay}
::note[`Output.object` sends the schema with the request and checks the answer against it. The `name` and `description` give some providers extra guidance.]{#output}
::note[`result.output` takes its type from the schema, so this assignment type-checks. Misspell a field, and the example fails to compile.]{#typed}
:::
::::

In the AI SDK's replay, one request carries "I was charged twice!", offers no tools, asks for JSON and sends the schema, named "triage". The model answers `{"category":"billing","urgent":true}` and finishes with `"stop"`. The SDK parses that text, checks it and returns the typed object `result.output`.

Our replay has two model calls, because its first answer breaks the schema. The model calls the one tool, `triage`, with the category "refund", which the schema does not list, and no `urgent` field. The second request carries a failed tool result that names both fields. The model calls `triage` again with a valid answer, and the run ends `done` with the typed object as `result.output`. The failed answer cost one of the three model calls that `maxSteps` allowed [@buildanagent-sdk-readme].

[[fig:jelly-mould]] shows what the check catches and what it misses. The AI SDK example sends a second request whose scripted answer is `{"category":"refund"}`: a category the schema does not list, and no `urgent` field. `generateText` rejects it with `NoObjectGeneratedError`. A wrong answer in the right shape passes every check. For the same ticket, `{"category":"bug","urgent":false}` has the right shape and is wrong.

A passing check can hide a wrong answer in code too. In [[paper:ghosh-truthgate]], Claude Sonnet 5.5 passed 39 of 180 impossible variants of Impossible-LiveCodeBench, tasks that cannot be solved without breaking their own specification. Every pass came from special-casing its code to fit the failing assertion [@ghosh-truthgate]. A passing test or schema does not tell you whether the answer is right.

:::figure[A jelly mould: every answer that fits comes out the same shape, right or wrong]{#jelly-mould analogy="jelly-mould"}
::svg{alt="A box at the top, the mould, reads: the schema, category, urgent: true or false. Arrows lead down to three jellies. The first, billing, urgent: true, is marked right shape, right answer. The second, bug, urgent: false, is marked right shape, wrong answer. The third, drawn dashed, reads refund, no urgent field, and is marked did not set: rejected. Text under them names the ticket: I was charged twice!"}
:::

## Structured output needs a step in the AI SDK and a tool call in ours

In the AI SDK, a structured answer needs a step of its own. The SDK counts "structured output generation" as a step, and its docs say to set `stopWhen` to "allow enough steps for both tool execution and output generation" [@ai-sdk-generating-structured-data]. The last block of `verify/vercel-ai-sdk/examples/05-structured-output.ts` leaves no such step. With the default cap of one step, a model that calls a tool first uses its only step on the call. Reading `result.output` then throws `NoOutputGeneratedError`, because the last step ended in `"tool-calls"`.

Our SDK needs no step for the answer itself, because the answer is the model's call to the output tool. A failed answer still costs a model call, so give `maxSteps` room for a retry. With `maxSteps: 1`, a failed answer ends the run `max_steps`, as [[tbl:schema-failures]] shows. A model may ignore the output tool and answer in text. The run then ends `done` with `result.output` undefined. Check that `result.output` is present, even on a `done` result.

## Every SDK reaches structured output, and they differ in what happens on failure

As of November 2026, every SDK in this book has a route to structured output, and several build it on the done tool from the done-tool section. The Claude Agent SDK adds a tool called `StructuredOutput`{checked=row-48} that the agent calls with its answer [@claude-agent-sdk-structured-outputs]. When a workflow step asks for structured output, Cloudflare Think adds a done tool and allows no further step once the model has called it. Our `outputTool()` builds a done tool too. Pi ends a run after a batch of tool calls whose results all set `terminate: true`{checked=row-49}. The Copilot SDK takes a schema as `responseSchema`{checked=row-148}, but its route is still a preview feature. The SDKs differ more in what they do when an answer breaks the schema, as [[tbl:schema-failures]] shows.

:::table[What each SDK does when the answer breaks the schema, as of November 2026]{#schema-failures}
| SDK and option | When the answer does not fit |
| --- | --- |
| Our SDK `outputTool()` | Sends the failed fields to the model as an error result, and the model can call again; each try spends one of `maxSteps`, and a failed try on the last allowed call ends the run `max_steps`. A text answer ends the run `done` with no `output` |
| AI SDK `Output.object` | Rejects with `NoObjectGeneratedError`, which keeps the model's text and the cause |
| OpenAI Agents SDK `outputType`{checked=row-50} | Throws `ModelBehaviorError`{checked=row-50}, unless an `invalidFinalOutput`{checked=row-50} handler returns a valid fallback |
| Claude Agent SDK `outputFormat`{checked=row-51} | Returns the error to the agent, which tries again; when no attempt passes, the run ends in `"error_max_structured_output_retries"` |
| GitHub Copilot SDK `sendAndWait`{checked=row-148} with a schema (preview) | The typed form throws on invalid JSON, a schema mismatch or a run with no matching assistant message |
| Google ADK `outputSchema`{checked=row-52}, TypeScript | Logs the error and stores the answer anyway, as raw text when it is not JSON and as the invalid object when it breaks the schema |
:::

Watch the ADK row. Its TypeScript port (version 2.7.0, as of December 2026) logs the error but does not throw, so the stored value can be anything. Validate it again yourself before you use it.

## Constrained decoding still lets a refusal, a cut-off answer and a wrong-case value through

Constrained decoding, which shapes the answer while the model writes it, still fails in three cases. Anthropic's API can constrain the model's output to a schema, and its docs promise "schema-compliant responses through constrained decoding" [@anthropic-structured-outputs]. The same page lists the three cases:

- **A refusal.** When the model declines, "the refusal message takes precedence over schema constraints", and the response ends with `"refusal"`.
- **A cut-off answer.** When the response hits the token limit, it ends with `"max_tokens"`, and "the output might be incomplete and not match your schema".
- **An enum value in the wrong case.** The model "might return a value that differs from your schema only in capitalization", with "no error and no special `stop_reason`{checked=row-58}".

The first two come back with a stop reason, `"refusal"` or `"max_tokens"`, which is one more reason to read it before the answer. The third looks like success, so compare enum values without regard to case.

Some constraints are not enforced while the model writes. Anthropic's constrained decoding does not support constraints such as `minimum`{checked=row-59} or `maxLength`{checked=row-59}, and a request that sends one directly fails with a 400 error. Anthropic's SDK helpers move the constraint into the field's description, so the model reads it as an instruction. When the helper validates, it also checks the constraint afterwards [@anthropic-structured-outputs]. The Claude Agent SDK treats a schema's `format`{checked=row-60} keyword, such as `"email"`, only "as an annotation", which its validator does not enforce [@claude-agent-sdk-structured-outputs].

Most SDKs check an answer's shape only after the model has written it, so an answer that does not fit is rejected or retried, not reshaped.

## Three habits make a validated object safe to use

We recommend three habits for a validated object:

- Read the run's stop reason, and use the object only when the run finished.
- Give the model a way out, such as the `"other"` category in [[lst:triage-schema]], so a ticket that fits no category is not forced into one.
- Check what the schema could not: the enum's casing, the constraints the provider dropped, and any rule that links one field to another or to your data, such as a refund amount no larger than the order. [[ch:evals-observability-and-release]] takes up checking an agent's claim against a record the agent cannot edit.

Set the cap yourself, in the unit your SDK counts, because a default cap is sized for no task in particular. Read why the run ended before you read what it said. When the answer comes back as a typed object, the schema tells you its shape, and only your own checks tell you whether it is true.

## Key points

- An agent stops when the model finishes, when a condition you wrote holds, or when a cap runs out.
- A cap ends the run wherever it is, and the SDKs that have one count in different units: model calls, steps, turns or graph super-steps. The same number means different things.
- Set your own cap from the longest run the task legitimately needs, counted in model calls and converted to your SDK's unit.
- A run has two stop reasons: the model's, for each response, and the run's, for the loop as a whole.
- Our SDK returns the run's stop reason in the result. The AI SDK's `stoppedBy`{checked=row-169} says that a stop condition ended the run, but not which one, so also check whether the done tool returned a result.
- The OpenAI Agents SDK, LangChain and ADK throw when a cap fires, and the Claude Agent SDK yields a result, then throws.
- Read why a run ended before you read its answer. A run that a cap cut off is not finished, and a finished run may still have failed.
- A budget cap stops a run on cost. Our SDK checks before each call, and the Claude Agent SDK checks after each response.
- A done tool ends a run when the model calls it, and its schema also types the answer.
- A schema fixes the shape of the answer, never its truth.
- Even constrained decoding lets a refusal or a cut-off answer through.
- In the AI SDK, a structured answer needs a step of its own, so the cap must leave one.
- Use the object only when the run finished, check what the schema could not, and give the model a way out.

## Exercises

1. **Set a cap one step below what the task needs, and read the stop reason.**

   The run in [[lst:stop-on-done]] needs two steps: one to call `ping` and one to call `finalAnswer`. In `verify/vercel-ai-sdk/examples/07-agent-stop-conditions.ts`, change that agent's `isStepCount(10)` to `isStepCount(1)`.

   :step[Predict] Before you run, write down three things: the run's step count, its last finish reason, and the output of its last tool result.

   :step[Change] The example's two checks after that agent assume the old cap, and a failing `check()` stops the run at the first failure. Replace them with checks of your three predictions.

   :step[Run] Press Run. To count the requests that reached the model, take `requests`{checked=row-159} from `scripted`{checked=row-159} and log its `length`{checked=row-159}.

   :step[Answer] How many requests reached the model, and which field of the result, if any, tells you that the cap ended the run rather than the model? Press Reset file in the card to put the example back.

   Working in a clone instead? Run `pnpm test` in `verify/vercel-ai-sdk`, then read the events for `model-3` in `results/transcripts/07-agent-stop-conditions.json`. `pnpm test` rewrites the transcripts and `results/run-examples.json`, so restore the example and its results with `git checkout verify/vercel-ai-sdk` when you are done.
2. **Give a structured answer room to arrive.**

   The last block of `verify/vercel-ai-sdk/examples/05-structured-output.ts` asks for `Output.object` with a tool and the default cap of one step, and reading `result.output` throws.

   :step[Change] Script a second model answer after the call: the JSON text of `{ category: "bug", urgent: false }`. Pass `stopWhen: isStepCount(2)` to `generateText`, importing `isStepCount` from "ai".

   :step[Predict] Replace the block's `try` and its check with a check of what you predict `result.output` holds.

   :step[Run] Press Run. To find the second request, take `requests`{checked=row-159} from `scripted`{checked=row-159} and log `requests[1].prompt`{checked=row-159}.

   :step[Answer] The prompt was only "?": the answer passed the schema, but what in the run tells you whether it is right? Press Reset file in the card to put the file back.

   Working in a clone instead? Run `pnpm test` in `verify/vercel-ai-sdk`, find the second request in `results/transcripts/05-structured-output.json`, and restore the files with `git checkout verify/vercel-ai-sdk` when you are done.
3. **Write a stop policy on paper.**

   A support agent may refund an order: it looks up the order, checks the refund rules, and either issues a refund or hands the ticket to a person. The agent reports a structured outcome with `"decision"`, `"amount"` and `"reason"` fields.

   For the SDK you know best, choose a cap and say which unit it counts and why that number. List every way a run can end and what your code tells the customer for each.

   Write the schema, then three checks your code must make that the schema cannot, one of them on `"amount"`.
