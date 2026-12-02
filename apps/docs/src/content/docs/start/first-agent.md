---
title: Your first agent
description: Build an agent that looks up an order with a tool, streams its answer and reports why it stopped.
---

You will build an agent that answers questions about orders. It looks an order up with a tool, streams its answer as the model writes it and tells you why it stopped. You need this to see the whole loop run once.

## Define the tool

A tool is a name, a description the model reads, an input schema and a function. This tool looks an order up in your own order store and returns its status:

```ts file="packages/sdk/examples/lookup-order-tool.ts" region="tool"
```

The schema checks the model's arguments before your function runs, so a bad order number never reaches your store.

## Make a model

The loop needs a model, which binds one adapter to one model id. You make the adapter with a key from your secret store, so the gateway never guesses a provider:

```ts file="packages/sdk/examples/make-model.ts" region="model"
```

## Run the agent

`run()` starts the loop. It sends your system prompt and the question, runs each tool the model calls and sends the results back. It goes on until the model answers without calling a tool. Iterate the run to read its events as they stream:

```ts file="packages/sdk/examples/order-agent.ts" region="run" output="packages/sdk/examples/output/order-agent.txt"
```

The output above comes from the example's test, which runs the agent on a scripted model in place of a real one. That model calls `lookup_order` for order 42 and then answers, and the text it streams reaches your `write` function piece by piece.

## Read why the run stopped

A run ends with a result, not an exception. Its stop reason says whether the model finished, hit the step limit or failed, and the agent turns each case into a message:

```ts file="packages/sdk/examples/order-agent.ts" region="result"
```

Next, learn [what the stream carries](/concepts/transcript-and-stream/).
