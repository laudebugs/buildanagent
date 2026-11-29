# X19: Give `live-run.test.mjs`'s child processes a Bun-compatible source condition

| Field | Value |
| --- | --- |
| ID | `X19` |
| Status | `ready` |
| Plan | [CI §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26) |
| Round / milestone | Round X (CI) |
| Depends on | [X8](../done/X8-bun-module-registerhooks.md), [X15](../done/X15-live-run-bun-failures.md) |
| Size | M (a few hours) |

## Goal

[X15](../done/X15-live-run-bun-failures.md) found that six tests in `scripts/ci/live-run.test.mjs` fail under Bun because the child processes they spawn preload `scripts/transcripts/source-condition.mjs`, which calls `module.registerHooks`. Bun has no such function. [X8](../done/X8-bun-module-registerhooks.md) fixed the same failure for the book-example tests, but changed only `scripts/transcripts/book-examples.ts`. This todo applies X8's approach to the two places that still preload the hook: the test's own spawns and `packages/sdk/scripts/run-examples.mjs`. Afterwards the five tests that fail on `registerHooks` alone pass under Bun, and Node behaves as it does today.

## Context

- [CI §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26), gap 9: the six failures and why X15 left them. The owner assigned this fix to X19 on 2026-11-29.
- [X8](../done/X8-bun-module-registerhooks.md) and `scripts/transcripts/book-examples.ts`: `sourcePathsTsconfig()` writes a tsconfig whose `paths` map each `@buildanagent/*` export to the file its `source` condition names, and `sourceConditionArgs()` passes it with `--tsconfig-override` under Bun and `--import source-condition.mjs` under Node.
- `scripts/ci/live-run.test.mjs` (the spawn near line 852) and `packages/sdk/scripts/run-examples.mjs` (line 46): the two preloads to change.
- [X15](../done/X15-live-run-bun-failures.md): its outcome lists the failing tests by name.

## Scope

**In scope**

- Share X8's tsconfig generation, so that `book-examples.ts`, the test's spawn and `run-examples.mjs` use one copy. Move it into a module that both TypeScript and plain `.mjs` callers can import, or a small `.mjs` file beside `source-condition.mjs`.
- Pass `--tsconfig-override` under Bun, and keep `--import source-condition.mjs` under Node, in both spawns.
- Run `bun test scripts/ci/live-run.test.mjs` and `node --test scripts/ci/live-run.test.mjs`, and record the counts.

**Out of scope** (and which todo covers it)

- Other causes behind the two multi-cause tests ("every listed example runs live against a stub..." and "a refused key stops its provider's job..."). They loop over every listed example, so they may reach causes behind `registerHooks`, such as the Cloudflare example's run path (X7 fixed `dispatchFetch` there, and nobody has measured it). Record each new cause; fix it only if it is small.
- The 2 tests that need Linux's `unshare -rn`, and the Node-side hang after the file finishes.
- Recording examples under Bun, which still rewrites 13 transcripts' `line` fields (gap 2).

## Tasks

- [ ] Read `scripts/transcripts/book-examples.ts`, `scripts/transcripts/source-condition.mjs` and the two spawns.
- [ ] Move the tsconfig generation to a shared module, and have `book-examples.ts` use it with no change in behavior (`sdk`, `gateway` and `harness` book-example tests still pass under both runtimes).
- [ ] Use it in `run-examples.mjs` and in the test's spawn, under Bun only.
- [ ] Run the file under both runtimes and list every remaining failure with its cause.
- [ ] Update CI plan §3h gap 9 with the result.

## Acceptance criteria

- [ ] Under Bun, the four tests that failed on `registerHooks` alone pass, and each of the two multi-cause tests either passes or has each remaining cause recorded in §3h.
- [ ] Under Node, `node --test scripts/ci/live-run.test.mjs` gives the same results as before (52 passing, the 2 `unshare -rn` tests failing).
- [ ] No test sets a provider key or reaches a real provider.
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm check:links` pass.

## Tests

`scripts/ci/live-run.test.mjs` is the evidence. The book-example tests of `sdk`, `gateway` and `harness` guard the shared tsconfig code.

## Docs to update

- [CI plan §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26), gap 9 and the todo table.

## Risks and open questions

- The tsconfig approach covers only `@buildanagent/*` packages. A child that imports a package under another scope would need its own entry.
- **Who decides.** The owner decides whether a cause that is left after this fix is worth another todo.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
