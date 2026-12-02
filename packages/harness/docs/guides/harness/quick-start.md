# Harness quick start

Run two turns of one conversation on a harness that writes each turn to a log on disk, then read the log back.

You will run two turns, each a question and the agent's answer, on a harness that logs them to disk. You need this when an agent must remember a conversation between turns and between processes.

The harness wraps the loop of the SDK, the package that calls the model and runs its tools. The log is the file of entries in which the harness records each turn.

## Install the packages

The packages need Node 22.19 or later. The example imports a type from the gateway, so install both packages with the `alpha` tag, which npm serves for every release until the first stable one:

```bash
pnpm add @buildanagent/harness@alpha @buildanagent/gateway@alpha
```

The harness also needs a model to call. [Your first agent](https://docs.buildanagent.fyi/start/first-agent.md) shows how to make one from your own key. The example takes the model as an argument, so it never reads a key itself.

## Build the harness

A harness wraps the SDK's loop. You give it a registry of the tools the model may call, the model, and a system prompt, the standing instruction that starts every request. This harness has no tools yet:

```ts title="quick-start.ts"
const harness = createHarness({
  registry: createToolRegistry(),
  model,
  system: "You keep short notes for the user.",
});
```

## Open a session

A session is one conversation and its log. Its key is a user id and a session id together, so two users can each have a session named `chat-1`. Three parts hold the log. A store writes the entries to files, an index remembers which file is current, and a lock lets one process write at a time. This code puts all three in one folder:

```ts title="quick-start.ts"
const session = await openSession({
  store: jsonlStore({ dir: join(folder, "sessions") }),
  index: fileIndex({ dir: join(folder, "pointers") }),
  lock: fileLock({ dir: join(folder, "locks") }),
  key,
});
```

The store writes one JSON line for each entry, to `sessions/ada/chat-1.jsonl` when the key is `ada` and `chat-1`. Every line carries its own id and the id of the entry it follows, so the lines form a chain. A fork, which [Sessions](sessions.md) explains, branches that chain into a tree.

## Run two turns

A turn is one input and everything the agent does until it stops: the model calls, the tool calls and the answer. `runTurn()` runs one turn and writes it into the log. The second turn sends only its question. The harness rebuilds the earlier conversation from the log, so the second request to the model carries three messages: the first question, its answer and the new question:

```ts title="quick-start.ts"
const first = await runTurn(session, harness, { input: "Remember the codeword PELICAN." });
const second = await runTurn(session, harness, { input: "What was the codeword?" });
```

Each result's `answer` holds the text of the model's reply, such as "The codeword was PELICAN." for the second turn. A turn that ends without a text reply, such as one that pauses for an approval, has an `answer` of `undefined`.

The example closes the session in a `finally` block, so a turn that throws still releases the lock:

```ts title="quick-start.ts"
await session.close();
```

## Read the log

`session.playback()` yields the entries in order and reads the log without calling a model:

```ts title="quick-start.ts"
const entryTypes: string[] = [];
for await (const entry of session.playback()) entryTypes.push(entry.type);
```

**Output**

```text
{
  "answers": [
    "Noted: PELICAN.",
    "The codeword was PELICAN."
  ],
  "entryTypes": [
    "session_header",
    "env_stamp",
    "loadout",
    "message_block",
    "turn_start",
    "message_block",
    "message_end",
    "usage",
    "turn_end",
    "message_block",
    "turn_start",
    "message_block",
    "message_end",
    "usage",
    "turn_end"
  ]
}
```

The output is the JSON that `askTwice()` returns: the two answers, and the type of each log entry. The example's test runs the harness on a scripted model whose two answers are "Noted: PELICAN." and "The codeword was PELICAN.".

After two turns the log holds 15 entries. The first turn starts with three entries that the second turn does not repeat: `session_header` records the versions that ran, `env_stamp` records the environment, and `loadout` records the model and the tools. Each turn then writes the same six entries:

- `message_block`: the input you sent, written before the model runs.
- `turn_start`: the system prompt the turn used.
- `message_block`: the model's answer.
- `message_end`: the close of that message, with its model and stop reason.
- `usage`: the tokens and the cost of the model call.
- `turn_end`: the turn's stop reason and its step count.

A new process can open the same key with the same folder and run a third turn. The harness rebuilds the conversation from the 15 entries in the log, so that turn's request carries the two earlier questions and answers before the new question.

Next, see [what the harness adds to the loop](overview.md).
