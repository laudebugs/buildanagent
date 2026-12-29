# Fact-check: the move to Cloudflare Agents 0.38.0 resolves four findings and stops `ContextBlocks` freezing the prompt

This log checks the claims that the weekly update to `agents` 0.38.0, `@cloudflare/think` 0.26.1, `@cloudflare/ai-chat` 0.13.0 and `ai` 7.1.17 changes in the [reference](../../reference/cloudflare-agents/README.md), the [harness README](../../../verify/cloudflare-agents/README.md), the skill and the comparison docs. Package claims were read on 2026-12-29 in the installed packages, and docs claims in the mirror at the release tags and at cloudflare-docs `e9e3246`. Rows about the book's chapters are in each chapter's own log.

**Totals:** 14 claims: 9 ✅, 5 ✏️, 0 ⚠️.

| # | Claim | Verdict | Source and reason |
| --- | --- | --- | --- |
| deps/sdk-cloudflare-agents-1 | `ContextBlocks` renders its blocks as they stand on each call, and `freezeSystemPrompt()` is Think's | ✏️ | Corrects the harness README. `think/context.md`, "What changed"; `11-context-memory.ts` failed to compile on the old call and passes with its own kept prompt |
| deps/sdk-cloudflare-agents-2 | `runTurn` passes `body` on neither path of a waiting turn | ✏️ | Corrects F1, which said that the continuation path forwards it. `@cloudflare/think/dist/think.js`, `runTurn` from `:5786`; example 05 asserts it for a new turn |
| deps/sdk-cloudflare-agents-3 | Think 0.26.1 needs `agents` 0.38.0 or later and `@cloudflare/computer` 0.10 | ✅ | `peerDependencies` in its `package.json`. With Think 0.23.0, examples 05 and 09 failed to bundle, because `agents/chat` no longer exports `AbortRegistry` and `AutoContinuationController` |
| deps/sdk-cloudflare-agents-4 | `withVoice` leaves a model stream open until the speech has drained, on `ai` 7.1 and not on 7.0 | ✅ | `ai/CHANGELOG.md`, `81bdf5a`, "avoid redundant passthrough `TransformStream`"; `13-voice-pipeline.ts` failed its check on the finished stream until it read the stream itself |
| deps/sdk-cloudflare-agents-5 | F8, F12, F13 and F14 are resolved | ✏️ | `think/multi-chat.md:79` and `:152`; no mirrored page imports `agents/experimental/memory`; `results/factcheck-api.json` lists neither `defineScheduledTasks` nor `defineMessengers`; `harnesses/think/tools.mdx:431` pins a commit |
| deps/sdk-cloudflare-agents-6 | F7 is down to the package README, and F10 to the repo's routing page | ✏️ | `results/factcheck-api.json`, `imports.notExported`; `agents/routing.md:881`, and no `hibernate` option in cloudflare-docs or in `AgentStaticOptions` |
| deps/sdk-cloudflare-agents-7 | F2, F3, F4, F6, F9, F11, F16, F17 and F18 still hold | ✅ | Each finding's own lines in the [fact-check](../../reference/cloudflare-agents/fact-check.md), read again; examples 01, 05, 06, 07 and 09 pass |
| deps/sdk-cloudflare-agents-8 | F5 still holds: a stub result with `unknown` in it types as `never` | ✅ | A probe against `@cloudflare/workers-types@5.20261217.1` fails with TS2339, "Property 'x' does not exist on type 'never'" |
| deps/sdk-cloudflare-agents-9 | Of 2,019 blocks, 357 compile and 51 disagree with the package; 181 of 225 probed blocks ran and none failed | ✅ | `results/typecheck-docs.json`, `results/mismatch-causes.json` and `results/run-docs.json`, written by `pnpm run verify` on 2026-12-29 |
| deps/sdk-cloudflare-agents-10 | The docs import 4 names that no entry point exports, one of them in a deliberate "before" block | ✅ | `results/factcheck-api.json`, `imports.notExported` |
| deps/sdk-cloudflare-agents-11 | The npm package's `docs/` folder matches the release tag, and main differs from it on 39 pages | ✅ | `diff -rq` of the mirror against the installed `agents@0.38.0` and against main at `3540cc6` |
| deps/sdk-cloudflare-agents-12 | Think adds a note to the next user message when a conversation's tools change | ✅ | The transcripts of examples 05 and 09, recorded by `pnpm test` |
| deps/sdk-cloudflare-agents-13 | The harness runs on a stable `miniflare`, whose `ws` needs no override | ✏️ | Corrects the harness README's sections on the beta and on `ws`. `pnpm-lock.yaml`: `miniflare@5.20261217.1` with `workerd@1.20261217.1`; `pnpm-workspace.yaml` dates the first fixed `ws` to 5.20261201.0-beta |
| deps/sdk-cloudflare-agents-14 | `streamText` still stops after one step by default | ✅ | `ai@7.1.17`, `src/generate-text/stream-text.ts:523`, `stopWhen = isStepCount(1)` |
