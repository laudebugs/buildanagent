# T82: Run the AI SDK, OpenAI Agents and LangChain listings in the playground

| Field | Value |
| --- | --- |
| ID | `T82` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T79](../done/T79-playground-runner.md) |
| Size | M |

## Goal

Make the AI SDK, OpenAI Agents and LangChain tabs runnable. With our own, four harnesses then cover the chapters on the loop, tools, stopping, approvals, events, memory and testing. The report's evidence for these three rested on declared export conditions alone, because no one had bundled and run them.

## Context

- [`browser-playground.md`](../../research/book/browser-playground.md), the harness table: the AI SDK `ai` 7.0.173 reaches `node:diagnostics_channel` and `node:async_hooks` only through a guarded `loadBuiltinModule`; OpenAI Agents 0.22.0's `agents-core` maps a `browser` export condition to `shims-browser`; LangChain 1.6.6 and `@langchain/langgraph` each declare a `browser` export.
- Where a custom model enters: `createOpenAI({ baseURL, fetch })` (the seam `examples/lib/live.ts` uses), an OpenAI client with a custom `fetch` or any `Model` object, and `ChatOpenAI` with `configuration.fetch`.
- `verify/vercel-ai-sdk/`, `verify/openai-agents-sdk/` and `verify/langchain/`: the examples and each harness's `examples/lib/check.ts`.
- [T79](../done/T79-playground-runner.md): the bundler, its `node:` check and the frame.

## Scope

**In scope**

- A `check.ts` stand-in and a resolve step for each of the three harnesses, in the T79 bundler, with the `browser` export condition and the same `node:` check.
- Bundling and running every example of the three harnesses that has a replay, against the scripted model first. The scripted model enters through each harness's own seam (a scripted `fetch` over the chat-completions wire format, or a `Model` object).
- With [T81b](../ongoing/T81b-playground-local-model-engine.md) done, the same `fetch` shim serves the local model. T82 does not wait for T81b: the three harnesses run against the scripted model first, and the local model joins whenever T81b lands.
- A list of the examples that stay replay-only in these harnesses and why (for example a child process, a filesystem or Node's `Buffer`).

**Out of scope**

- Google ADK (T83), and the Node-only harnesses.

## Tasks

- [x] Bundle one example per harness in a spike, record any `node:` import or missing shim, and fix the report's claims in its fact-check log if a declared export fails. Every example of the three bundled with no `node:` import except the AI SDK's 15 and 17, and the bundles took `shims-browser`, `dist/browser.js` and `dist/web.js`. No shim was missing, but three examples failed at run time; rows T82-1 to T82-5 of the fact-check log record it.
- [x] Add each harness's stand-in and resolve step, with tests that its exports match the real `check.ts`. `ai-sdk-check.ts`, `openai-agents-check.ts` and `langchain-check.ts` in `src/playground/shims/`, entries in `PLAYGROUND_HARNESSES`, and one export test per stand-in in `test/playground.test.ts`.
- [x] Bundle every example with a replay, and list the replay-only ones. The build bundles 32 listed examples of the three: 15 AI SDK, 10 OpenAI Agents and 7 LangChain. It prints the 5 replay-only ones with their reasons, and the README's table lists them.
- [x] Extend the Playwright check to run one example per harness in the frame. `check:playground` runs every bundle and fails unless each bundled harness runs one. With `--channel chrome`, all 58 pass in headless Chrome.
- [x] Mark the runnable tabs in the book at build time. The build marks each listing and lists its bundle in the manifest, so the three harnesses' listings get Try it as our SDK's do (checked in Chrome on six chapters). `check:playground-panel` and `check:playground-editor` still pass.

## Acceptance criteria

- [x] One example per harness passes its checks in Chromium against the scripted model, and the table in the report's "Four harnesses run in a browser" section is updated with what the bundling showed. Every bundle passes in headless Chrome with the checks its Node transcript recorded. The table's three rows give the counts, and LangChain reads "Yes, except interrupts".
- [x] No bundle holds a `node:` import. `bundleHarness()` refuses to write one, and the tests check one example per harness.
- [x] Every example that stays replay-only has a recorded reason: in `manifest.skipped`, the build's output, `REPLAY_ONLY` in `src/playground/build.ts` and the README.
- [x] Each bundle runs the SDK version its listing's caption shows (`ai` 7.0.173, `@openai/agents` 0.22.0 and `langchain` 1.6.6, each in the manifest's `version`; a test proves the build fails on a mismatched AI SDK pin): the build resolves the AI SDK, OpenAI Agents and LangChain from their own harnesses' `node_modules` (the exact pins), records each main package's resolved version in the manifest, and fails when it differs from the pin the caption shows, which comes from `apps/manual/src/data/harnesses.json` and the harness's `package.json`.
- [x] If any of the three needs a Node shim that changes a package, a changeset exists; otherwise none is added. Nothing under `packages/` changed, so none is added.

## Tests

The T79 bundler's tests extended per harness; the Playwright check extended with three examples.

## Docs to update

`apps/manual/README.md`; the report's harness table if a row proves wrong, with a new row in its fact-check log.

## Risks and open questions

- A harness's browser entry may import a Node built-in the declared condition did not cover.
- The local model serves these harnesses only after T81b; if T82 lands first, a follow-up wires them to it.
- Scripted turns through a harness's own seam may behave differently from our SDK's `ScriptedModel`, so the replays and the runs may disagree.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step. The change touches only `apps/manual` and docs, so `pnpm test` ran as the manual's Vitest suite (1,016 tests) and `node --test scripts/*.test.mjs` (165)
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message (high 8, all fixed in 2bffe80e; medium 6, all fixed in 8b98c44e; low 4, all fixed in 5b303f81)
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description (9 findings, all fixed in 519c2e2f)
