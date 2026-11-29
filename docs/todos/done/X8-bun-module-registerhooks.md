# X8: Give the book-example transcript capture a Bun-compatible hook

| Field | Value |
| --- | --- |
| ID | `X8` |
| Status | `done` |
| Plan | [CI §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26) |
| Round / milestone | Round X (CI) |
| Depends on | X6 |
| Size | M (a few hours) |

## Goal

[X6](../done/X6-bun-runtime-compatibility.md) measured that Bun has no `module.registerHooks`, the Node API `scripts/transcripts/source-condition.mjs:5` calls. Every test that imports through that module throws `SyntaxError: Export named 'registerHooks' not found in module 'node:module'` under Bun: `sdk/test/book-examples.test.ts` in full, `gateway/test/book-examples.test.ts`'s four cases, and almost certainly `harness`'s seven. This todo finds a Bun-compatible way to do whatever `source-condition.mjs` needs `registerHooks` for, so book examples can run under either runtime.

## Context

- [CI §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26), gap 2: the measured failures.
- `scripts/transcripts/source-condition.mjs`: read what it actually does with the hook (likely intercepting module resolution so book examples import packages' `source` export condition instead of `dist/`) before assuming a fix.
- Node's `module.registerHooks` docs, for the exact API surface being replaced.
- Bun's own module-resolution and plugin docs, for whatever stands in for it (`Bun.plugin`, or a loader argument).

## Scope

**In scope**

- Read `source-condition.mjs` fully and write down, in the todo or the PR, exactly what it uses the hook for.
- Find a Bun-compatible mechanism that does the same thing (a `Bun.plugin` resolver, a different import-condition mechanism, or a runtime check that picks the right approach per engine).
- Apply it so `sdk/test/book-examples.test.ts`, `gateway/test/book-examples.test.ts` and `harness`'s book-examples tests pass under both Node and Bun, with no change to what a book example itself imports.
- If no Bun-compatible mechanism exists, record that as the finding instead of forcing a workaround that changes example behavior.

**Out of scope** (and which todo covers it)

- Any other X6 gap (X7, X9–X15).
- Changing what a book example imports or how it's written; this todo only changes the *harness* that runs examples, not the examples themselves.

## Tasks

- [x] Read `scripts/transcripts/source-condition.mjs` and document what it does with `registerHooks`.
- [x] Research Bun's equivalent mechanism (`Bun.plugin`, a loader flag, or similar).
- [x] Implement a runtime-aware version (same behavior under Node, a Bun-compatible path under Bun), or confirm none is possible.
- [x] Run `sdk/test/book-examples.test.ts`, `gateway/test/book-examples.test.ts` and `harness`'s book-examples tests under Node with `vitest run` and under Bun with `bun --bun x vitest run`, confirming all pass on both.

## Acceptance criteria

- [x] `sdk`, `gateway` and `harness`'s `book-examples.test.ts` suites pass under both Node and Bun, or CI plan §3h's gap 2 is updated to say why they can't.
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally under Node. `pnpm check` and `pnpm typecheck` pass; `pnpm test` was not run in full (see Outcome).

## Tests

The existing `book-examples.test.ts` suites in `gateway`, `sdk` and `harness` are the evidence; no new tests, just a second run under Bun.

## Docs to update

- [CI plan §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26), gap 2.

## Risks and open questions

- `registerHooks` may be doing something Bun's module system has no equivalent for at all, in which case this stays a confirmed, permanent gap rather than a fix.
- **Who decides.** The owner decides how much investigation is worth it before accepting the gap as permanent.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

The book-example tests of `sdk`, `gateway` and `harness` now pass under Bun 1.4.4 as well as Node 24, with no change to any example.

- **What the hook did.** `source-condition.mjs` called `module.registerHooks` so that every `@buildanagent/*` import in an example resolved through the package's `source` export condition, which names `src/`, instead of `dist/`. It left every other package alone because pi-schema 1.5.2 declares `source` for files its tarball omits.
- **Cause.** Bun has no `module.registerHooks`, so the file failed on import. Two Bun mechanisms looked like replacements, and neither fits. `--conditions=source` ([Bun docs](https://bun.sh/docs/runtime/module-resolution)) applies to every package, and with it 25 of the 29 `sdk` cases failed with `Cannot find module '@earendil-works/pi-schema'`. A `Bun.plugin` `onResolve` callback ([Bun docs](https://bun.sh/docs/runtime/plugins)) is documented to run for package specifiers, but in 1.4.4 it ran only for relative paths and the entry file. A preload that logged every `onResolve` call never saw `@buildanagent/gateway/testing/setup`, and the import failed.
- **Fix.** Bun applies `compilerOptions.paths` from a tsconfig to bare specifiers ([Bun docs](https://bun.sh/docs/runtime/module-resolution)), and only to the ones listed. `scripts/transcripts/book-examples.ts` now builds a tsconfig whose `paths` map each `@buildanagent/*` export to the file its `source` condition names. It writes the file into the example's temporary home directory and passes it with `--tsconfig-override`. Node still gets `--import source-condition.mjs`, unchanged.
- **Runs, before and after (Bun 1.4.4, `bun --bun x vitest run test/book-examples.test.ts`).** `sdk` went from 28 failed and 1 passed to 29 of 29 passing, `gateway` to 6 of 6 and `harness` to 8 of 8. The same files pass under Node (29, 6 and 8) and leave the committed transcripts unchanged.
- **A new gap, left open.** After a Bun run, 13 committed transcripts under `packages/*/results/transcripts/` differ, in their `line` fields only. `record.mjs` takes each event's example line from the call stack, and under Bun the lines are missing or differ for some events. Bun therefore passes the tests but would fail `results-drift`, so book examples should not be recorded under Bun until someone root-causes it.
- **Checks.** `pnpm check` (27 warnings, none in the changed file), `pnpm typecheck` and `pnpm check:links` pass. `node --test scripts/ci/transcripts.test.mjs` passes 144 of 144. `bun test` of the same file passes 143 of 144, and the one failure (`in workerd, only lines carrying the run's marker count`) also fails on `main`. I did not run the full root `pnpm test` locally. It stops at `verify/copilot-sdk` on macOS, which needs the Linux `unshare` command, so CI runs it on Linux. In its place I ran the checks above: the three book-example suites under Node and under Bun, and `scripts/ci/transcripts.test.mjs` under both runtimes.
