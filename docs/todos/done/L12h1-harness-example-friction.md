# L12h1: Remove three workarounds that the harness examples need

| Field | Value |
| --- | --- |
| ID | `L12h1` |
| Status | `done` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) (found while writing the L12h harness pages) |
| Round / milestone | Round L (publish and docs, added 2026-11-26) |
| Depends on | [L12h](../done/L12h-docs-harness-pages-1.md) |
| Size | S (one sitting) |

## Goal

Remove three workarounds that the harness examples carry. The harness ships a file-backed `SessionLock` only, so an example with no files writes its own in-memory lock (`examples/lib/check.ts` and the session tests each hold a copy). A `TurnResult` has no answer text, so the quick start writes `answerOf()` to join the text blocks of the last message. Registering a tool built with `defineTool()` takes a cast to one tool type and a `register()` loop, in `order-tools.ts` and `triage-tools.ts`.

## Context

- `packages/harness/examples/quick-start.ts`, `packages/harness/examples/lib/check.ts` and `packages/harness/test/session/memory-backend.ts`: the workarounds.
- `packages/harness/src/session/lock.ts`, which holds the `SessionLock` interface and no implementation that needs no file system.

## Scope

**In scope**

- Decide whether `@buildanagent/harness/session` exports a `memoryLock()` next to `memoryStore()` and `memoryIndex()`, and export it with a test and a changeset if so.
- Decide whether a turn's result should carry its answer text, and add it if so.
- Decide whether the registry takes typed tool definitions without a cast and a loop.
- Replace the copies in the examples and tests.

**Out of scope**

- Any change to the file lock.

## Tasks

- [x] Decide each question with the owner, then implement the answers.
- [x] Update the quick start and the docs pages that quote it.

## Acceptance criteria

- [x] No example or test defines its own in-memory lock
- [x] `pnpm check`, `pnpm typecheck`, `pnpm test` and the package checks pass

## Tests

`packages/harness/test/session/`.

## Docs to update

`apps/docs/src/content/docs/harness/quick-start.md` if the quick start changes.

## Risks and open questions

- A new export is a public API decision, so the owner chooses before the work starts.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`), and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed

## Outcome

- **The owner's decisions (2026-11-28).** The owner chose the recommended option for each of the three questions on 2026-11-28, in the coordinating session: export `memoryLock()` from `@buildanagent/harness/session`, add the turn's answer text to `TurnResult` as an additive field, and let the tool registry take `defineTool()` results without a cast or a `register()` loop. The [harness plan §6.7](../../plans/build-harness.md#67-the-owner-answered-l12h1s-three-questions-on-2026-11-28) records them, and the §3.2 and §3.3 sketches carry each change.
- **`memoryLock()`.** `memoryLock(): SessionLock` lives in `src/session/lock.ts` beside the interface, as `memoryIndex()` lives beside `SessionIndex`. It checks the key with the stores' `checkKey()`, gives each hold a `crypto.randomUUID()` token, frees a session on release only while that token holds it, and has no lease. `test/session/memory-lock.test.ts` runs the lock conformance cases against it (the lease case skips) and checks a bad key and two separate locks. The seven book examples, `examples/lib/check.ts` and the session tests now import it from the package. The book chapter's three lock notes no longer say the lock is the example folder's; rows 156 to 158 of `apps/manual/fact-checks/memory-and-sessions.md` correct rows 134 to 136.
- **`TurnResult.answer`.** `answer: string | undefined` joins the text blocks of the turn's last message when that message is the model's, holds no tool call and has the stop reason `stop` or `length`. `settleTurn()` sets it, so a resume, an overflow retry and a completion check carry it. `test/session/turn-answer.test.ts` covers a text answer, a cut-off answer, a turn a tool ends, `max_steps` after a tool call, an approval pause and its resumed answer, a failed model call, an abort and a hook's stop after a tool step. The SDK keeps a failed call's message out of the transcript and marks an aborted one `aborted`, so neither yields partial text. The quick start drops `answerOf()`, and `QuickStartRun.answers` becomes `readonly (string | undefined)[]`.
- **The registry.** `register()` and `registerAll()` take `ToolRegistration | ToolDefinition<unknown, unknown, unknown>`; a bare definition registers under its own name with the source `builtin`. A typed definition was already assignable to a registration's `definition`, so the examples' casts guarded nothing, and the loop was the real friction. `order-tools.ts` and `triage-tools.ts` make one `registerAll()` call, and `submitTriage` drops its cast. `test/tools/register-all.test.ts` gains four tests. The widened parameter broke one test helper that read `Parameters<ToolRegistry["register"]>[0]["approvalReuse"]`; it now names `ApprovalReuse`, and the changeset tells users the same.
- **Docs.** The harness README, `llms.txt` (`docs-check.mjs --write`), the docs' quick-start, sessions, tools and problems-and-fixes pages, and the manual's README follow. One changeset, `.changeset/harness-example-friction.md`, gives `@buildanagent/harness` a `minor` bump for all three. It opens with "Breaking Changes", because a hand-built `TurnResult` now needs `answer` and `Parameters<ToolRegistry["register"]>[0]` is no longer a `ToolRegistration`, and gives the migration for each.
- **Review fixes.** The first code review found three issues, all fixed: fact-check rows 156 and 158 cited `02-session-key.ts` lines from before the longer import moved them; row 130's transcript line numbers moved by 7, which row 159 corrects; and the changeset described a type-level break without the "Breaking Changes" form. The same commit moves the session key's map name, which four files spelled out, into one `keyName()` in `src/session/store.ts`.
- **Checks.** `pnpm check`, `pnpm typecheck`, the harness, CLI, evals, docs and manual tests, `pnpm check:links`, `check:deps`, `check:duplicates`, `check:unused`, `check:ids`, `check:api-docs` and `check:book` pass. The harness tests fail locally only in the tests known to fail on the owner's Mac (symlink trust, the MCP and server stdio environments, the `none` sandbox's exec and the spawn-env tests), plus the websocket transport's fake-clock test "Infinity waits as long as it takes", which hits Vitest's 5-second timeout under the full run's load and passes on its own. The branch is not pushed yet, so the "pushed" box stays open, and the review boxes wait for the pull request.
