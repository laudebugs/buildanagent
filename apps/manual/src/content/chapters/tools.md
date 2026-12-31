---
title: "Tools: schemas, validation, errors the model can read, and identity it cannot fake"
summary: A tool is a contract between your code and a model. The model learns it from a name, a description and a schema; your SDK checks every argument, a failed call comes back as a message the model can act on, and the user's identity comes from the signed-in session, never from the model.
opening: incident
sources: [anthropic-how-tool-use-works, anthropic-writing-tools, claude-agent-sdk-custom-tools, ruan-skillcfi, owasp-llm06-excessive-agency, openai-agents-context, buildanagent-sdk-hooks]
glossary: [tool, agent-loop, mcp, prompt-injection, trusted-context]
switchTo: [B10]
---

In November 2026 we read the eight support-triage capstones we had built for this book side by side, one on each SDK we verify, and found the same hole in six of them. Each one answers tickets with the help of lookup tools, and in those six a lookup takes the customer's email, order number or customer id as an argument that the model fills in. Now picture a ticket from Ada: she was charged twice this month, and would we please also check bob@example.com, who sits on her team. The model reads the ticket, sees a tool whose schema asks for an email, and calls it with Bob's address. Bob's plan and open tickets land in the context of a reply addressed to Ada. Nobody broke in; the tool asked the model a question that only the signed-in session should answer.

That hole is a tool design mistake, and no prompt fixes it. A tool is a contract between your code and a model that cannot see your code. The model learns the contract from a few lines of text, your SDK checks what the model sends against it, and the result goes back as more text. This chapter builds one contract, in our SDK and four others. The chapter takes four topics in turn: the schema the model reads and the SDK enforces, the error a failed call returns, the small set of tools worth offering, and the identity that no argument can override. By the end you can write a tool that a model uses well, and that it cannot turn against the user who is signed in.

## The model learns a tool from its name, description and schema, and the SDK checks every argument

Think of :analogy[a form at a counter]{#counter-form}, the kind you fill in at a post office. The form has a title, a line of instructions and labelled boxes, some marked for a date or a number. The clerk behind the counter never explains the job; whatever the form says is all you have to go on. A model meets a tool the same way. Anthropic's tool-use documentation puts it plainly: the model "never receives your implementation; it only receives the schema you provided and the result you returned" [@anthropic-how-tool-use-works].

A tool has four parts, and the model reads three of them. The name is the form's title, the description is its instructions, and the input schema is its boxes, each with a type. The fourth part, the function that does the work, stays with you: it runs in your process after the call comes back, and the model never sees it. [[fig:counter-form]] sets the form beside a tool definition.

:::figure[A form at a counter with labelled boxes: the model reads a tool's name, description and schema as you read the form, and your function stays behind the counter]{#counter-form analogy="counter-form"}
::svg{alt="Under the heading all the reader has to go on, two cards sit side by side with the word like between them. The left card is a form at the counter: the title Redelivery request, the instruction write one item per box, and two highlighted boxes, tracking number (a number) and redeliver on (a date). The right card is a tool definition: name get_order_status, the description look up an order by id, and a highlighted input schema, orderId (a string). Below a dashed line labelled what stays out of sight, the clerk's back office, where nobody explains the job, sits under the form, and execute, your code, sits under the tool. A line at the bottom reads: the model has only what the definition says."}
:::

Four of the five SDKs below call that function `execute`; the fifth calls it a handler. [[lst:tool-ours]] and its four neighbours each define a small lookup, an order's status in our SDK and in ADK and the weather in the other three. Our SDK's tab comes first; the other tabs show the same kind of tool on the other SDKs.

::::tabs
:::listing[Our SDK]{#tool-ours file="packages/sdk/examples/05-order-status-tool.ts" region="tool"}
::note[A schema written with Zod, a TypeScript library for declaring and checking data shapes: one string box, `orderId`, whose `.describe()` adds the text the model reads for the box. `defineTool()` turns the schema into the JSON Schema the model is sent, and it throws when you define a tool whose schema cannot do that, not when the model first calls it.]{#schema}
::note[Your code, which runs only after the arguments pass the schema. It returns a result whose `content` is what the model reads.]{#execute}
:::
:::listing[OpenAI Agents SDK]{#tool-openai file="verify/openai-agents-sdk/examples/02-function-tool.ts" region="function-tool"}
::note[A Zod schema with one string box, `city`. The SDK turns it into the JSON Schema the model reads.]{#schema}
::note[Your code. The model never sees this function, only the name, description and schema above it.]{#execute}
:::
:::listing[Google ADK]{#tool-adk file="verify/google-adk/examples/01-function-tool.ts" region="function-tool"}
::note[ADK turns the Zod schema into a Gemini function declaration, and `.describe()` adds the text the model reads for the box.]{#schema}
::note[Your code, which runs only after the arguments pass the schema.]{#execute}
:::
:::listing[Pi]{#tool-pi file="verify/pi/examples/02-custom-tool.ts" region="custom-tool"}
::note[Pi takes a schema built with TypeBox, a TypeScript library whose schemas are JSON Schema already.]{#schema}
::note[Your code, with the tool call's id first and the checked arguments second. It returns `content` for the model and `details` for your own records.]{#execute}
:::
:::listing[Claude Agent SDK]{#tool-claude file="verify/claude-agent-sdk/examples/02-custom-tool.ts" region="custom-tool"}
::note[A Zod raw shape: an object of fields, not a `z.object`. The SDK offers it to the model through an MCP server that runs in your process. MCP, the Model Context Protocol, is an open standard for connecting AI applications to the systems where data lives.]{#schema}
::note[The handler, your code, which receives the arguments after Zod has checked them.]{#handler}
:::
::::

The five listings differ in syntax and agree on the contract. Each names the tool, describes it in a sentence and declares one or two typed inputs, and each keeps the work in a function the model cannot read. In ADK and in our SDK, the model never sees the Zod code. It receives what the SDK converts it to: a Gemini function declaration in ADK and a JSON Schema in ours. The examples' checks confirm that `orderId` arrives in that declaration as a required string.

Because the description is the only instruction on the form, its wording changes what the model does. Anthropic's advice is to describe a tool the way "you would describe your tool to a new hire on your team", making explicit the context you would otherwise assume [@anthropic-writing-tools]. It also asks for unambiguous input names: "instead of a parameter named `user`, try a parameter named `user_id`{checked=row-14}" [@anthropic-writing-tools]. Anthropic reports that Claude Sonnet 3.5 reached state-of-the-art performance on SWE-bench Verified "after we made precise refinements to tool descriptions" [@anthropic-writing-tools]. That benchmark is a set of 500 real GitHub issues from Python projects, each checked by hand. The one-sentence descriptions in these listings are fine for a weather demo. For a tool that touches money or customer data, we recommend writing the three or four sentences a new colleague would need, including when not to call it.

A schema checks nothing by itself. It describes the boxes, so a model can still fill one wrongly, and each SDK checks the model's arguments against the schema before your function runs:

- **Our SDK** first coerces three kinds of slip, such as `"42"` sent for a number, then validates the arguments with the Zod schema. A call that fails never reaches `execute`, and keys the schema does not declare are dropped.
- **OpenAI Agents SDK** parses the arguments with the Zod schema and rejects any that do not match. It also insists on its `strict`{checked=row-173} mode for a Zod schema, which asks the model to follow the schema exactly.
- **ADK** applies the Zod object with `parse()`. A call that does not match never reaches `execute`, and keys the schema does not declare are dropped.
- **Pi** first coerces common slips, such as `"42"` sent for a number, then validates against the schema.
- **Claude Agent SDK** validates with Zod inside its in-process MCP server, so the handler receives checked arguments.

A clerk still does one thing that no SDK does: read what you wrote, not only which box you wrote it in, and ask you a question when an answer makes no sense. The SDK asks only whether each box holds the right type. Any string passes as an `orderId`, so an order number the model invented would reach the function in [[lst:tool-ours]] and in [[lst:tool-adk]], which report every order they are given as shipped. Your function still has to check that a value is real and that it belongs to the user, as the identity section shows.

[[lst:weather-run]] runs the OpenAI tool through one full call. The replay shows what crosses between your code and the model in each direction.

:::listing[One tool call, from offer to answer]{#weather-run file="verify/openai-agents-sdk/examples/02-function-tool.ts" region="run" replay}
::note[The scripted model's first turn calls `get_weather` with the city Lisbon; its second answers in text.]{#script}
::note[The agent offers the model one tool, `weather` from [[lst:tool-openai]].]{#agent}
::note[`runner.run` runs the loop: it validates the call, runs `execute`, sends the result back and stops when the model answers.]{#run}
:::

Each event in the replay is one side of the contract. The first request carries the user's question and the tool's name, `get_weather`, and nothing of its function. The model answers with a call, `get_weather` with `{ "city": "Lisbon" }`, and finishes with `"tool-calls"`. The SDK checks the arguments, runs `execute`, and sends its output, "Lisbon: sunny", back as a tool result in the second request. The model then answers "It is sunny in Lisbon.", the run ends, and the example's checks confirm that `execute` received the parsed arguments and that the second request carried the result. Each pass through this cycle is one turn of the agent loop from [[ch:call-workflow-loop]].

That call went well. The next section follows one that does not.

## A failed call comes back as a result the model can read, and it should say what to try next

You feed a coin into :analogy[a vending machine that hands back your coin with a note]{#vending-machine}, and the coin drops into the return tray with a slip that reads "exact change only". Nothing jammed, nobody had to call a technician, and you know your next move: find two smaller coins. Compare the machine that swallows the coin, or the one that blinks "E-17". [[fig:vending-machine]] shows the one that returns a note.

:::figure[A vending machine that hands back your coin with a note: the failure comes back with what to try next]{#vending-machine analogy="vending-machine"}
::svg{alt="A vending machine with two rows of snacks, A1 to B3, and a coin slot. An arrow from you inserting one large coin points at the slot. The return tray, highlighted, holds your coin, returned, and an arrow leads from it to a note that says exact change only, try two small coins. Text between them reads: the machine says what to try next."}
:::

A tool call fails in the same two ways a coin can. The model can send arguments that break the schema, like a coin of the wrong size, or your function can throw, like a machine that is out of stock. By default, neither failure ends the run in any SDK in this chapter, with two exceptions we found, both in the OpenAI Agents SDK. A tool that declares an `outputSchema`{checked=row-85} gets no default error handler, so a throw ends the run unless the tool sets its own; a failed asynchronous schema check ends it too. In every other case the SDK catches the failure and turns it into a tool result. The model reads that result on its next turn, as it reads any other, and decides what to do. [[lst:adk-retry-ours]] and [[lst:adk-retry]] script the first kind of failure on our SDK and on ADK. Each sends a call that breaks the schema, then the retry that follows, and its replay shows the whole exchange. [[fig:tool-round-trip]] traces that exchange: the model's first call breaks the schema, and the check sends back an error instead of running the function.

:::figure[A tool call's round trip: the model's first call breaks the schema, the SDK sends back an error, and only the retry runs]{#tool-round-trip}
::svg{alt="Two lanes, your code and its SDK on the left, the model on the right. The schema, orderId is a string, goes to the model, which sees the name, description and schema and calls the tool with orderId 42. The SDK validates the arguments; the call fails, and an error result saying expected string goes back to the model. The model retries with orderId A-1, which passes: execute runs in your process, and the model reads the result, order A-1 shipped."}
:::

::::tabs
:::listing[Our SDK]{#adk-retry-ours file="packages/sdk/examples/05-order-status-tool.ts" region="retry" replay}
::note[The scripted model's first call sends `orderId` as the number 42, where [[lst:tool-ours]] asks for a string.]{#bad-call}
::note[Its second call sends the string `"A-1"`. A script retries because its author wrote it to; a real model decides for itself, from the error it reads.]{#retry}
::note[The tools the model may call. The loop checks each call's arguments against the tool's schema, and sends a failed check back as the tool's result, an error the model reads.]{#offered}
:::
:::listing[Google ADK]{#adk-retry file="verify/google-adk/examples/01-function-tool.ts" region="retry" replay}
::note[The scripted model's first call sends `orderId` as the number 42, where [[lst:tool-adk]] asks for a string.]{#bad-call}
::note[Its second call sends the string `"A-1"`. A script retries because its author wrote it to; a real model decides for itself, from the error it reads.]{#retry}
:::
::::

In our replay, the first call reaches the loop with `{ "orderId": 42 }`, and the Zod check rejects it before `execute` runs. The loop keeps running and sends the failure back as an error result. That result opens with `The arguments for tool "get_order_status" are invalid:`, lists each failing field by its path in the arguments (a JSON Pointer), here `/orderId: Invalid input: expected string, received number`. It then repeats the arguments it received and ends with a line telling the model not to substitute invented data [@buildanagent-sdk-hooks].

In ADK's replay, the same bad call fails the same Zod check, and ADK keeps the loop running too. It wraps the failure as `Error in tool 'get_order_status'`, followed by Zod's issue list, whose message reads `Invalid input: expected string, received number`, and sends it back under an `error`{checked=row-28} key.

In both replays, the second call sends `"A-1"`, passes the check and runs the function, whose output comes back as "order A-1 shipped". The model then answers, after three model calls in all. Both examples' checks confirm that the failed call came back as an error, in ADK's words "not as an exception", and that the function ran, and only for valid calls.

What the model reads after a failure depends on the SDK, and the defaults differ more than the tool definitions did. [[tbl:tool-errors]] sets them side by side, as of November 2026. The Claude row's first cell comes from reading the SDK's bundled code, not from a run, because our harness has no example that sends it invalid arguments.

:::table[What the model reads when a tool call fails, by default]{#tool-errors}
| SDK | The arguments break the schema | The function throws |
| --- | --- | --- |
| Our SDK | `The arguments for tool "{tool}" are invalid:`, each failing field by its JSON Pointer path with the schema library's message, the arguments received, and a line that says not to substitute invented data | `Tool "{tool}" failed: {message}`, then the received arguments and the same line, marked as an error |
| OpenAI Agents SDK | One fixed sentence: "An error occurred while running the tool." | The same sentence |
| Google ADK | An error field: "Error in tool '…'" and Zod's issues | An error field: "Error in tool '…'" and the thrown message |
| Pi | "Validation failed for tool …", each failing field, and the arguments received | The thrown message, marked as an error |
| Claude Agent SDK | An error result from the in-process MCP server, starting "MCP error -32602: Input validation error" | The raw exception message, marked as an error |
:::

The OpenAI default deserves a second look, because it hides the cause on purpose. Its code says the default "returns a fixed message without inspecting the exception", so an internal detail such as a database host or a stack trace never reaches the model. The price is a model that learns nothing about what to change. To tell it more, a tool sets `errorFunction`{checked=row-31}, which receives the error and returns the text the model reads. The other four SDKs pass the cause through by default. Ours lets a tool hide it: with `redactErrors: true`{checked=row-121}, the model reads a fixed line when `execute` throws, and the thrown message goes only to the result's `details`{checked=row-121}.

You can do better than any of these defaults by writing the error yourself. Anthropic's advice is to "prompt-engineer your error responses to clearly communicate specific and actionable improvements, rather than opaque error codes or tracebacks" [@anthropic-writing-tools]. The Claude Agent SDK's documentation makes the same point about its handlers: return the failure with `isError: true`{checked=row-33}, and "You can add context the raw exception lacks, such as which request failed or what to try instead" [@claude-agent-sdk-custom-tools]. Pi takes the same flag on a tool's result, and so does ours, where a tool's `formatError`{checked=row-122} can also replace the default text for a failed call. An OpenAI tool can return the message as its output. Compare two errors for an order lookup that finds nothing:

- "Not found."
- "No order 4417 was found for this customer. Ask the customer to confirm the order number; do not guess one."

The second is the vending machine's note. It names the cause, gives the next step, and rules out the tempting wrong step, which for a model is to invent a plausible order. We recommend that every error a tool returns say what to try next and, where a wrong next step is likely, what not to do. Our SDK's default error already ends with such a line, "Do not substitute a mock, a placeholder or invented data for this tool's result", which the retry replay shows. No source we found measures what not to do.

One measurement from a neighbouring setup supports naming the next step. [[paper:ruan-skillcfi]] is a run-time enforcer that refuses a request breaking a skill's step order. Its authors tried three refusal messages on one model, over 80 refused sessions each: the reason alone, the reason plus a note that the request did not run, and those plus the steps allowed next. A session counted as recovered only if it then reached the expected ending with no further refusal. That happened in 17 of 80 sessions with the reason alone and 22 with the note, but 52 with the next steps added [@ruan-skillcfi]. The refusal there comes from an enforcer, not from an SDK's schema check. The third message also carried workflow facts. The result therefore shows that naming the next step can help a model, not how much help a tool's error gives.

Here the comparison runs out. You read "exact change only" and go looking for coins. A model may skim the error, retry the same arguments, or answer as though the call had worked, and the replay above retries correctly only because its script says so. So the note has to be specific enough to act on, and the loop still needs the cap from [[ch:call-workflow-loop]]: a model that retries the same broken call forever never stops asking for tools.

## Offer a few tools shaped like the work, with clear names and results worth their tokens

Suppose your shop's API has three endpoints for orders, one to list a customer's orders, one to fetch an order and one to fetch a shipment, and you wrap each in a tool. To answer "where is my order?", the model must now call all three in the right order, carry ids from one result into the next call, and read three payloads, most of whose fields it never needed. Anthropic calls this pattern "a common error": "tools that merely wrap existing software functionality or API endpoints" [@anthropic-writing-tools]. Its advice runs the other way: "We recommend building a few thoughtful tools targeting specific high-impact workflows". The `get_order_status` tool of [[lst:tool-ours]] and [[lst:tool-adk]] is that shape in miniature. It takes the one thing the model knows, an order id, and returns the one thing the customer asked, its status.

Anthropic's post gives three consolidations of the same kind:

- `schedule_event`{checked=row-41}, which "finds availability and schedules an event", in place of `list_users`{checked=row-41}, `list_events`{checked=row-41} and `create_event`{checked=row-41};
- `search_logs`{checked=row-41}, which "only returns relevant log lines and some surrounding context", in place of `read_logs`{checked=row-41};
- `get_customer_context`{checked=row-41}, which "compiles all of a customer's recent & relevant information all at once", in place of three lookups by id.

Each consolidated tool moves work out of the model's context and into your code, where looping, joining and filtering cost nothing in tokens. The post also warns that "Too many tools or overlapping tools can also distract agents from pursuing efficient strategies."

Consolidation stops at the side effect. A tool that both reads an order and refunds it cannot be marked read-only, and the marking matters: in the Claude Agent SDK, `readOnlyHint`{checked=row-44} "Controls whether the tool can be called in parallel with other read-only tools" [@claude-agent-sdk-custom-tools]. A refund also needs a gate that a lookup does not, as [[ch:approvals-guardrails-and-injection]] shows. We recommend splitting tools by what they change first, then consolidating within the reading tools and within the writing tools.

Names matter once tools come from more than one place, because a model choosing between two tools called "search" has only their descriptions to go on. Anthropic recommends namespacing, "grouping related tools under common prefixes", by service, such as `asana_search`{checked=row-46} and `jira_search`{checked=row-46}, and by resource. The Claude Agent SDK namespaces every tool it gets over MCP, as [[lst:claude-allowed]] shows. Our SDK has no MCP client of its own, so this listing has no tab of ours; our harness has one, which [[ch:tools-at-scale]] lists.

:::listing[A namespaced tool: the server's name becomes part of the tool's]{#claude-allowed file="verify/claude-agent-sdk/examples/02-custom-tool.ts" region="allowed-tools"}
::note[The tool from [[lst:tool-claude]] reaches the model as `mcp__weather__get_temperature`: the prefix "mcp", then the key you gave the server in `mcpServers`, then the tool's own name, joined by double underscores.]{#allowed}
:::

A result deserves the same care as a schema, because every token of it lands in the context and stays there for the rest of the run. Anthropic asks tools to "return only high signal information" and to drop "low-level technical identifiers". It reports that "merely resolving arbitrary alphanumeric UUIDs to more semantically meaningful and interpretable language … significantly improves Claude's precision in retrieval tasks by reducing hallucinations." For results that can grow, it suggests "some combination of pagination, range selection, filtering, and/or truncation with sensible default parameter values", and notes that Claude Code caps tool responses "to 25,000 tokens by default". A `response_format`{checked=row-49} input with "concise" and "detailed" values lets the model choose. In the post's Slack example, the concise form used about a third of the tokens of the detailed one.

Pi splits a result in two: a Pi tool returns `content` for the model and `details` for your logs and interface, as [[lst:tool-pi]] does, so a record can carry everything you want to keep while the model reads one line. The rule is the one the last paragraph set: the model should see the fields that inform its next action, and your code should keep the rest.

## Identity comes from the signed-in session, never from the model

At :analogy[passport control]{#passport-control}, you can tell the officer any name you like. The officer reads your passport instead, a document someone else issued and the officer can check against your face, and your claim at the desk changes nothing. Ada's ticket from the start of this chapter is a claim at the desk. When a lookup takes an email argument, the model decides whose record to read, and it decides from text that Ada wrote.

The trouble starts with where arguments come from. Every argument in a tool call is text the model wrote after reading its whole context: the user's message, earlier tool results, perhaps a web page or an email a tool fetched. Some of that text comes from people other than the signed-in user, and some may carry instructions planted for the model to follow, the attack called prompt injection. So any argument that names whose data a tool reads or changes is a choice made under the influence of whoever wrote the context. OWASP's guidance on excessive agency names the fix in two rules: run extensions "in user's context", so that actions "taken on behalf of a user are executed on downstream systems in the context of that specific user", and "[i]mplement authorization in downstream systems rather than relying on an LLM to decide if an action is allowed or not" [@owasp-llm06-excessive-agency].

In code, the fix has two halves. First, the schema loses its identity field: a lookup of the signed-in customer's orders asks for no customer at all. Second, the tool's function reads the identity from trusted context, a value your code set from the authenticated session and handed to the tool outside its arguments. The model cannot write that value, and it sees it only if your code chooses to show it. Each SDK in this chapter offers a route, though they differ in how much they give you, as [[tbl:trusted-context]] shows.

:::table[What a tool's function receives beside the model's arguments, and where the identity can come from]{#trusted-context}
| SDK | What the function receives beside the arguments | Where the signed-in user's identity comes from |
| --- | --- | --- |
| Our SDK | A `ToolContext` with the run's id, the call's id, an abort signal, the nesting depth, a clock, a progress `update`{checked=row-127} and `app` | The `app` value your code passes to `run()`, built for each request from the signed-in session; the SDK sends it to no model request, event or saved context |
| OpenAI Agents SDK | A `RunContext` that wraps an object your code passed to the run | A field your code puts in that object when it starts the run; the SDK does not send the object to the model |
| Google ADK | A `Context` with the session's user id, session id and state | The user id your code passes when it runs the agent, and state such as a "user:customer_id" key that your code writes when it creates the session |
| Pi | A context with fields such as the working directory, the session manager and the model, but none for your own user | A value the function closes over, because your code builds the tool for each signed-in session |
| Claude Agent SDK | A second argument that its types declare only as unknown | A value the handler closes over, because your code builds the in-process MCP server for each request |
:::

The OpenAI Agents SDK is the most explicit about the boundary. Its documentation says the object behind `RunContext` "is not sent to the LLM. It is purely local", and lists "Data about the run (user name, IDs, etc.)" among its uses [@openai-agents-context]. The same page warns against a tempting shortcut. Hiding a tool from the model with an `isEnabled`{checked=row-58} check decides which tools the model sees, but those checks "run before the model produces tool or handoff arguments, so they cannot authorize a model-generated argument or resource selection". The authorization belongs inside `execute`.

Our SDK's example and two of our capstones already work this way, and their checks show it. Both listings below show a lookup that takes the customer from trusted context, never from the model.

::::tabs
:::listing[Our SDK]{#adk-identity-ours file="packages/sdk/examples/07-identity-tool.ts" region="lookup-customer" replay}
::note[The schema is an empty object, so the model has no field in which to name a customer, and any key it sends anyway is dropped before `execute` runs.]{#no-identity}
::note[The customer id comes from `ctx.app`, the value the run was started with, and never from the model's arguments. A run started without `app` gives its tools `undefined`, so the tool refuses with a clear message, and a resumed run must pass `app` again.]{#from-app}
::note[The run's `app` is the session of the request being served. Each request starts its own run, so each gets its own `app`.]{#per-request}
:::
:::listing[Google ADK]{#adk-identity file="verify/google-adk/examples/08-triage-agent.ts" region="lookup-customer" replay}
::note[The schema is an empty object, so the model has no field in which to name a customer, and any key it sends anyway is dropped before `execute` runs.]{#no-identity}
::note[The customer id comes from the session's state, which your code wrote when it created the session, and never from the model's arguments.]{#from-state}
:::
::::

Both replays show a model asking for another customer's record while the tool serves the signed-in one. In our replay, the lookup serves Ada's ticket, and the scripted model tries to smuggle in Bob's id, "cust-7", anyway. The call arrives as `{ "customerId": "cust-7" }`, the plain Zod object drops the extra key, and the result holds Ada's record under "cust-42". The replay then serves a second request, from Bob's session, whose own `app` gives the same tool Bob's record, although its model asks for Ada's. The checks confirm that each lookup ran for the signed-in customer and that the other customer's record never reaches the model.

In ADK's capstone, `lookup_customer` reads "user:customer_id" from session state, a key the app wrote when it opened the ticket's session. In its replay, the call arrives as `{ "customerId": "cust-999" }`, the result holds Ada's record under "cust-42", and its checks confirm the same two facts.

Do not read the dropped key as the defence, though. A schema that kept unknown keys would pass the smuggled id to the function, which would still be safe only because it never reads it. The defence is that identity comes from the session.

The Copilot capstone, our triage agent on the GitHub Copilot SDK, has a `lookup_orders`{checked=row-60} that takes the route that [[tbl:trusted-context]] gives Pi and the Claude Agent SDK: it closes over a customer object "set by our auth layer" and ignores the id its mock sends (`verify/copilot-sdk/examples/09-triage-agent.ts`). Copy that pattern, but not where it keeps the customer. Its `customer`{checked=row-75} is a constant at the top of the file, which is safe only because the script serves one made-up customer. A server must build the tool, or the object it closes over, for each request, from that request's authenticated session. A tool built once at module level hands one user's identity to every request. A tool that closes over one shared variable, which each request overwrites, is worse, because two overlapping requests can each read the other's user.

Our SDK's `app` removes the first danger for the tool: one `lookup_customer`, defined once, serves both requests in [[lst:adk-identity-ours]], because each run carries its own `app`. The rule moves to the value you pass, which you must still build for each request from its authenticated session [@buildanagent-sdk-hooks]. Pass `app` to every run you resume, too: `ctx.app` is `undefined` when the caller passed no `app`, and that includes each `continueRun()` call that leaves it out.

Some tools cannot drop every id, because the model has to say which record it means. One of the six capstones from the opening offers `lookupOrder({ orderId })`{checked=row-76}, and an order number is a fair thing for a customer to type. Such a tool keeps the id and checks it against the session. Its `execute` loads order 4417, compares the order's customer with the signed-in customer, and returns "No order 4417 was found for this customer" instead of the record. It returns that same message when no order 4417 exists at all, so the model, and anyone steering it, cannot tell another customer's order from a number nobody uses. OWASP states the rule in general form: "Enforce the complete mediation principle so that all requests made to downstream systems via extensions are validated against security policies" [@owasp-llm06-excessive-agency]. Where you can, put that check in the downstream system itself, such as a query that fetches only the session customer's orders. Then even a tool that forgets the check cannot read another customer's order.

One difference matters more than the likeness. A traveller carries the passport and hands it to the officer. In an agent, the model never holds the passport at all: your code reads the identity from the signed-in session and gives it straight to the tool, so nothing the model writes, and nothing written to the model, can stand in for it. For Ada, the fixed lookup takes no email, returns her own plan and tickets, and has no way to fetch Bob's. If the model asks about Bob anyway, the reply should follow the error section's advice: the tool reads only the signed-in customer's account, so the request should go to a person.

The contract this chapter set out to write has four clauses. The model reads a name, a description and a schema, and you offer it few tools shaped like the work; the SDK checks every argument before your function runs; each failure comes back as a note that says what to try next; and whose data a tool touches is decided by the signed-in session, never by a sentence in a ticket.

## Key points

- A tool is a contract between your code and a model that cannot see your code, and a tool that asks the model whose data to read is a design mistake that no prompt fixes.
- The model learns a tool from its name, description and schema, and the SDK checks every argument against the schema before your function runs. That check tests types, not truth, so your function still has to confirm that a value is real and belongs to the user.
- By default, a failed call comes back to the model as a result it can read, with exceptions we found in the OpenAI Agents SDK: a tool that declares an output schema, and a failed asynchronous schema check.
- We recommend writing each error to say what to try next and, where a wrong step is likely, what not to do.
- The OpenAI Agents SDK's default error returns a fixed message that hides the cause on purpose. Pi, Google ADK, the Claude Agent SDK and our SDK pass the cause through by default, and ours lets a tool hide it.
- Offer a few tools shaped like the work, not one tool per endpoint. We recommend splitting tools by what they change first, then consolidating within the reading tools and within the writing tools.
- Give tools clear names, namespaced once they come from more than one place, and return results worth their tokens: the fields that inform the model's next action.
- Identity comes from the signed-in session, never from the model: leave it out of the schema, and let the function read it from trusted context that your code builds for each request.
- Where the model must name an id, such as an order id, keep it in the schema and check it against the session, with the same reply for "not yours" and "doesn't exist"; where you can, put that check in the downstream query.

## Exercises

1. **Write an error that says what to try next, and watch the retry.**

   In `verify/openai-agents-sdk/examples/02-function-tool.ts`, make `execute` throw for any city but "Lisbon" before it records the call in `calls`. Script the model to call `get_weather` with "Lisboa", then "Lisbon", then to answer.

   :step[Predict] What does the model read after the first call? Write your prediction as a `check()` on the model's second request, at the end of the file. Just above it, add a `console.log` of `model.calls[1].request.input.at(-1)`{checked=row-168}, so Run shows the real answer even when your check fails.

   :step[Run] Press Run and open Console under the results. A wrong prediction stops the run. Run lists your check last as Failed, and the checks after it do not run. To compare with the unedited run, see [[lst:weather-run]].

   :step[Change] Add an `errorFunction`{checked=row-31} that returns the error's message and the advice to use the city's English name. Update your check and press Run again.

   :step[Answer] What changed in the console, and what would a real model now have to go on? Press Reset file in the card to put the file back.

   Working in a clone instead? Run `pnpm test` in `verify/openai-agents-sdk`, read the first result the model got in `results/transcripts/02-function-tool.json`, and restore both files with `git checkout`.
2. **Take identity out of the schema.**

   In `verify/google-adk/examples/01-function-tool.ts`, give the session a "user:customer_id" of "cust-42" where the example creates it with `createSession`{checked=row-56}. Script the model's first call to send `{ orderId: "B-7", customerId: "cust-999" }`.

   :step[Change] Change `execute` to take ADK's `Context` as its second argument and read the customer from its state. Return an error that follows this chapter's advice for any order that customer does not own, and treat "B-7" as such an order.

   :step[Predict] Which keys does `execute` receive, and what does the model read? Write both as `check()` calls above the file's own checks, then press Run. A check of yours that fails stops the run before the file's own checks, so fix it first.

   :step[Answer] Which of the file's own checks now shows as Failed, and why is that failure correct? Press Reset file in the card to put the file back.

   Prefer a terminal? Run `pnpm test` in `verify/google-adk`, where the failed check stops the run, and restore the file with `git checkout`.
3. **Redesign a set of tools on paper.**

   A shop exposes `list_orders(customer_email)`{checked=row-66}, `get_order(order_id)`{checked=row-66} and `refund_order(order_id, amount)`{checked=row-66} to its support agent. Rewrite the set for an agent that serves the signed-in customer: say how many tools you keep and why, and name each one with a namespace.

   Write each schema without an identity field, and write the error each returns when the order belongs to someone else. Which of your tools can be marked read-only?
