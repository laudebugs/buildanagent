# The OpenAI Agents SDK docs match 0.25.0, apart from three errors

A developer who copies an example from the OpenAI Agents SDK docs needs it to compile and run against the release npm installed. To test that promise, I checked the docs at git tag `v0.25.0` against `@openai/agents@0.25.0`, published on 2026-12-21. The first check ran on 0.21.0 in November 2026, and this one reran every tier on 2026-12-31. The docs are 32 English pages, plus the 180 example files they embed through `?raw` imports. Four automated tiers did the checking: type-checks, offline runs, an API-surface diff and behavioral tests. All of them live in [`verify/openai-agents-sdk/`](../../../verify/openai-agents-sdk/), with raw output in `verify/openai-agents-sdk/results/`. The docs passed: no source has an API error, all 15 documented agent options and the `maxTurns` default match the package, and every behavior we tested works as written except two: the handoff tool's name, and Docker's in-container mounts, which 0.24.0 removed. With one wrong "required" mark, those are the only inaccuracies I found; the rest are omissions.

## Reproduce the checks in three commands

```bash
pnpm install              # at the repo root: installs every harness
cd verify/openai-agents-sdk
pnpm run fetch-docs       # mirror the docs from tag v0.25.0 (committed; MIT)
pnpm run verify           # extract -> type-check -> run docs examples -> API diff -> our tests
```

## Tier 1: 180 of 184 sources compile, and none has an API error

I compiled 184 TypeScript sources against the pinned packages with `tsc` 7 in strict mode (`scripts/typecheck-examples.mjs`). They were the 180 example files, 166 of which the pages show, and the 4 inline code blocks. To make every embedded file checkable, the harness also installs the optional packages the docs tell readers to add: `ai` and `@ai-sdk/openai` for the AI SDK extension, and `valibot` for the schema guide.

| Source | pass | fragment | api-mismatch |
|---|---|---|---|
| Example files (180) | 179 | 1 | 0 |
| Inline code blocks (4) | 1 | 3 | 0 |

The fragments depend on context outside them. Three inline blocks use a `session` or `agent` defined elsewhere on the page, and `voice-agents/serverAgent.ts` imports the `server-only` marker package. The clean result fits how the docs are maintained: the `examples/docs` package has a `build-check` script that runs `tsc --noEmit` over these files.

## Tier 2: 49 of 66 complete examples ran offline

I ran every example that imports the SDK, runs an agent, and passed Tier 1, 66 in all (`scripts/run-examples.mjs`). Each ran unmodified under a preload (`scripts/scripted-preload.mjs`) that replaces the default model provider with the SDK's own `ScriptedModel`, driven by a request-aware `modelResponder()`. Each run also got a temp working directory, an allowlisted environment with tracing disabled, and a network guard that rejects any non-local `fetch`:

| Outcome | Count | Notes |
|---|---|---|
| ran, model answered | 40 | Includes tool calls, handoffs, approvals and seven sandbox-agent examples |
| ran, no model call | 9 | Five `testing/` examples drive their own `ScriptedModel`; four set up AI SDK UI streams or a server without running |
| skipped | 15 | Server-side sessions on the Conversations API (4), an explicit OpenAI client or model (4), external MCP servers (3), Docker or Codex (2), a real AI SDK model (1), a tracing API key (1) |
| error | 2 | `guardrails/guardrails-input.ts` and `-output.ts` assert that the guardrail trips; the scripted guardrail model answers `false`, so neither trips. Example 04 proves both tripwires with scripted input instead |

Two harness faults surfaced on the way, and both are fixed. First, `examples/docs/package.json` lacks `"type": "module"`, so the copied files compiled as CommonJS and top-level `await` failed. Upstream only type-checks these files, and a reader's project would be ESM, so the harness marks the copies as ESM. Second, sandbox agents expose `exec_command`, `write_stdin` and `view_image` as ordinary *function* tools, which my type filter allowed. A replay shows the earlier runs only ever called `view_image`, with a placeholder path, and never `exec_command`. The scripted model now denies those tools by name.

This tier has one deliberate limit. The scripted model calls only function tools you define, never hosted, computer, shell, apply-patch or sandbox tools. A pass therefore shows that a configuration loads and the loop completes, not that those tools behave as described. This tier is unchanged. Our own example, [`13-computer-use-approval.ts`](../../../verify/openai-agents-sdk/examples/13-computer-use-approval.ts), separately scripts raw `computer_call` items through `modelResponse()` and checks how the runner executes them and asks for approval (T40). Hosted, shell, apply-patch and sandbox tools stay unchecked here.

## Tier 3: every documented option exists, and a few package items are missing from the tables

A script compares the guides' option tables, event list and error list with the package's declarations (`scripts/factcheck-api.mjs`). The guides describe nothing that's absent from the package:

| Surface | Docs | Package | Differences |
|---|---|---|---|
| `Agent` options (`agents.mdx`) | 15 | 16 | `prompt`, which the docs dropped when OpenAI ended saved prompts; see F2 for `instructions` |
| `maxTurns` default (`running-agents.mdx`) | 10 | 10 | None |
| `run()` arguments (`running-agents.mdx`) | 17 | 20 | `outputGuardrailBlockedMessage` is missing from the table, but `guardrails.mdx` covers it; `runHandoffInputGuardrails` and `cooperativeCancellation` appear on no page |
| `RunConfig` fields (`running-agents.mdx`) | 21 | 23 | `outputGuardrailBlockedMessage` and `runHandoffInputGuardrails` again |
| Run-item stream events (`streaming.mdx`) | 9 | 10 | `compaction_item_created` appears on no page |
| Error classes (`running-agents.mdx` "Exceptions") | 8 | 11 | `InvalidToolOutputError` is documented in `tools.mdx`; `InvalidToolInputError` and `SystemError` appear on no page |

## Tier 4: ten of eleven documented claims held, and handoff naming differs

Nine programs in `verify/openai-agents-sdk/examples/` assert documented behavior on `ScriptedModel`, and all nine pass. Example 03 asserts the package's actual behavior, which differs from the docs:

| Claim (doc page) | Test | Result |
|---|---|---|
| A run returns `finalOutput` and `lastAgent`, and `instructions` become the system instructions (agents, running-agents) | 01 | ✅ |
| A function tool's `execute()` gets Zod-parsed arguments, and its result reaches the next request (tools, testing) | 02 | ✅ |
| A handoff is a tool; the specialist answers and becomes `lastAgent` (handoffs) | 03 | ✅ |
| "Refund Agent" gets the handoff tool `transfer_to_refund_agent` (handoffs) | 03 | ❌ The package produces `transfer_to_Refund_Agent` (F1) |
| Input and output guardrails throw their tripwire errors (guardrails) | 04 | ✅ |
| With `runInParallel: false`, a tripped input guardrail stops the run before the model is called (guardrails) | 04 | ✅ |
| `needsApproval` pauses the run; `RunState` serialises; `approve()` runs the tool once, `reject()` never (human-in-the-loop) | 05 | ✅ |
| A session carries history into the next run (sessions) | 06 | ✅ |
| A Zod `outputType` yields a typed `finalOutput`, and bad output throws `ModelBehaviorError` (agents, results) | 07 | ✅ |
| Exceeding `maxTurns` throws `MaxTurnsExceededError` with the run state (running-agents) | 08 | ✅ |
| `ScriptedModel`, `assertComplete()` and `tracingDisabled` keep tests offline (testing) | 01–09 | ✅ |

## Five open findings, three doc errors and two gaps, and one that upstream closed

**F1. Handoff tool names keep the agent name's case.** `handoffs.mdx:15` gives an example. "If you hand off to an agent called `Refund Agent`," it says, "the tool name would be `transfer_to_refund_agent`." In 0.25.0, `handoff(new Agent({ name: "Refund Agent" })).toolName` is `transfer_to_Refund_Agent`: the SDK replaces spaces but keeps the capitals. Code or guardrails that match on the documented name will miss. Set `toolNameOverride` when the name matters.

**F2. `instructions` is optional, though the docs mark it required.** The table in `agents.mdx` marks both `name` and `instructions` as required. `AgentOptions` requires only `name`, examples 02, 03 and 06 construct agents without `instructions`, and the SDK's JSDoc says only that it "strongly recommends" them.

**F3. The quickstart presents tracing as a feature but never says how to turn it off.** `tracing.mdx` documents the default. Tracing is on in Node.js, Deno and Bun, and each run's model calls, tool calls, handoffs and guardrails go to OpenAI's Traces dashboard. The quickstart's "View your traces" section says only that the SDK "automatically generates traces" and links the dashboard. The section omits that the data leaves your process and how to disable it. Teams that handle sensitive input should decide on tracing before their first run.

**F4. Eight package items appear on no page.** The `compaction_item_created` stream event and the `InvalidToolInputError` and `SystemError` classes exist in the package but in none of the 32 pages. Five newer items are missing too: `runHandoffInputGuardrails`, `mcpConfig.toolNeedsApproval` and the A2A entry point from 0.24.0, and `cooperativeCancellation` and `failureStage` from 0.25.0. The first of them matters most, because `guardrails.mdx:23` and `handoffs.mdx:94` still say that input guardrails run only for the first agent. A scratch run on 0.25.0 showed that the option runs the second agent's guardrail before its model is called. `outputGuardrailBlockedMessage` and `InvalidToolOutputError` are covered on other pages but missing from the option and error lists.

**F5 (closed in 0.25.0). One embed lived outside `examples/docs`.** `models.mdx` embedded `examples/basic/prompt-id.ts`, which a mirror that copies only `examples/docs` misses, as my first extractor did. Upstream deleted the file with saved prompts, and every embed now sits in `examples/docs`.

**F6. Docker no longer takes in-container storage mounts, but the docs still list them.** `sandbox-agents/clients.mdx:180` says that Docker supports storage mounts "with local strategies such as `inContainerMountStrategy()`", and lines 131 and 202 describe it too. Since 0.24.0 the package refuses: in a scratch run, `DockerSandboxClient.create()` with an S3 mount of that kind threw a `SandboxMountError` that begins "Docker does not support in-container storage mounts". Use `dockerVolumeMountStrategy()` with a volume driver, or mount the storage on the host and pass a trusted bind.

## U18 memory findings: a sandbox `memory()` capability the guide never covered (2026-11-19)

The retrieval and memory research (U18) read the memory typings of `@openai/agents-core` 0.21.0 (checked again on 0.25.0 in the update below) on 2026-11-19, and the owner approved recording what it found ([U18 report](../../research/memory/retrieval-and-memory.md#all-eight-sdks-retrieve-through-tools-six-ship-long-term-memory-and-none-expires-it-in-the-process); [SDK notes](../../research/memory/notes/sdks-claude-openai-vercel-langchain.md)). Both findings are gaps in our reference, not doc errors.

**M1. Sandbox agents have a long-term memory capability, separate from sessions.** `memory(args?: MemoryArgs)` (`agents-core/dist/sandbox/capabilities/memory.d.ts:58`) takes `read`, `generate`, `layout` and `store` options, and `MemoryStore` declares `read`, `write` and optional `delete` and `list` (`dist/sandbox/memory/storage.d.ts:16`). The docs say this memory "is separate from the SDK's conversational Session memory" and reads by recency: `maxRawMemoriesForConsolidation`, 256 by default, "limits how many raw memories Phase 2 includes in `raw_memories.md`", and "does not delete individual raw memory files or conversation summaries" (`source/docs/src/content/docs/guides/sandbox-agents/memory.mdx:13`, `:80`). Up to 0.22.0 the page said that Phase 2 "removes older ones", which read like deletion; neither release's selection code deletes a file (`agents-core src/sandbox/memory/storage.ts`). Until this finding, our guide covered sessions only.

**M2. No example tests sandbox memory.** Generation runs phase-one and phase-two models, so an offline test needs scripted models for both phases and a scripted sandbox. That test is plausible but has not been written, so every claim about `memory()` here rests on the typings and the docs.

## TypeScript parity

Python `openai-agents` is the SDK's primary implementation, so the [TypeScript gap report](../../comparison/typescript-gaps.md#openai-agents-sdk-typescript-lacks-storage-backends-the-voice-pipeline-and-developer-utilities) compares 0.25.0 with Python 0.29.0 at tag `v0.29.0`, published on the same day. The core loop is at parity: tools, guardrails, handoffs, approvals, MCP, tracing, realtime, sandbox agents and A2A all exist in both. The JavaScript package lacks eight Python features, among them the SQLite, Redis, SQLAlchemy and other database sessions, `EncryptedSession`, nested handoff history, the `VoicePipeline`, `run_demo_loop` and `draw_graph`. Two more are weaker: no run-level history limit, and five listed tracing integrations against Python's 31. In the other direction, only JavaScript has the browser WebRTC transport, the Twilio and Cloudflare realtime transports and the `aisdk()` bridge. Plan to write your own durable `Session`, because only memory and OpenAI-hosted sessions ship.

## Update to 0.22.0 (2026-11-22)

The weekly update moved the pin from 0.21.0 to 0.22.0 (docs tag `v0.22.0`, commit `8aeac0e`). Tiers 1 to 3 reran in full and tier 4 in part, and none changed its result:

- **Tier 1:** the same 182 sources, 178 pass and 4 fragments, with no API error. One example file changed: `extensions/ai-sdk-ui-message-stream.ts` gained an explicit return type.
- **Tier 2:** the same 66 runs, 41 with a model answer, 9 without, 14 skipped and 2 errors.
- **Tier 3:** the same counts in every row of the table (`results/factcheck-api.json`).
- **Tier 4:** examples 01 to 09 pass. Example 03 still shows the handoff tool keeping the agent name's case (F1), so F1 holds on 0.22.0. F2 and F3 were not rerun.
- **Docs text:** the only changed page is `guides/agents.mdx`, which gains a paragraph about `toolChoice: 'required'`: expose only read-only tools for a read-only request, because a forced call can change state, and the SDK clears the forced choice only after the agent has used a tool. The guide records it as a gotcha. No example runs it, so it rests on the docs alone.
- **Memory typings (M1):** `memory()` is still at `memory.d.ts:58` and `MemoryStore` at `storage.d.ts:16`, and both quoted docs lines are unchanged.
- **Not redone:** the TypeScript parity comparison, which stayed at 0.21.0 until the next update.

## Update to 0.25.0 (2026-12-31)

The weekly update moved the pin from 0.22.0 to 0.25.0 (docs tag `v0.25.0`, commit `95101be`). All four tiers reran in full. No example broke, and three counts changed:

- **Tier 1:** 184 sources instead of 182, because upstream added four example files and removed two. 180 pass, 4 are the same fragments, and none has an API error.
- **Tier 2:** 66 runs again: 40 with a model answer, 9 without, 15 skipped and 2 errors. The lost run is `basic/prompt-id.ts`, which upstream deleted. The new skip is `results/visibleChat.ts`, which builds its own OpenAI client. The two errors are the same guardrail examples as before.
- **Tier 3:** the docs now lack `prompt`, `runHandoffInputGuardrails` and `cooperativeCancellation`. The script used to read only the options that streaming and non-streaming runs share, so it missed the last one, which only a non-streaming run takes. It now reads the options of both kinds of run, and a test covers that. It still lists top-level names only, so it can't see `mcpConfig.toolNeedsApproval`.
- **Tier 4:** examples 01 to 09 pass, and so do 10 to 14. F1 still holds (03). F2 and F3 were read again on the pages and in the typings, and both hold.
- **New finding F6:** the sandbox clients page still offers a Docker mount strategy that 0.24.0 removed.
- **Docs text:** the pages now say that an agent's own `model` and `modelSettings` win over the runner's, that saved prompts ended on 2026-11-30, and that the memory limit selects but doesn't delete (M1).
- **Changed code we rely on:** `agents-core`'s changelog for 0.23.0 to 0.25.0 was read in full. The [guide](guide.md) records the changes that affect a reader, each with its version.
- **Parity:** compared again, with Python 0.29.0. One gap closed, because Python dropped its Runloop client too.

## Verdict: build from the examples, and check names before you match on them

The OpenAI Agents SDK docs are accurate enough to copy from. None of their 184 sources has an API error against 0.25.0, every documented option exists, and the loop, guardrails, approvals, sessions and structured output behave as written. Three errors remain: handoff tool names keep their case (F1), `instructions` is optional (F2), and Docker refuses a mount strategy that the docs offer (F6). A team can build from the docs' examples as written, provided it treats tracing as an explicit decision (F3) and reruns `pnpm run verify` at each upgrade.
