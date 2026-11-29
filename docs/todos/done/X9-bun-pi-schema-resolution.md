# X9: Fix `@earendil-works/pi-schema` resolution under Bun

| Field | Value |
| --- | --- |
| ID | `X9` |
| Status | `done` |
| Plan | [CI §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26) |
| Round / milestone | Round X (CI) |
| Depends on | X6 |
| Size | M (a few hours) |

## Goal

[X6](../done/X6-bun-runtime-compatibility.md) measured that `@earendil-works/pi-schema` fails to resolve under Bun's handling of the workspace's `source` export condition: `sdk/test/workerd-validator.test.ts` (a whole suite) and `cli/test/bin.test.ts` both fail with `Cannot find package '@earendil-works/pi-schema'` or `Cannot find module`, resolving fine under Node. This todo finds why Bun's resolver disagrees with Node's here and fixes it.

## Context

- [CI §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26), gap 3: the measured failures.
- `@earendil-works/pi-schema`'s own `package.json`: its `exports` map and whether it declares a `source` condition at all.
- The workspace root's own `tsconfig`/`package.json` resolution settings that establish the `source` condition in the first place.
- Bun's module-resolution docs, for how it orders and interprets custom export conditions versus Node's resolver.

## Scope

**In scope**

- Reproduce the failure directly (`bun --bun x node -e "require('@earendil-works/pi-schema')"` or the equivalent import, inside `sdk` and `cli`) and get the exact resolution error.
- Compare `@earendil-works/pi-schema`'s `exports` map against what Bun actually requests versus what Node requests, to find the mismatch.
- Fix it: either in this repo's resolution config (a condition order Bun respects), in how `sdk`/`cli` import the package, or by filing upstream against `@earendil-works/pi-schema` if the package's own `exports` map is the problem.
- Confirm `sdk/test/workerd-validator.test.ts` and `cli/test/bin.test.ts` pass under Bun once fixed.

**Out of scope** (and which todo covers it)

- Any other X6 gap (X7, X8, X10–X15).

## Tasks

- [x] Reproduce the exact resolution failure under Bun and capture the error.
- [x] Inspect `@earendil-works/pi-schema`'s `exports` map and this repo's condition-order config side by side.
- [x] Identify the mismatch and the smallest fix (repo-side config, import-site change, or upstream package fix).
- [x] Apply the fix and re-run `sdk/test/workerd-validator.test.ts` and `cli/test/bin.test.ts` under both Node and Bun.

## Acceptance criteria

- [x] `sdk/test/workerd-validator.test.ts` and `cli/test/bin.test.ts` pass under both Node and Bun, or CI plan §3h's gap 3 is updated with a confirmed, cited reason they can't. `bin.test.ts` passes under both. `workerd-validator.test.ts` passes under Node and now resolves pi-schema under Bun, but then stops at Miniflare's `ECONNREFUSED` (gap 1, X7); §3h gap 3 says so.
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally under Node. Not ticked: each fails on something this todo didn't touch (see Outcome).

## Tests

The existing `workerd-validator.test.ts` and `bin.test.ts` suites are the evidence; no new tests, just a second run under Bun.

## Docs to update

- [CI plan §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26), gap 3.

## Outcome

- **Cause: pi-schema's `exports` map names a `source` file its tarball lacks, and Bun doesn't fall through to the next condition.** pi-schema 1.5.2 lists `"source": "./src/index.ts"` before `types` and `import` and publishes only `dist/`. Vitest passes `--conditions source` to its workers, and three CLI tests spawn the binary with `--conditions=source`, so `source` matches. Plain `bun` resolves `dist/index.js`; with `--conditions=source`, Bun's `import.meta.resolve` and loader throw `Cannot find package` / `Cannot find module`. Bun's [module-resolution docs](https://bun.sh/docs/runtime/module-resolution) say the first matching condition in `exports` decides the entry and describe `--conditions`, but don't say what happens when the matched file is missing, so that part is measured. Node's `import.meta.resolve` returns the missing `src/index.ts` URL unchecked, which is why the test's old `import.meta.resolve` worked there.
- **Fix, repo-side, test files only.** `sdk/test/workerd-validator.test.ts` now finds pi-schema's `dist/` by walking up to the nearest `node_modules/@earendil-works/pi-schema` instead of resolving the package. `cli/test/source-condition.mjs`, already preloaded by `bin.test.ts`, `transcripts.test.ts` and `capstone-rpc.test.ts`, keeps Node's `register` hook and loads the new `cli/test/source-condition-bun.mjs` under Bun. That file walks up to the nearest `node_modules` to find the harness and its pi-schema install, because the harness exports no `package.json`. It then registers a Bun plugin that serves pi-schema and `pi-schema/formats` as virtual modules over the built files. The first attempt, a plugin `onResolve`, never fires for a bare specifier that fails to resolve. No `src/` or `package.json` changed, so no changeset.
- **Results, Bun 1.4.4 against Node 24.19.0, `vitest run`.** `cli`: before, 10 of 93 failed under Bun (`bin.test.ts` 4, `transcripts.test.ts` 5, `capstone-rpc.test.ts` 1, all `Cannot find module '@earendil-works/pi-schema'` or a timeout behind it) and 93 passed under Node; after, 93 of 93 pass under both. `sdk/test/workerd-validator.test.ts`: Node passes before and after; Bun failed at import with `ResolveMessage: Cannot find package`, and now fails at `mf.dispatchFetch` with `ECONNREFUSED`, the Miniflare gap ([X7](../ready/X7-bun-miniflare-workerd.md)).
- **Not run or not green here, none caused by this change.** `pnpm check` reports 1 error and 27 warnings, all in `apps/manual`. `packages/sdk`'s `docs-check.test.ts` fails the same way on main (the leaked `__CF_USER_TEXT_ENCODING`). Root `pnpm test` needs Linux's `unshare`, so CI runs it.
- **Left alone.** `harness`'s second-process tests spawn with the same Node-only hook; [X14](../ready/X14-harness-unresolved-bun-failures.md) can reuse the plugin. Whether to report pi-schema upstream is the owner's call; the pull request body holds draft text.

## Risks and open questions

- If the mismatch is in `@earendil-works/pi-schema`'s own `exports` map, the fix may need to land upstream, and then wait on a release.
- **Who decides.** The owner decides whether to file upstream or work around it locally if upstream will be slow.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step. Not ticked: see Outcome.
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
