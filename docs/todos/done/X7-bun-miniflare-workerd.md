# X7: Find why Miniflare doesn't work under Bun

| Field | Value |
| --- | --- |
| ID | `X7` |
| Status | `done` |
| Plan | [CI §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26) |
| Round / milestone | Round X (CI) |
| Depends on | X6 |
| Size | L (a day: split it if you can) |

## Goal

[X6](../done/X6-bun-runtime-compatibility.md) measured that Miniflare (Cloudflare's local Workers simulator) fails outright under Bun: every `ECONNREFUSED` in `verify/cloudflare-agents` (13 of 13 examples), most of `agent-safety`'s Cloudflare-backed tests (28 of 28), and `harness/test/cloudflare/cloudflare.test.ts` (1 failure), all passing under Node on the same machine. This is the largest gap by test count of the nine X6 found. This todo finds why, and either fixes it or records that it's an upstream Miniflare/Bun limitation the project can't work around.

## Context

- [CI §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26), gap 1: the measured failures, with exact test counts.
- `.bun-version`: the exact Bun build (`1.4.4`) to reproduce against.
- Miniflare's own issue tracker and changelog, for any open Bun-compatibility report.

## Scope

**In scope**

- Reproduce one Miniflare `ECONNREFUSED` under Bun with verbose/debug logging on, and find the actual point of failure: a port Miniflare expects to bind that Bun's networking layer handles differently, a `workerd` child process Bun's `spawn`/`spawnSync` starts differently than Node's, or something else.
- Check whether Miniflare or `workerd` has a documented or open Bun-compatibility issue upstream.
- If a workaround exists (a Miniflare option, a Bun flag, a different way to start `workerd`), apply it to `verify/cloudflare-agents`, `agent-safety`'s Cloudflare-backed tests and `harness/test/cloudflare/cloudflare.test.ts`, and confirm all three pass under Bun.
- If no workaround exists, record the root cause and the upstream issue (filing one if none exists) in CI plan §3h, and say so plainly rather than leaving the gap unexplained.

**Out of scope** (and which todo covers it)

- Any other X6 gap (X8–X15).
- Adding Bun as a deployment target or package manager; both still need their own decision first (AGENTS.md, ADR 0033).

## Tasks

- [x] Reproduce the `ECONNREFUSED` under Bun with Miniflare's debug logging enabled; capture the exact failing connection (host, port, protocol).
- [x] Trace whether Miniflare's own process/network setup differs when started by Bun vs Node (strace/dtruss, or Miniflare's own internals, as needed).
- [x] Search Miniflare's and `workerd`'s issue trackers for existing Bun reports; file one if none exists and a root cause is found.
- [x] If a workaround exists, apply it and re-run `verify/cloudflare-agents`, `agent-safety`'s Cloudflare tests and `harness/test/cloudflare/cloudflare.test.ts` under Bun to confirm.
- [x] Update CI plan §3h's gap 1 with the finding (fixed, or upstream-blocked with a link).

## Acceptance criteria

- [ ] CI plan §3h's gap 1 is replaced with either a fix (and the three affected suites pass under Bun) or a confirmed, cited root cause with no workaround available.
- [ ] If fixed, `pnpm check`, `pnpm typecheck` and `pnpm test` pass under both Node and Bun for the touched packages.

## Tests

No new tests; existing Cloudflare-backed suites are the evidence, re-run under Bun once any fix lands.

## Docs to update

- [CI plan §3h](../../plans/ci.md#3h-bun-runtime-compatibility-measured-x6-added-2026-11-26), gap 1 and the per-package failure table.

## Risks and open questions

- This may be a genuine upstream limitation with no workaround, in which case Bun support stays blocked on Miniflare/`workerd` regardless of what the rest of X7–X15 fix.
- **Who decides.** The owner decides whether to file or follow an upstream issue, and how long to spend investigating before accepting the block.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

Miniflare's `ECONNREFUSED` under Bun comes from Bun's `undici` shim, not from workerd or from how Bun starts it. `mf.dispatchFetch` hands `undici.fetch` a custom `dispatcher` that rewrites the request's origin to workerd's real address. Bun's built-in `undici` replacement ignores the option, so the request goes to `localhost:80` and is refused. workerd starts normally, and a plain `fetch` to the address `mf.ready` returns works. Bun's tracker has the closest report, [oven-sh/bun#39247](https://github.com/oven-sh/bun/issues/39247), which wrangler's own error message cites for this case. Miniflare's tracker has none, so nothing was filed.

Under Bun only, the workaround sends the request to the address `mf.ready` returns, with an `MF-Original-URL` header. It also follows redirects as the request's `redirect` mode asks and throws the Worker's uncaught exception, as `dispatchFetch` does. Three copies carry it: `verify/cloudflare-agents`, `agent-safety`'s `test/miniflare.ts` and `harness`'s `test/cloudflare/dispatch.ts`. Each names the others, so all three go together once Bun fixes [#39247](https://github.com/oven-sh/bun/issues/39247). Under Bun 1.4.4, `verify/cloudflare-agents` runs 13 of 13 examples and `agent-safety` passes 475 of 475, matching Node 24.19.0. `harness`'s `test/cloudflare` doesn't load under Bun for a second reason: Vitest's SSR dependency optimizer makes Bun bundle `esbuild`, which refuses. With the optimizer off for one run, `cloudflare.test.ts` passes 56 of 56 under Bun, so the acceptance criterion for `harness` is not met under the repository's config. That cause moves to [X14](../ongoing/X14-harness-unresolved-bun-failures.md). The CI plan's §3h gap 1 records all of this.
