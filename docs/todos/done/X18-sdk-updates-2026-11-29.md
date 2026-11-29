# X18: Land the SDK updates that run 46292612232 couldn't open

| Field | Value |
| --- | --- |
| ID | `X18` |
| Status | `done` |
| Plan | [CI §3c](../../plans/ci.md#3c-weekly-sdk-updates-added-2026-11-19) |
| Round / milestone | Round X (CI) |
| Depends on | [X17](../done/X17-sdk-updates-peer-suffixes.md) |
| Size | M (a few hours) |

## Goal

`sdk-updates.yml` run 46292612232 (2026-11-29) planned updates for six harnesses but opened pull requests only for langchain (#516) and vercel-ai-sdk (#517), because `sdk-updates.mjs check` refused the other four lockfiles. X17 fixed the check. The owner asked on 2026-11-29 for one pull request that applies the remaining updates. This todo bumps claude-agent-sdk, cloudflare-agents, openai-agents-sdk and pi to the plan job's releases. Each harness is verified offline and committed, then checked as the `open-pr` job would run it.

## Context

- [CI §3c](../../plans/ci.md#3c-weekly-sdk-updates-added-2026-11-19): the plan's age and range rules, and what `check` allows.
- `node scripts/ci/sdk-updates.mjs plan`, run 2026-11-29: the same bumps as the run's plan job. google-adk and copilot-sdk have none.

## Scope

**In scope**

- One bump commit per harness: its `package.json` pins, `pnpm-lock.yaml` and `results/`.
- `sdk-updates.mjs check` on each commit, against the commit before it.

**Out of scope** (and which todo covers it)

- langchain and vercel-ai-sdk: their workflow pull requests, #516 and #517.
- Re-mirroring each SDK's docs at its new tag and updating its reference's pinned version: a follow-up per SDK.

## Tasks

- [x] Bump each harness with `sdk-updates.mjs apply`, install, verify and test it; keep a harness at its pin if verify or its tests fail.
- [x] Run the fixed check on each bump commit.
- [x] Record the outcome below.

## Acceptance criteria

- [x] Each bumped harness's `pnpm run verify` and `pnpm test` pass, and its bump commit passes `sdk-updates.mjs check`.
- [x] `pnpm check`, `pnpm typecheck` and the CI results-drift check pass.

## Tests

None added; the acceptance criteria name the runs.

## Docs to update

CI plan §4's todo table and `docs/plans/reviews/fact-check-ci.md`.

## Risks and open questions

The verify runs execute the new releases' code locally, under the harness scripts' allowlisted environment. The SDK references still name the old pins and mirror the old docs: re-mirror each SDK's docs at its new tag and update its reference's pinned version in a follow-up.

## Outcome

All four harnesses moved to the planner's releases; none had to stay at its pin. Each bump commit passed `pnpm install`, the harness's `pnpm run verify` and `pnpm test` offline, and then `node scripts/ci/sdk-updates.mjs check <harness> <commit>~1 <commit> "<bumps>"` with main's script after X17 merged:

| Harness | Pins | verify | test | check |
| --- | --- | --- | --- | --- |
| claude-agent-sdk | `@anthropic-ai/claude-agent-sdk` 0.3.327 → 0.3.330, `@anthropic-ai/sdk` 1.8.0 → 1.12.0 | pass | pass | pass |
| cloudflare-agents | `@ai-sdk/anthropic` 4.0.105 → 4.0.107, `@ai-sdk/openai` 4.0.118 → 4.0.122, `@ai-sdk/provider` 4.0.38 → 4.0.39, `@cloudflare/ai-chat` 0.12.2 → 0.12.3, `@cloudflare/workers-types` 5.20261116.1 → 5.20261121.1, `agents` 0.33.0 → 0.34.0, `ai` 7.0.173 → 7.0.179, `just-bash` 3.6.0 → 3.6.1, `miniflare` 5.20261113.0-beta → 5.20261119.0-beta | pass | pass | pass |
| openai-agents-sdk | `@ai-sdk/openai` 4.0.118 → 4.0.122, `ai` 7.0.173 → 7.0.179, `openai` 7.57.0 → 7.62.0 | pass | pass | pass |
| pi | the six `@earendil-works/pi-*` pins 1.5.2 → 1.6.0 | pass | pass | pass |

Each bump commit carries the `results/` that the run's own Linux `update` job wrote for the same bumps (its `update-<harness>` artifact, minus `results/live/`, which no verify run writes), not the macOS run's. The macOS results held:

- this machine's paths and temp folders;
- Node's macOS reporter output;
- one claude-agent-sdk doc example that ran only because macOS provides the sandbox Linux lacks.

The Linux and macOS transcripts matched.

pnpm's shared resolution also moves other importers, as CI §3c describes, and the check accepts each move:

- `apps/docs`, `apps/manual` and `apps/site`: `wrangler`'s optional peer `@cloudflare/workers-types` follows the bump to 5.20261121.1.
- `packages/agent-safety`: `agents@0.33.0` gets a new peer hash, its `just-bash` peer follows the bump to 3.6.1, and `pi-ai@1.5.2`'s optional `undici` peer moves from 8.12.3 to 8.12.4, which pi 1.6.0 brings.
- `verify/langchain`: its `@langchain/*` snapshots resolve the peer `openai` 7.62.0 in place of 7.57.0, and `undici` 8.12.4. Its `verify` and `test` still pass locally with no transcript change, and #516's lockfile will need a rebase onto this one.

## Definition of done

- [x] Claimed: the first commit created this file in `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check` and `pnpm typecheck` pass locally, and `pnpm test` passes except `verify/copilot-sdk`, whose tests need Linux namespaces and which this change leaves alone; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
