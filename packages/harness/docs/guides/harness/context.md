# Context keeps a long conversation inside the window

How the harness rebuilds the conversation from the log and keeps it small with five layers, from a write cap to a summary.

You will see what the model reads on each turn and how the harness keeps a long conversation inside the model's window, the most text it accepts in one request. You need this when your agent runs tools with long output or talks for many turns.

## The model reads what the log holds

The context is everything one request sends to the model: the system prompt and the conversation so far. The window is counted in tokens, the units a model counts text in. A turn that passes no `history` builds its context from the log with `session.toContext()`, which returns the messages in order and the system prompt of the latest `turn_start` entry.

The harness shrinks the context the model reads and leaves the entries it wrote alone. One layer, the write cap, changes what a new entry holds: it stores a cut tool result in the log, and the full text goes to a spill store, which writes a file for each result when you use `fileSpillStore()`.

## Five layers keep the context small

`createContextPolicy()` builds the layers, and `createHarness({ ..., context })` applies them to every turn. A harness built with no `context` option runs none of the layers and sends the whole conversation each time. The defaults below apply inside a policy you build. Layers 1 and 2 call no model. Layers 3 to 5 ask a model for a summary. The budget is the number of tokens the context may reach before layer 3 summarizes it.

- **Layer 1, the write cap.** After each tool call, the write cap cuts a result that is over about 64 KiB, keeps the first part and saves the full text to the spill store.
- **Layer 2, masking.** Before each model call, masking shrinks older tool results to their first 500 characters and a line that says where the full text is.
- **Layer 3, the summary.** At the start of a turn whose context is over its budget, the summary layer replaces the older messages with a summary and keeps the newest ones as they were.
- **Layer 4, mid-turn.** Inside a turn, when a call would pass 90% of a small window, the mid-turn layer writes a summary and goes on from it.
- **Layer 5, overflow retry.** After the provider refuses a request as too large, the retry layer writes a summary and retries once.

In a policy, all five layers are on by default, except layer 4, which is on only for windows under 128,000 tokens. A single turn can fill a smaller window. Turn a layer off with `layers: { write_cap: false }` and the matching name.

Layer 1 saves the full text to a `spill` store, so a policy with the write cap on and no `spill` throws `invalid_context_options`. `fileSpillStore()` writes one file for each cut result. Layer 2 moves its cutoff once every eight messages, so the start of the request stays the same between moves. A provider's prompt cache, which reuses the unchanged start of a request it has already seen, therefore keeps hitting.

The budget of layer 3 defaults to the smaller of the model's window less 16,384 tokens and 200,000 tokens. The harness keeps about the newest 20,000 tokens word for word.

## Summarize a chat that outgrew its budget

This policy gives a chat a budget of 2,000 tokens, keeps the newest 300 tokens word for word and asks the summary to hold on to file names and error messages. A real agent keeps the default budget. The harness then uses the policy for every turn:

```ts title="compaction.ts"
const context = createContextPolicy({
  spill,
  budgetTokens: BUDGET_TOKENS,
  summarize: { tailTokens: TAIL_TOKENS, focus: "file names and error messages" },
});
const harness = createHarness({ registry: createToolRegistry(), model, system: "You help.", context });
```

The function below asks each question in one session and then reads the log for the latest `compaction` entry, which the harness writes when it replaces older messages with a summary:

```ts title="compaction.ts"
const session = await openSession({ ...log, key });
try {
  for (const input of questions) await runTurn(session, harness, { input });
  return await reportOn(session);
} finally {
  await session.close();
}
```

`reportOn()` reads that entry and counts the entries that come before the first one the summary kept:

```ts title="compaction.ts"
async function reportOn(session: Session): Promise<CompactionReport | undefined> {
  const entries = [];
  for await (const entry of session.playback()) entries.push(entry);
  // The latest compaction is the one the next request reads; an earlier one is already folded into its summary.
  const compaction = entries.findLast((entry) => entry.type === "compaction");
  if (compaction === undefined) return undefined;
  const { summary, tokensBefore, tokensAfter, firstKeptEntryId } = compaction;
  const replacedEntries = entries.findIndex((entry) => entry.id === firstKeptEntryId);
  if (replacedEntries === -1) throw new Error(`The compaction keeps entry ${firstKeptEntryId}, which the log lacks.`);
  return { summary, tokensBefore, tokensAfter, replacedEntries, logEntries: entries.length };
}
```

When two long questions fill the budget, the third turn starts with a summary. The report's `replacedEntries` counts the entries before the first kept one: the next request no longer reads them, and they stay in the log.

## A summary replaces entries in the context, not in the log

A summary never edits or removes an entry, and the entries it replaces stay readable in the log. The write cap is the one layer whose full text is outside the log: it is in the spill store. `session.toContext()` starts from the latest `compaction` entry: its summary as a user message, then the kept messages, then everything written after it. A re-run from an entry before the compaction rebuilds the original context from the file.

The summary call costs money, so the harness records it as a `usage` entry with the source `summary` before it writes the `compaction` entry. Set `summarize.capUsd` and the harness skips the summary when the session's spend plus the call's projected cost would pass the cap. A failed summary never fails the turn.

Next, see how the harness holds [tools](tools.md).
