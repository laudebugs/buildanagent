# Cloudflare Agents docs: the SDK behaves as described, but its two doc sites drift from the 0.38.0 release

A developer who copies an example from the Cloudflare Agents docs needs it to compile and run against the release npm installed. To test that promise, I checked two doc sources against `agents@0.38.0`, `@cloudflare/think@0.26.1` and `@cloudflare/ai-chat@0.13.0`, on `ai@7.1.17`. The first source is the `cloudflare/agents` repo's own docs, READMEs and 20 linked examples at the release tags. The second is `developers.cloudflare.com/agents/`, which renders `cloudflare/cloudflare-docs` from a branch, mirrored at commit `e9e3246` (2026-12-24). Together they hold 195 pages with 2,019 TypeScript blocks. The first round ran on `agents@0.33.0` in November 2026, and the figures and findings below were checked again on 0.38.0 on 2026-12-29 ([what changed](#update-to-the-2026-12-29-pins)). Agents are Durable Objects, so every run happened inside Cloudflare's local runtime, `workerd@1.20261217.1`, through `miniflare@5.20261217.1`. Four automated tiers did the checking: type-checks, offline runs, an API-surface diff and behavioral tests. All of them live in [`verify/cloudflare-agents/`](../../../verify/cloudflare-agents/), with raw output in `verify/cloudflare-agents/results/`. The SDK held up well: 18 of 20 documented behaviors worked as written, no probed doc block failed in workerd, and every SDK member the docs call exists. The docs fared worse. Fifty-one blocks disagree with the release, two pages import names that no entry point exports, and five behaviors of the SDK and its types surprised us, two of them defaults.

## Reproduce the checks in three commands

```bash
pnpm install              # at the repo root: installs every harness, including workerd
cd verify/cloudflare-agents
pnpm run fetch-docs       # mirror both doc sources (committed; MIT, and CC-BY-4.0 for cloudflare-docs prose)
pnpm run verify           # extract -> type-check -> triage -> run docs examples in workerd -> API diff -> our tests
```

The triage step needs network to compare names with the `cloudflare/agents` main branch, and it leaves statuses unchanged when offline.

## Tier 1: 357 of 2,019 blocks compile as written, and 51 disagree with the package

I compiled every TypeScript block against the pinned packages with `tsc` 7 in strict mode, using the package's own `agents/tsconfig` settings (`scripts/typecheck-examples.mjs`). A block that fails only because a name is defined elsewhere on its page, or because it imports a package outside the pinned set, counts as a fragment.

| Source | Blocks | pass | fragment | syntax | other | ahead of release | api-mismatch |
|---|---|---|---|---|---|---|---|
| Repo `docs/agents` (55 pages) | 777 | 80 | 522 | 148 | 5 | 0 | 22 |
| Repo `docs/think` (13 pages) | 188 | 21 | 101 | 63 | 0 | 0 | 3 |
| Repo and package READMEs | 71 | 15 | 39 | 14 | 0 | 0 | 3 |
| cloudflare-docs pages | 983 | 241 | 611 | 96 | 10 | 2 | 23 |
| **Total** | **2,019** | **357** | **1,273** | **321** | **15** | **2** | **51** |

The 20 linked examples add 38 server-side files: 27 pass, and 11 are fragments that import packages outside the pinned set, such as `hono`, `chat` and `web-push`. The syntax blocks are deliberate snippets, such as option excerpts and bare method bodies. The 15 "other" blocks call undefined helpers, need modules outside the pin set such as `postal-mime` and `cloudflare:test`, or trip strict checks such as a missing return.

`scripts/ahead-of-release.mjs` marked two blocks `ahead-of-release`, because their missing names appear somewhere in main's sources. Neither holds on inspection. On main, `isUnauthorized` is still an internal helper, and `this.x402Client` is a field the block never declares, so both are doc errors (F11). Two of the script's api-mismatch blocks are not doc errors either. `scheduling.md:844` is an options excerpt (`new Scheduler({ callbacks?, retry?, … })`) whose `Scheduler` resolves to the DOM global, so its "Expected 0 arguments" is a syntax snippet's side effect. In `run-workflows.mdx:626`, `MyAgent` extends an `Agent` the block never imports, so "Type 'MyAgent' is missing the following properties from type 'Agent'" cascades from that missing import. The table keeps the script's counts, and the 51 in the heading counts the two `ahead-of-release` blocks as mismatches and leaves out these two.

`scripts/mismatch-causes.mjs` groups the 51 api-mismatch blocks by cause (`results/mismatch-causes.json`):

| Cause | Errors | Finding |
|---|---|---|
| helper-not-shown | 12 | Blocks call helpers they never define |
| call-shape | 13 | Arguments of the wrong shape in 10 blocks, among them the `AgentClient` options (F11) and the `Scheduler` options excerpt |
| untyped-client-or-row-state | 11 | F11 |
| wrong-import-path | 2 | F7, and the Code Mode name `generateTypes` |
| override-signature-mismatch | 7 | Overrides whose signatures drifted from the base class, including `formatAgentToolInput` (F11) |
| unknown-payload | 7 | Fields read from an `unknown` payload without narrowing |
| service-worker-globals | 9 | Push-notification pages typed against `window`, not a service worker |
| workflow-cascade | 2 | F7 |
| migration-before-code | 4 | Expected: the "before" code on migration pages |
| ai-sdk-v3-provider-types | 3 | F9 |
| typed-array-generics, workers-types-request-generic | 2 each | Type-parameter slips in push and webhook pages |
| route-handler-returns-null | 1 | F6 |
| other | 3 | An OAuth provider object literal missing required members, the `run-workflows.mdx:626` cascade, and `createBridgeProvider` in a deliberate "before" block (`think/tools.md:591`) |

## Tier 2: 181 of 225 complete doc blocks ran in workerd, and none failed

The runner takes every complete, type-clean block that exports something it can start, 225 in all, plus the 20 linked examples (`scripts/run-examples.mjs`). It skips the 39 blocks that need something the harness lacks. It bundles every other block, unmodified, with esbuild, binds every Agent class the block exports as a SQLite-backed Durable Object, and runs the block in workerd with `@ai-sdk/openai`, `@ai-sdk/anthropic`, `workers-ai-provider` and `agents/models/ai-sdk` pointed at `MockLanguageModelV4`. A doc block has no assertions, so the runner probes it. It sends each Agent one request, sends each chat agent one user message, and sends each `McpAgent` an MCP `initialize`.

| Outcome | Doc blocks | Linked examples | Notes |
|---|---|---|---|
| ran, model called | 12 | 3 | Chat agents, model pages, Code Mode, resumable streams |
| ran, no model call | 169 | 10 | Agents that served the probe without a 5xx |
| loaded | 2 | 0 | Modules that export nothing the probe can call |
| needs-network | 3 | 0 | MCP servers on the internet, such as `mcp.github.com`, refused by the harness |
| needs-binding | 0 | 3 | Browser Rendering, R2 or a secret the example's wrangler config names |
| skipped | 39 | 4 | Bindings the harness lacks (13), credentials (10), voice, payments and chat platforms (5), Browser Rendering (5), Workflows (3), `declare` placeholders (2), OAuth (1) |
| error | 0 | 0 | |

The probe is shallow. It never calls a block's own RPC methods, so "ran, no model call" means the block started and served its requests, not that every method in it works. The mock model calls only tools that a block defines. It refuses tools whose names suggest host access, such as `bash`, `write`, `edit` and `delete`, which also keeps it away from Think's workspace tools.

## Tier 3: every SDK member the docs call exists, but four imported names and one option do not

A script compares the names the docs use with the packages' declarations (`scripts/factcheck-api.mjs`, `results/factcheck-api.json`):

| Surface | Docs | Package | Differences |
|---|---|---|---|
| `this.…` members on `Agent`, `AIChatAgent`, Think and `McpAgent` | 153 names used | 163, 206, 292 and 186 members | None missing from the SDK. The 30 names the bases lack are 28 helpers the blocks never define, `this._refreshState`, which its page does define (F8), and `this.x402Client` (F11) |
| Imports from SDK modules | 217 names in 72 modules | | 4 names not exported: `AgentWorkflow` from `agents` (F7), `isUnauthorized` and `isTransportNotImplemented` (F11), and `createBridgeProvider` from Think, in a deliberate "before" block |
| Subpath exports | | | None missing (F12 is resolved) |
| `Agent.options` defaults (`agents/routing.md`) | 3 options | 12 in `AgentStaticOptions` | `sendIdentityOnConnect: true` and `hungScheduleTimeoutSeconds: 30` match. The documented `hibernate` option does not exist (F10) |
| Public members no page mentions | | | 1 on `Agent`, 2 on `AIChatAgent`, 14 on Think and 16 on `McpAgent`, such as `onAgentToolStart` and Think's `deleteSubmission` |

## Tier 4: 18 of 20 documented claims held, and two doc patterns failed

Nine of the 13 programs in `verify/cloudflare-agents/examples/` assert the claims below in workerd, and all 13 pass offline. Doc pages are under `source/agents/docs/` unless marked `cf/`.

| Claim (doc page) | Test | Result |
|---|---|---|
| `setState` persists, broadcasts and then fires `onStateChanged` with source `"server"` (`agents/state.md`) | 01 | ✅ |
| A new WebSocket client first receives the current state, then each update (`agents/state.md`) | 01 | ✅ |
| The deprecated `onStateUpdate` still fires (`agents/state.md`) | 01 | ✅ |
| `routeAgentRequest` routes `/agents/<kebab-class>/<name>` to that instance (`agents/routing.md`) | 01 | ✅ |
| `routeAgentRequest(request, env) \|\| new Response(…404)` returns the 404 for a non-agent path (`cf/agent-class/index.mdx`) | 01 | ❌ returns `null` (F6) |
| `this.sql` binds interpolated values, returns typed rows and shares the database with `ctx.storage.sql` (`agents/agent-class.md`) | 02 | ✅ |
| `schedule` gives `delayed`, `scheduled` and `cron` tasks, and `scheduleEvery` gives an idempotent interval (`agents/scheduling.md`) | 03 | ✅ |
| An alarm runs the callback with its payload, and the one-shot row is removed (`agents/scheduling.md`) | 03 | ✅ |
| `cancelSchedule` returns `true`, or `false` for an unknown id (`agents/scheduling.md`) | 03 | ✅ |
| `saveMessages` runs a full `AIChatAgent` turn with server tools and persists every part (`agents/chat-agents.md`) | 04 | ✅ |
| Think's `getSystemPrompt`, `getTools` and `runTurn` configure and run a turn (`think/index.md`) | 05 | ✅ |
| A blocking `beforeToolCall` skips `execute`, and the model sees the reason (`think/lifecycle-hooks.md`) | 05 | ✅ |
| `beforeTurn` with `output` and `activeTools: []` returns a parsed `TurnResult.output` (`think/lifecycle-hooks.md`, `think/index.md`) | 05 | ✅ |
| A caller's `body` flag can gate `beforeTurn` (`think/lifecycle-hooks.md`) | 05 | ❌ dropped by `runTurn` (F1) |
| Think adds workspace tools to every turn (`think/tools.md`) | 05 | ✅ |
| `needsApproval` pauses the turn; approval runs the tool once and auto-continues; denial leaves `output-denied` (`agents/human-in-the-loop.md`) | 06 | ✅ |
| `createMcpHandler` serves an MCP SDK v2 server (`agents/mcp-servers.md`) | 07 | ✅ |
| `addMcpServer` connects, and `listTools`, `callTool` and `getAITools` work (`agents/mcp-client.md`) | 07 | ✅ |
| After hibernation, `this.state`, SQL rows, `connection.state` and the WebSocket persist while memory resets (`agents/http-websockets.md`) | 08 | ✅ |
| Think runs `needsApproval` tools and structured output together (`think/tools.md`, `think/lifecycle-hooks.md`) | 09 | ✅ |

## Eighteen findings: 14 still hold on 0.38.0, and Cloudflare has resolved F8 and F12 to F14

### SDK behavior and types

**F1. Think's `runTurn({ input, body })` drops `body`.** `RunTurnWait` declares `body?: Record<string, unknown>` (`@cloudflare/think/dist/manager-D7pry5qG.d.ts:2350–2355`), but `runTurn` in `think.js` (from `:5786`) never passes it on when the caller waits for the turn, whether the turn is new or a continuation. Up to 0.24.0, the `continuation: true` path still forwarded it. `beforeTurn` therefore sees `ctx.body` as `undefined`. The lifecycle page's structured-output pattern gates on "a body flag set by the caller" (`think/lifecycle-hooks.md:369–373`), so that gate never fires for a programmatic turn. Example 05 asserts the drop for a new turn; gating on an instance field works instead. Either the SDK should forward `body`, or the docs should say it applies only to client turns.

**F2. Materializing `initialState` fires `onStateChanged`.** On a new agent, the first read of `this.state` persists `initialState` through the same path as `setState` (`_state.set(this.initialState, "server")`, `agents/dist/src-DwQ4gJcy.js:2577`), and `onStateChanged(initialState, "server")` fires once. The docs say only "`initialState` is used and persisted" (`agents/state.md:88`), and they list the hook as a step of `setState()` (`state.md:137–139`). A hook that notifies people fires once per new agent with nothing changed. Example 01 asserts it, and the deprecated `onStateUpdate` behaves the same way.

**F3. `sendIdentityOnConnect` defaults to `true`, so instance names reach every WebSocket client.** The default is documented (`agents/routing.md:882`) and matches the package. Instance names are often user or tenant ids, and every connecting client receives one unless the class sets `static options = { sendIdentityOnConnect: false }`. The SDK warns once per class, and only when the URL path hides the name, as with custom routing (`agents/dist/src-DwQ4gJcy.js:2955–2960`). Example 09 logs that warning. With identity off, `addMcpServer` throws unless you pass a `callbackPath`, because the default callback URL would expose the name (`src-DwQ4gJcy.js:1777`).

**F4. Think offers the model `write`, `edit` and `delete` on every turn.** With two tools from `getTools()`, the model in example 05 was offered `delete`, `edit`, `find`, `grep`, `lookupTicket`, `ls`, `purgeTicket`, `read` and `write`. The docs state it: "Think adds Computer's AI SDK tools to every turn with no configuration" (`think/tools.md:3`, `:24`). The tools act on the agent's SQLite-backed virtual `/workspace`, not on the host. They still give the model mutating tools by default, so a gated agent must limit them with `activeTools` or block them in `beforeToolCall`.

**F5. RPC stub types turn some results into `never` (a workers-types issue).** `getAgentByName()` returns a `DurableObjectStub`, whose method results pass through `@cloudflare/workers-types`' RPC serialization types. A result that contains `unknown` becomes `never`, as happens with `UIMessage[]` from `this.messages` and with `TurnResult.output`. A deeply nested result, such as an AI SDK prompt message, fails with TS2589, "Type instantiation is excessively deep and possibly infinite". I reproduced both under TypeScript 5.9.3 and 7.0.2 with identical errors, and a plain `Agent` subclass whose method returns `{ x: unknown }` or `UIMessage[]` shows the same collapse. Chat agents hit it most, because their messages are `UIMessage`s. The examples type such stubs by hand with `rpc<T>()` (`examples/lib/check.ts`).

### Doc errors: code that does not work as written

**F6. The Agent class page's routing fallback never reaches its 404.** `cf/agent-class/index.mdx:200–204` returns `routeAgentRequest(request, env) || new Response("Not found", { status: 404 })` without `await`. A Promise is always truthy, so the handler returns the promise, which resolves to `null` for a non-agent path. The type checker flags it (`Promise<Response | null>` is not assignable to `Promise<Response> | Response`), and example 01 shows the `null` at run time. The Think page awaits first, correctly (`think/index.md:57–58`).

**F7. The package README imports `AgentWorkflow` from `agents`, which does not export it.** Only `agents/workflows` exports the class (`packages/agents/README.md:409`; `agents/workflows.md:58–59` imports it correctly). The error cascades into `reportProgress` "not existing" on the workflow class. The human-in-the-loop page had the same mistake in 0.33.0 and is now fixed.

**F8. (Resolved in 0.38.0) A Think page imported `Workspace` from Think.** `think/multi-chat.md` now imports it from `@cloudflare/computer`, where it lives. Its call to `this._refreshState()` was reported as undeclared, but the page defines that method itself (`:152`).

**F9. The `AIChatAgent` guardrail middleware uses AI SDK v3 provider types.** `cf/agent-class/communication-channels/chat/chat-agents.mdx:1741` (and `agents/chat-agents.md:1641`) types the middleware as `LanguageModelV3Middleware` and destructures `text` from `doGenerate()`. The `agents` package peers on `@ai-sdk/provider` ^4, where the current type is `LanguageModelV4Middleware` with a required `specificationVersion: 'v4'` (`ai` re-exports it as `LanguageModelMiddleware` with that field optional), and generate results carry `content`, not `text`. The block fails with TS2741, TS2339 and TS2322.

**F10. Four pages document a `hibernate` option that does not exist.** `agents/routing.md:881` and `cf/agent-class/internals.mdx:502` list `hibernate` with the default `true`. `cf/agent-class/routing.mdx:108` and `cf/agent-class/websockets.mdx:74` say that `false` keeps the agent in memory. `AgentStaticOptions` in 0.38.0 has no such field (`agents/dist/agent-options-U5A2BeHS.d.ts:92`), and main has none either. A static `options` object accepts the extra key without a type error, so the setting is silently ignored. Another page agrees with the package: "there is no non-hibernating mode" (`agents/http-websockets.md:414`).

**F11. Five smaller slips.**
- *Override return type:* the `formatAgentToolInput` override returns `{ role: "user", … }` from a method, which gets no contextual type from the base class, so `role` widens to `string` and fails TS2416. It appears three times: `agents/agent-tools.md:90`, `packages/ai-chat/README.md:209` and `cf/agent-class/agent-tools.mdx:68`. Annotate the return type as `UIMessage` or write `"user" as const`.
- *Untyped client state:* `useAgent` and `new AgentClient` without a state type parameter give `state: {}`, so reads such as `agent.state?.players` fail (11 errors in 7 blocks, including `agents/state.md`, `client-sdk.md` and `getting-started.md`).
- *Missing `host`:* the vanilla `AgentClient` example in `packages/agents/README.md:390` still omits `host`, which `AgentClientOptions` requires through `PartySocketOptions`.
- *Unexported MCP helpers:* `cf/model-context-protocol/apis/client-api.mdx:1360` imports `isUnauthorized` and `isTransportNotImplemented` from `"agents"`. Both are internal helpers in the 0.38.0 bundle and in main's `mcp/client/errors.ts`, and no entry point exports them.
- *Undeclared field:* `cf/tools/payments/x402/pay-from-agents-sdk.mdx:27` assigns and reads `this.x402Client` without declaring it on the class.

### Docs that drift from the release

**F12. (Resolved) The memory concepts page imported subpaths no release exports.** Cloudflare has removed the page, and no mirrored page imports `agents/experimental/memory/…` any more.

**F13. (Resolved) Two Think pages used APIs that exist in no release.** The scheduled-tasks and messengers pages now use `getScheduledTasks()` and `getMessengers()`, which Think has.

**F14. (Resolved) Two Think pages linked an example that no longer exists.** The links to the `assistant` example now name a pinned commit.

**F15. The repo docs on main differ from the tag, and the npm package ships the tag's docs.** At main `3540cc6` (2026-12-29), a `diff -rq` against the release tags lists 34 `docs/agents` pages and 5 `docs/think` pages. The `docs/` folder inside the `agents@0.38.0` npm package matches the tag mirror exactly, so the tag is the right baseline for a reader on the release. Several pages link `tree/main` URLs, which take readers to the branch instead.

### Deprecations the docs still teach

**F16. `needsApproval` on `tool()` is deprecated in ai 7, and the approval docs build on it.** `agents/human-in-the-loop.md:202–242`, `agents/chat-agents.md:1171` and `think/tools.md:162` all use it. The ai 7 declaration is `@deprecated` ("Tool approval is handled on a `generateText` / `streamText` level now", `@ai-sdk/provider-utils`). It still works in 0.38.0: examples 06 and 09 show approval running the tool once and denial skipping it.

**F17. `McpAgent` is deprecated in favor of `createMcpHandler`, and several pages still teach it.** `agents/mcp-servers.md:279` states the deprecation, adding that MCP SDK v1, which `McpAgent` needs, is now an optional peer dependency, so npm no longer installs it. The Cloudflare docs page `cf/model-context-protocol/apis/agent-api.mdx` carries a deprecation banner too. Old servers still work: four `McpAgent` doc blocks on that page and the `webmcp` example initialized through `serve("/mcp")` in the probe. Example 07 verifies the replacement, a `createMcpHandler` server and an `addMcpServer` client.

**F18. `workers-ai-provider` is deprecated on npm, yet Think depends on it and the docs import it.** Version 4.0.1, the latest, reads "Deprecated. Use createAI from agents/models/ai-sdk" on the npm registry. `@cloudflare/think@0.26.1` lists `workers-ai-provider ^4.0.0` as a dependency, `think/getting-started.md:32` says "Think bundles workers-ai-provider", and 16 import sites in 13 mirrored files use `createWorkersAI`.

## Corrections to the draft findings

The S6a harness produced 18 draft findings (`verify/cloudflare-agents/results/findings-draft.md`). I re-checked each one against its evidence before writing this page, and five changed. The last row corrects this page's own first Tier 1 run:

| Draft | Draft claim | Correction | Evidence |
|---|---|---|---|
| F3 (now F5) | Stubs for `AIChatAgent` and Think subclasses type as `never`, seen only under TypeScript 7 | The same errors appear under TypeScript 5.9.3. The cause is workers-types' RPC types, which collapse `unknown`-bearing results on any Agent, plain ones included | A probe file compiled with both `tsc` versions |
| F4 (now F3) | The identity warning logs on every new connection | It logs once per class, and only when the URL path hides the instance name | The `sendIdentityOnConnect` branch in the agents bundle |
| F15 (now F11, F15) | `isUnauthorized`, `isTransportNotImplemented` and `this.x402Client` exist only on main | None is public on main; the heuristic matched an internal helper and an unrelated `@x402/core` import. Only the tag-versus-main docs drift remains in F15 | Main's `mcp/client/errors.ts` and `mcp/client/x402.ts` at `1a450e7` |
| F17 (now F17) | Ten `McpAgent` doc blocks initialized | Four doc blocks and one linked example initialized; the ten records are two probes per source | `results/run-docs.json`, `mcpInitialized` |
| F12, F13 (now F11) | Two separate findings | Merged into F11 with the MCP and x402 slips, which freed F10 for the new `hibernate` finding | `AgentStaticOptions` in the agents `.d.ts` |
| Tier 1 table (first run) | Counts from `tsc` 7 | The first run picked up a stray TypeScript 5.9.3 `tsc` left in the harness's own `node_modules/.bin`, which reports some errors with different codes. Rerun with the workspace's 7.0.2 (2026-11-18), one block moved from syntax and one from other to api-mismatch, and one from other to fragment; neither new mismatch is a doc error (Tier 1) | `results/typecheck-docs.json`; the harness now resolves the `typescript` package instead of the nearest `.bin/tsc` |

## Update to the 2026-11-22 pins

The weekly SDK sweep left `agents@0.33.0`, `@cloudflare/think@0.23.0` and `@cloudflare/ai-chat@0.12.2` where they were. It moved the dependencies around them: `ai` from 7.0.162 to 7.0.173, `@ai-sdk/anthropic` from 4.0.96 to 4.0.105, `@ai-sdk/openai` from 4.0.108 to 4.0.118, `@ai-sdk/provider` from 4.0.35 to 4.0.38, `@cloudflare/workers-types` from 5.20261103.1 to 5.20261116.1 and `miniflare` from 5.20261103.0-beta to 5.20261113.0-beta, which runs `workerd@1.20261113.1` instead of `1.20261103.1`. Newer SDK releases exist (`agents@0.34.0`, `@cloudflare/think@0.24.0` and `@cloudflare/ai-chat@0.12.3`, listed by `results/latest-releases.json` on 2026-11-23), but the sweep did not propose them, so the docs mirror at tag `agents@0.33.0` stays as fetched.

I reran `pnpm run verify` and compared every result by id, ignoring timings, with the results committed on `main`. The comparison found no regression:

| Check | Entries | Result against the committed run |
|---|---|---|
| `typecheck-docs.json` | 1,961 | no status changed; five entries changed in their error text (below) |
| `run-docs.json` | 223 | identical |
| `run-examples.json` | 13 of 13 ran | identical except one generated MCP tool id in the `07-mcp` log |
| `pnpm test` (our examples and behavioral tests) | all | passing |

Five `typecheck-docs.json` entries changed in text but not in status. In `repo__agents__routing__03`, `repo__agents__sub-agents__17` and `cf__agent-class__sub-agents__12`, `Cannot find name 'chatId'` (TS2304) became TS2552 with the suggestion "Did you mean 'Chai'?". In `cf__getting-started__testing-your-agent__01` and `__02`, the `Cannot find module 'vitest/config'` and `'vitest'` errors disappeared, so the next error, `'../src'`, now comes first. The cause is the harness's type-check step (`scripts/typecheck-examples.mjs`): it resolves modules by walking up to the repository root, which has `vitest@5.1.0` and its Chai types. Doc type-check results therefore depend on the root's dev dependencies as well as the harness pins, and the five entries are not a doc or SDK change.

The moved packages touch three claims and the runtime. I re-read each against the installed packages, and F9 needed a correction:

- **F16** (`needsApproval` is deprecated): `@ai-sdk/provider-utils@5.0.81`, the copy `ai@7.0.173` installs, still carries `@deprecated Tool approval is handled on a generateText / streamText level now.` at `dist/index.d.ts:2233` and `:2337`. The claim holds, and examples 06 and 09 still show approval running the tool once.
- **F5** (RPC stubs type some results as `never`): a probe with `@cloudflare/workers-types@5.20261116.1` and TypeScript 7.0.2 still fails with TS2339, "Property 'x' does not exist on type 'never'", on a stub method that returns `{ x: unknown }`. The claim holds on the new types.
- **F9** (guardrail middleware uses AI SDK v3 types), corrected in place: the first round named the replacement type `LanguageModelMiddleware` and said it requires `specificationVersion`. The required field belongs to `LanguageModelV4Middleware` (`@ai-sdk/provider@4.0.38`, `dist/index.d.ts:3690-3694`, `specificationVersion: 'v4'`). The `ai` package's `LanguageModelMiddleware` makes the field optional (`dist/index.d.ts:167-169` in 7.0.173, `:166-168` in 7.0.162). The block's TS2741 comes from `LanguageModelV3Middleware` (`:4796-4800`), which still requires `'v3'`, so the finding stands. `agents@0.33.0` still peers on `@ai-sdk/provider` `^4.0.0`.
- **Runtime** (the harness runs on `miniflare@5.20261113.0-beta`): that miniflare's `package.json` pins `workerd@1.20261113.1`, the `workerd` the harness installs. `wrangler@4.160.1` in the workspace's lockfile depends on the older `miniflare@5.20261110.1-beta`, so the harness runs a runtime three days newer than the one Cloudflare's stable CLI ships.

The `streamText` default `stopWhen = isStepCount(1)`, sits at `dist/index.d.ts:4024` and `dist/index.js:9355` in this harness's copy of `ai@7.0.173`. `COMPAT_DATE` in `scripts/workerd.mjs` stays `2026-11-03`: workerd accepts any date up to its own release, and every result above came from that setting, so I did not change what the harness tests.

## Update to the 2026-12-29 pins

The weekly update moved the harness to `agents@0.38.0`, `@cloudflare/think@0.26.1`, `@cloudflare/ai-chat@0.13.0` and `ai@7.1.17`, with `miniflare@5.20261217.1` as the runtime. An earlier update had moved `agents` to 0.34.0 without this page, so the comparison here is with the 0.33.0 release that the page described until now. I mirrored both doc sources again, reran `pnpm run verify`, and re-read every finding against the installed packages. The numbers above come from that run, and [its log](../../plans/reviews/fact-check-cloudflare-agents-0-38-0.md) lists each claim that changed.

Three changes break code that worked on 0.33.0:
- **Think and `agents` move together.** Think 0.23.0 accepts `agents@0.38.0` as a peer, yet it imports names that `agents/chat` no longer exports, so a bundle of the two fails. Think 0.26.1 needs `agents` 0.38.0 or later and `@cloudflare/computer` 0.10.
- **`ContextBlocks` no longer freezes the prompt.** `freezeSystemPrompt()`, `refreshSystemPrompt()` and `reminder()` moved to `Context`, Think's context bound to a session (`think/context.md`, "What changed"). `ContextBlocks` keeps `renderSystemPrompt()`, which renders the blocks as they stand, so an agent without Think has to keep the first rendering itself ([guide §8](guide.md#8-aichatagent-and-think-both-run-the-vercel-ai-sdk-loop-and-they-differ-in-who-calls-it)). Example 11 now runs on Think, and its `BareBlocks` agent keeps the first rendering.
- **A model stream can stay open behind the voice pipeline.** `withVoice` stops reading a reply at the end of its text until the speech has drained. Up to 7.1.13, `ai` read ahead and closed the model's stream anyway; since 7.1.14 it does not. Example 13 relied on the old timing for one of its checks, so its test now reads the stream to its end itself.

Think also tells the model when a conversation's tools change: it adds a note to the next user message, such as "The tools you can call changed since earlier in this conversation." The transcripts of examples 05 and 09 show it.

## What we could not verify

Five areas stayed outside the offline harness:
- **Workflows.** `AgentWorkflow`, `runWorkflow` and `waitForApproval` need a Workflows binding, which the harness does not configure, so three doc blocks were skipped and no example covers the S6 plan's "workflows with human pause and resume". Miniflare has a `workflows` option, so this is feasible follow-up work.
- **Platform services.** Containers, Browser Rendering, voice, x402 payments, email, the chat-platform messengers and OAuth MCP flows all need services or credentials.
- **Real models.** The mock model shows that the loop, tools and persistence work, not how a provider behaves.
- **Deployed behavior.** Eviction in Miniflare imitates hibernation; Cloudflare's own idle timing (about ten seconds, per `agents/http-websockets.md`) was not measured.
- **Language parity.** TypeScript is the SDK's primary language, and Cloudflare publishes no Python Agents SDK, so the plan's parity check has nothing to compare.

## Verdict: trust the behavior, and read the repo docs at the release tag

The Cloudflare Agents SDK does what its docs describe. State, SQL, scheduling, routing, hibernation, both chat loops, tool approval and MCP all held in workerd, and no probed doc block failed. The docs are where readers lose time. They span two sites that render branches, not the release, so pages import names that 0.38.0 does not export (F7, F11), document an option it ignores (F10), and teach three deprecated APIs (F16–F18). Two defaults deserve a deliberate choice before launch: identity sent to clients (F3) and Think's mutating workspace tools (F4). Read the repo docs at the tag that matches your version, compile each copied example against it, await `routeAgentRequest`, and rerun `pnpm run verify` at each upgrade to catch the next drift.
