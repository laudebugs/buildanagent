# T83: Run the Google ADK listings in the playground from ADK's browser entry

| Field | Value |
| --- | --- |
| ID | `T83` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T82](../done/T82-playground-more-sdks.md) |
| Size | M |

## Goal

Make Google ADK's twelve listings runnable, or record that they cannot be. ADK probably runs in a browser with stubs, and it is the one harness that needs a hand-written model class, which makes it the most work and the last todo.

## Context

- [`browser-playground.md`](../../research/book/browser-playground.md): ADK 2.5.0 has a `browser` entry (`dist/web/index_web.js`), but the shipped file is minified and whether it imports Node built-ins is unconfirmed. A custom model enters as a `BaseLlm` subclass, as the examples' `ScriptedLlm` already is.
- `verify/google-adk/examples/`, and its `lib/check.ts`.
- [T82](../done/T82-playground-more-sdks.md): the pattern for a harness's stand-in and resolve step.

## Scope

**In scope**

- A spike that bundles ADK's browser entry, lists every Node built-in it reaches and decides: stubs, or not runnable.
- Stubs for the built-ins, written as resolve-plugin replacements with the smallest behaviour the examples need.
- A `BaseLlm` subclass that takes the playground's model (scripted, and the local model if T81b is done) through the bridge.
- The `check.ts` stand-in, as for the other harnesses.

**Out of scope**

- Any other harness, and any change to ADK itself.

## Tasks

- [x] Bundle the browser entry, record what it imports, and confirm or correct the report's "probably" in its fact-check log. The entry imports nothing, so the report's row now reads "Yes, without stubs" (rows T83-1 to T83-3 of the fact-check log).
- [x] Write the stubs and the `BaseLlm` subclass, with tests. No stub was needed. `LocalLlm` in `shims/google-adk-local.ts` is the subclass, tested in `test/google-adk-local.test.ts`.
- [x] Bundle every example with a replay and run them in the frame; list the ones that stay replay-only. Six of the seven listed examples run; `09-a2a-delegation.ts` stays replay-only.
- [x] Mark the runnable tabs at build time. The manifest lists the six bundles, so their listings get Try it, and `LOCAL_HARNESSES` gives their tabs the model picker.

## Acceptance criteria

- [x] The spike's result is recorded: ADK runs with a named list of stubs, or it does not run and its tabs stay replay-only with the reason. ADK runs, and the list of stubs is empty (README, "Google ADK runs from its browser entry, which needs no stub").
- [x] If it runs, one example passes its checks in Chromium against the scripted model, and no bundle holds a `node:` import. All six pass `check:playground` in headless Chrome, and `bundleHarness()` refuses any bundle with a `node:` import.
- [x] Each stub has a test and a comment saying what it replaces and why that is safe for the examples. No stub exists. The README and fact-check row T83-2 name the five Node references in the browser entry and the run-time guard on each.
- [x] The report's harness table is updated.

## Tests

Vitest for the stubs and the model class; the Playwright check extended with one ADK example.

## Docs to update

`apps/manual/README.md` and the report's harness table, with a new fact-check row.

## Risks and open questions

- The minified browser entry may need more stubs than the effort justifies; the owner decides whether ADK tabs then stay replay-only.
- Upstream changes to ADK's browser entry may break a stub, so each stub is pinned to the harness's version.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step. The change touches only `apps/manual` and docs, so `pnpm test` ran as the manual's own suite
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

**What changed (2026-11-29).** The playground bundles Google ADK's listed examples from `verify/google-adk`, at the pinned `@google/adk` 2.5.0. esbuild takes the package's `browser` export, `dist/web/index_web.js`, which is prebundled and imports nothing, so no Node built-in needed a stub. Six of the seven listed example files run: `01` to `05` and `08`. `09-a2a-delegation.ts` stays replay-only, because it imports `node:http` and A2A server helpers that only ADK's Node entry exports. The stand-in `shims/google-adk-check.ts` copies `ScriptedLlm` and the helpers from `lib/check.ts`, and `test/playground.test.ts` holds the copy to the original. For the local model, `ScriptedLlm`'s constructor swaps its script for `LocalLlm`, a hand-written `BaseLlm` subclass in `shims/google-adk-local.ts` that translates ADK's Gemini-format request into Chat Completions and back. ADK has no OpenAI-compatible client, so `LocalLlm` calls the frame's model directly instead of going through the fetch shim. Two changes reach beyond ADK: the build now reports esbuild's first error as a skipped example's reason (`failureOf()` in `build.ts`), and the local-model check waits for the first visible Try it button, because ADK's chapter has a hidden tab with one.

**Evidence.** The checks ran through `playwright-core` 1.64.1 from another checkout on this machine, with the installed Chrome.

- `check:playground` (64 examples, 5 harnesses) passes in headless Chrome, the six ADK bundles included, each with the checks its Node transcript recorded.
- `check:playground-local-model` (12 scenarios, Chrome with a stub engine) runs `04-sessions-state.ts` from its chapter to the model's answer in 4 model calls, with 7 checks held, 4 not held and every request on 127.0.0.1.
- `test/google-adk-local.test.ts` checks each step of the translation, runs a tool loop through `InMemoryRunner` and `LocalLlm` over T81a's recorded Qwen3 1.7B output, and runs `04-sessions-state.ts` as bundled. `test/local-listing.ts` now holds the stand-in engine and the listing runner, which T81e's test shares.

**What did not run.** No ADK listing ran against the real model; the local-model evidence comes from the recorded output and the stub engine. Over the stub, `01-function-tool.ts` stops on its own code, because it unpacks two tool results and the model made one call. `08-triage-agent.ts` stops on a `ZodError`, because the model answered in prose instead of calling `set_model_response`. `check:playground-panel` and `check:playground-picker` failed on the first build in their layout sections (the panel header's height and a click that the head intercepts), the failure T81e recorded on `main`. Both pass since `main`, with PR #541's fix, merged into the branch. `check:playground-editor` passes.
