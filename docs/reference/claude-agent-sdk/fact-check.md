# The Claude Agent SDK docs match the package: a four-tier fact-check

A developer who copies an example from SDK docs needs it to compile and run against the release they installed. To test that promise, I checked all 32 pages under `code.claude.com/docs/en/agent-sdk/`, fetched on 2026-12-29, against `@anthropic-ai/claude-agent-sdk@0.3.355` and its bundled CLI. The first round, in November 2026, checked 0.3.327; [the update note](#update-to-03355-2026-12-29) lists what changed. Four automated tiers did the checking: type-checks, mock-model runs, an API-surface diff and behavioral tests. All of them live in [`verify/claude-agent-sdk/`](../../../verify/claude-agent-sdk/), with raw output in `verify/claude-agent-sdk/results/`. The docs passed. Across 391 TypeScript blocks, no complete example contradicts the package's types, and every behavior we tested matched its description. The problems I found are small: one racy example, examples that need placeholder values, reference gaps, and an isolation leak through inherited environment variables.

## Reproduce the checks in two commands

```bash
pnpm install              # at the repo root: installs every harness
cd verify/claude-agent-sdk
pnpm run fetch-docs       # mirror the docs (gitignored, © Anthropic)
pnpm run verify           # extract -> type-check -> run docs examples -> API diff -> our tests
```

## Tier 1: every TypeScript block compiles, apart from intentional fragments

I compiled each of the 391 ```` ```typescript ```` blocks from 28 pages on its own, against the pinned package, with `tsc` 7 in strict mode. A script then sorted the errors into kinds (`scripts/typecheck-examples.mjs`). Only one block failed for an API reason, and that failure comes from the platform rather than the docs:

| Status | Blocks | Meaning |
|---|---|---|
| pass | 235 | Compiles cleanly; 95 of these import the SDK |
| fragment | 123 | Uses names defined elsewhere on its page; no API errors |
| signature | 13 | Reference-style signatures without bodies, from `typescript.md` |
| documented-removed | 11 | `typescript-v2-preview.md` shows `unstable_v2_*` APIs that it says 0.3.142 removed, and the package agrees |
| syntax | 8 | Intentional partial snippets, such as a `return` outside a function |
| api-mismatch | 1 | `typescript.md:39` imports the macOS binary package `@anthropic-ai/claude-agent-sdk-darwin-arm64/claude`, which Linux installs omit |

## Tier 2: 70 of 88 complete examples run against the mock API

I ran every block that looked complete and passed Tier 1, 88 in all, with the real SDK and its bundled CLI (`scripts/run-examples.mjs`). `ANTHROPIC_BASE_URL` pointed each run at the mock API, a local mock of the Anthropic Messages API (`scripts/mock-anthropic.mjs`). Each block also got a fresh temp `cwd`, files from `fixtures/`, an allowlisted environment and a 60-second timeout. In four blocks, the harness replaced placeholder paths such as `/path/to/repo` with the temp directory. The 18 runs that fell short failed for reasons outside the docs' control:

| Outcome | Count | Notes |
|---|---|---|
| ran | 70 | Exited 0 after at least one model request |
| exited-no-model-call | 8 | Define tools without calling `query()` (6), resume the placeholder session id `"..."` (1), or enable the sandbox on a host without bubblewrap (1). That last block (`typescript.md:6372`) stops with "Sandbox required but unavailable", as its comment predicts, because `failIfUnavailable` defaults to true |
| skipped | 6 | Need an external MCP server process or a remote URL (5), or Bedrock or Vertex (1) |
| error | 4 | `hosting__03` and `hosting__04` reference `declare const` placeholders; `sessions__03` resumes `"..."`; `streaming-vs-single-mode__03` has a race (finding F3) |

This tier has one deliberate limit. The mock API calls custom `mcp__*` tools, `ToolSearch` and `StructuredOutput`, but never Bash, Edit or other built-in tools, so docs code can't change the host. For most doc examples, a pass therefore shows that the CLI accepts the configuration and completes the loop. A pass doesn't show that built-in tools behave as described, and only one doc example reached a tool call.

## Tier 3: the reference omits some exports but contradicts none

A script compares `typescript.md` with `sdk.d.ts` and `sdk-tools.d.ts` (`scripts/factcheck-api.mjs`). In every surface it checks, the package contains everything the docs describe, apart from entries the docs themselves mark as removed or as belonging elsewhere. The differences run one way: the package has more.

| Surface | Docs | Package | Differences |
|---|---|---|---|
| Permission modes | 6 | 6 | None |
| Hook events | 34 | 35 | The reference omits `PreSkillShellCommand`, which fires before a skill or command runs a shell command written in its text |
| `SDKMessage` members | 40 | 40 | None |
| `Options` fields | 68 | 72 | The reference omits 5 fields (below). The docs list `outputStyle` but correctly mark it "Not an `Options` field" |
| Exported functions | 17 | 25 | The reference omits 8 functions (below). `results/factcheck-api.json` counts only 13 as documented, because the script reads headings and the reference lists four alpha functions in a table |
| Built-in tool input schemas | 40 | 42 | Names differ by convention: docs `Edit`, `Read` and `Write` map to `FileEdit*`, `FileRead*` and `FileWrite*` types. The docs keep entries for the removed `REPL` and `TaskOutput` tools, with removal notes that match the package. The reference omits 4 schemas: `OfferChromeSetup`, `ProposeGoal`, `ProposeSkills` and `ReadNotifications` |

**The five omitted `Options` serve niche or multi-client setups.** The package documents each one in JSDoc:
- `mcpServersDelivery` and `pluginDelivery` take `'argv' | 'initialize'`. For MCP servers the default is `'initialize'` since 0.3.333, a breaking change for apps that start their own Claude Code older than 2.1.326 ([changelog](https://github.com/anthropics/claude-agent-sdk-typescript/blob/main/CHANGELOG.md)).
- `onUserDialog`, `supportedDialogKinds` and `perTaskStopAffordance` handle dialogs and background-task stopping when several clients share a session.

**The eight omitted functions cover sessions and alpha features:**
- `archiveSession`, `unarchiveSession` and `deleteSession` manage sessions; only `session-storage.md` mentions `deleteSession`.
- `getSubagentMessages`, `listSubagents` and `foldSessionSummary` appear in `session-storage.md` but not in the reference.
- `importSessionToStore` and `filterEscalatingDefaultMode` carry `@alpha` tags.

## Tier 4: every behavioral claim we tested held

Ten programs in `verify/claude-agent-sdk/examples/` assert documented behavior against the mock API, and all ten pass:

| Claim (doc page) | Test | Result |
|---|---|---|
| A run yields `system/init` first and ends with a `result` carrying `session_id`, `total_cost_usd` and `num_turns` (agent-loop) | 01 | ✅ |
| Custom tools receive Zod-validated args and appear as `mcp__<server>__<tool>` (custom-tools) | 02 | ✅ |
| Unlisted tools fall through to `canUseTool` (permissions, step 6) | 03a | ✅ |
| `allowedTools` approves before `canUseTool`, and the SDK warns `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED` (permissions) | 03b | ✅ |
| `disallowedTools` wins even in `bypassPermissions`, and `canUseTool` never runs (permissions, step 2) | 03c | ✅ The CLI removes the tool from the model's list entirely |
| A `PreToolUse` hook `deny` blocks a tool that `allowedTools` would approve (permissions, step 1) | 03d | ✅ |
| A hook `allow` leaves deny rules in force (permissions, step 1) | 03e | ✅ |
| `dontAsk` denies without calling `canUseTool` (permissions, step 6) | 03f | ✅ |
| Exhausting `maxTurns` yields `error_max_turns` without `result` text, and `query()` then throws "Reached maximum number of turns" (agent-loop) | 04 | ✅ |
| Structured output goes through the `StructuredOutput` tool and lands on `result.structured_output` (structured-outputs) | 05, 07 | ✅ |
| The SDK validates schemas as draft-07 and rejects Zod's default 2020-12 output (structured-outputs) | 05, first draft | ✅ The CLI exits 1 with `--json-schema is not a valid JSON Schema` |
| `resume` keeps the session id and sends the earlier turns (sessions) | 06 | ✅ |
| `tools: []` removes the built-in tools (custom-tools) | 07 | ✅ |
| Tool search runs by default behind an `ANTHROPIC_BASE_URL` gateway and defers MCP tools behind `ToolSearch` (tool-search) | 08 | ✅ MCP tools stayed out of the initial list until `ToolSearch select:` loaded them |
| A skill's name and description are in the first request, and its body arrives after the `Skill` tool runs (skills) | 09 | ✅ |
| With no `canUseTool` callback to ask, a call that no rule allows never runs, and `permission_denials` in the result records it (agent-loop, permissions) | 10 | ✅ The model reads the refusal as an error result |
| `hosting.md` claims about resources, `SessionStore` and limitations | — | Checked by reading only; see `docs/research/fact-check-2026-11-18.md` |

## Five findings: one fixed SDK error, one racy example, two doc gaps and one isolation lesson

**F1. A missing `cwd` produced a misleading SDK error, and 0.3.355 names the real cause.** With `cwd: "/does/not/exist"`, `query()` in 0.3.327 threw: *"Claude Code native binary at … exists but failed to launch. This usually means the binary does not match this system's libc…"*. The real cause was the missing directory. In 0.3.355 the message starts the same way but ends: *"The spawn failed (ENOENT) because its working directory does not exist: /does/not/exist. Check options.cwd."* `troubleshooting.md` now lists this cause too.

**F2. Placeholder values make complete-looking examples fail at runtime.** Several runnable-looking blocks work only after you replace values such as `/path/to/repo`, `/work/session-a`, the session id `"..."` or `declare const prompt`. The docs present these blocks as templates, which is reasonable, but a straight copy and paste fails, sometimes with F1's error.

**F3. The interrupt example crashes when the model answers quickly.** In `streaming-vs-single-mode.md:239`, a `setTimeout` calls `interrupt()` three seconds after `init`. When the conversation finishes first, `interrupt()` rejects with `Query closed before response received`. Because the async timer callback has no `try`, that rejection goes unhandled and crashes the process. Wrapping the call in `try`/`catch`, or skipping it once the result arrives, fixes the example.

**F4. The reference omits 18 items the package exports.** Tier 3 lists them: 8 functions, 5 options, 4 tool schemas and 1 hook event. Many carry `@alpha` tags or serve niche setups.

**F5. Inherited environment variables leak host configuration into the CLI.** The first harness passed `process.env` to each run. On this cloud host, the spawned CLI then offered the host's extra deferred tools, such as `ListPlugins` and `SuggestConnectors`, even with a private `CLAUDE_CONFIG_DIR` and `settingSources: []`, and it called the host's agent-proxy endpoint. After the runner switched to an allowlisted environment (`PATH`, a temp `HOME`, `TMPDIR`, `LANG` and the mock settings), those tools and that request disappeared, and the host has no managed-settings file. The inherited environment was therefore the cause. Production deployments should build the CLI's `env` from an allowlist and audit `init.tools`.

## Update to @anthropic-ai/sdk 1.8.0 (2026-11-23)

The weekly update job moved the harness's `@anthropic-ai/sdk` from `0.129.0` to `1.8.0`, a major release published 2026-11-10 (PR #372). The package under test, `@anthropic-ai/claude-agent-sdk`, stays at 0.3.327. It declares `@anthropic-ai/sdk >=0.93.0` as a peer dependency, so 1.8.0 satisfies it. The owner merged #372 before this sweep, so this section follows the merge. I compared the committed results before the bump (commit `a393130b`, the parent of #372's merge commit) with the merged ones, block by block.

| Measure | 0.129.0 run | 1.8.0 run |
|---|---|---|
| Blocks type-checked | 385 | 385, same ids |
| Type-check status or error list changed | n/a | 0 blocks |
| Doc blocks that ran, skipped, exited without a call, errored | 69 / 6 / 8 / 4 | 69 / 6 / 8 / 4 |
| Doc blocks whose outcome, exit code, request count or tool-result count changed | n/a | 0 |
| Own examples that ran | 10 of 10 | 10 of 10 |
| Transcripts under `results/transcripts/` | n/a | unchanged |

- **The line numbers moved because the docs did, not the SDK.** The bump commit's `typecheck-docs.json` and `run-docs.json` shift `line` values and three blocks (`typescript__60`, `__158`, `__180`) grew by one or two lines. Those pages come from the regenerated live-site mirror. Ignoring `line` and `lines`, no block changed its status or its error codes and messages.
- **Other run-to-run noise.** Machine paths, timings, session ids and node process ids differ in `run-docs.json` and `run-examples.json`. `03-permission-order.ts` shows 14 model requests in the merged file against 13 before. The cause is who ran it, not the SDK: the earlier file came from a local run as root, and the update job's file from CI as a non-root user. The CLI refuses `bypassPermissions` as root, so query c) never reaches the model in a root run (verify README, "Transcripts"). A root run on 1.8.0, which I repeated here, gives 13 again.
- **The peer is not on the request path.** The package imports `@anthropic-ai/sdk` only in `sdk.d.ts`, for the types `BetaMessage`, `BetaRawMessageStreamEvent`, `BetaUsage` and `MessageParam`. Its JavaScript never loads it, and the bundled CLI makes the API calls, so the harness's mock Messages API still receives the CLI's requests. The 1.x client sends its key as `Authorization: Bearer`, where 0.x sent `x-api-key`, but that client never calls the mock. The mock, the harness scripts, the examples and the transcripts mention neither header, and the runner passes a placeholder `ANTHROPIC_API_KEY`.
- **The API-surface diff is unchanged.** `factcheck-api.json` differs only by its `checkedAt` time.
- **Nothing in the reference, skill or manual cites the peer's version or its types.** The manual's fact-check logs name `sdk.d.ts` for `claude-agent-sdk` only, which did not change.

## Update to 0.3.355 (2026-12-29)

The move to 0.3.355 broke no example. Updating for it, we corrected nine statements (✏️ below) and the counts in the tiers above. The weekly update job moved the harness from `@anthropic-ai/claude-agent-sdk` 0.3.330 to 0.3.355 and from `@anthropic-ai/sdk` 1.12.0 to 1.24.0 (PR #590). The type-check shows two new missing-name errors, both in fragments that use types defined elsewhere on `typescript.md`. The job's Linux run wrote the committed results. I fetched the docs again and repeated the run on macOS. The two runs differ in one doc block: the sandbox example runs on macOS, while the Linux host lacks bubblewrap.

| Claim | Verdict | Source |
|---|---|---|
| 0.3.355 has three items that Claude's docs name and 0.3.330 lacks: the hook event `Interrupt` (since 0.3.335) and the options `askWhenAutoModeCannotCheck` (0.3.339) and `settingsDelivery` (0.3.345) | ✅ | `sdk.d.ts`: `Options` and `HOOK_EVENTS`; the changelog; `results/factcheck-api.json` |
| The package adds the hook event `PreSkillShellCommand`, which the reference omits, and the alpha functions `copySubagentsForFork`, `copyTranscriptForFork`, `loadRemoteControlHost` and `readUsageStats`, which it documents in a table | ✅ | `results/factcheck-api.json`; changelog 0.3.332 for the hook; `typescript.md`, "Alpha functions for session forks, Remote Control, and usage stats" |
| The tool schemas `ClaudeDesign` and `SendFeedback` left the package | ✅ | Changelog 0.3.339 and 0.3.347; `sdk-tools.d.ts` |
| The reference now lists `SDKSessionWritesLostMessage`, which it omitted before | ✏️ | `typescript.md`, "SDKSessionWritesLostMessage" |
| `mcpServersDelivery` defaults to `'initialize'` | ✏️ | Changelog 0.3.333; `sdk.d.ts`, `@default 'initialize'` |
| The error for a missing `cwd` names the directory (F1) | ✏️ | A probe with `cwd: "/does/not/exist"` on 0.3.355; the changelog doesn't mention the change |
| Patch releases can include breaking changes, so read the changelog before each update (guide §2) | ✏️ | `hosting.md`; the guide said to take patch releases freely |
| A plugin's mod, and `auto`, `plan` and `bypassPermissions` mode, can each approve an `always_ask` call before `canUseTool` runs, on the conditions in guide §7 | ✏️ | `permissions.md`, step 3; `typescript.md`, "`permission_policy` values" and "Permission modes that can approve an `always_ask` call" |
| The SDK also reaches Claude through Microsoft Foundry (guide §1) | ✏️ | `quickstart.md` |
| The TypeScript package ships a session-store conformance suite, `runSessionStoreConformance` in `@anthropic-ai/claude-agent-sdk/testing`, tagged `@alpha` | ✏️ | `testing.d.ts`; changelog 0.3.345; `session-storage.md` |
| Only TypeScript has a `persistSession` option; Python reaches the same result with `CLAUDE_CODE_SKIP_PROMPT_HISTORY=1` in `env` (TypeScript parity) | ✏️ | `session-storage.md`, "The Python SDK has no equivalent option"; `sessions.md`. We used to say the docs mark the option TypeScript-only |
| Ten examples, not seven, back the **[verified]** claims (guide §16, Tier 4) | ✏️ | `verify/claude-agent-sdk/examples/`; `results/run-examples.json` |
| The CLI rejects a draft 2020-12 schema and exits with code 1 (guide §9) | ✅ | A probe with `z.toJSONSchema()`'s default output on 0.3.355 |
| The transcripts changed only in their version fields and in the model id, `claude-opus-5-5` to `claude-opus-5-6`: our examples name no model, and the bundled CLI's default moved | ✅ | `git diff` of `results/transcripts/`; the changelog for 0.3.354 calls Opus 5.6 "the new default" on Google Cloud's Agent Platform |

## TypeScript parity

Anthropic ships the SDK in TypeScript and Python, and the [TypeScript gap report](../../comparison/typescript-gaps.md#claude-agent-sdk-typescript-leads-python-and-trails-it-in-one-small-place) compares 0.3.355 with Python `claude-agent-sdk` 0.2.203. TypeScript is the richer package: it declares 35 hook events against Python's 10, plus runtime controls such as `applyFlagSettings`, which the docs mark TypeScript-only, and a `persistSession` option, for which Python needs an environment variable. Python leads in one small place: it can run the CLI as another OS user, which TypeScript leaves to `spawnClaudeCodeProcess`. That item doesn't touch the agent loop.

## Verdict: trust the examples, and test the edges yourself

The Claude Agent SDK docs hold up under automated checking. Their TypeScript examples compile against the release they describe, and their descriptions of the agent loop, the permission order, structured output and sessions match what the package does. A team can build on the examples directly, provided it substitutes the placeholder values (F2) and wraps `interrupt()` in `try` (F3). For features beyond the reference, such as session archiving and multi-client dialogs, read `sdk.d.ts` and rerun `npm run verify` after every SDK upgrade.
