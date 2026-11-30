# T83: Run the Google ADK listings in the playground with browser shims

| Field | Value |
| --- | --- |
| ID | `T83` |
| Status | `ongoing` |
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

- [ ] Bundle the browser entry, record what it imports, and confirm or correct the report's "probably" in its fact-check log.
- [ ] Write the stubs and the `BaseLlm` subclass, with tests.
- [ ] Bundle every example with a replay and run them in the frame; list the ones that stay replay-only.
- [ ] Mark the runnable tabs at build time.

## Acceptance criteria

- [ ] The spike's result is recorded: ADK runs with a named list of stubs, or it does not run and its tabs stay replay-only with the reason.
- [ ] If it runs, one example passes its checks in Chromium against the scripted model, and no bundle holds a `node:` import.
- [ ] Each stub has a test and a comment saying what it replaces and why that is safe for the examples.
- [ ] The report's harness table is updated.

## Tests

Vitest for the stubs and the model class; the Playwright check extended with one ADK example.

## Docs to update

`apps/manual/README.md` and the report's harness table, with a new fact-check row.

## Risks and open questions

- The minified browser entry may need more stubs than the effort justifies; the owner decides whether ADK tabs then stay replay-only.
- Upstream changes to ADK's browser entry may break a stub, so each stub is pinned to the harness's version.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
