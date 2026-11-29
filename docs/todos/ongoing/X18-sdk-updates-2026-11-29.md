# X18: Land the SDK updates that run 46292612232 couldn't open

| Field | Value |
| --- | --- |
| ID | `X18` |
| Status | `ongoing` |
| Plan | [CI §3c](../../plans/ci.md#3c-weekly-sdk-updates-added-2026-11-19) |
| Round / milestone | Round X (CI) |
| Depends on | [X17](../done/X17-sdk-updates-peer-suffixes.md) |
| Size | M (a few hours) |

## Goal

`sdk-updates.yml` run 46292612232 (2026-11-29) planned updates for six harnesses but opened pull requests only for langchain (#516) and vercel-ai-sdk (#517), because `sdk-updates.mjs check` refused the other four lockfiles. X17 fixed the check. The owner asked on 2026-11-29 for one pull request that applies the remaining updates. This todo bumps claude-agent-sdk, cloudflare-agents, openai-agents-sdk and pi to the planner's releases, runs each harness's verify and tests offline, commits the refreshed results, and runs the fixed check on each bump commit as the workflow would.

## Context

- [CI §3c](../../plans/ci.md#3c-weekly-sdk-updates-added-2026-11-19): the plan's age and range rules, and what `check` allows.
- `node scripts/ci/sdk-updates.mjs plan`, run 2026-11-29: the same bumps as the run's plan job. google-adk and copilot-sdk have none.

## Scope

**In scope**

- One commit per harness: its `package.json` pins, `pnpm-lock.yaml` and `results/`.
- `sdk-updates.mjs check` on each commit, against the commit before it.

**Out of scope** (and which todo covers it)

- langchain and vercel-ai-sdk: their workflow pull requests, #516 and #517.
- Re-mirroring each SDK's docs at its new tag and updating its reference's pinned version: a follow-up per SDK.

## Tasks

- [ ] Bump each harness with `sdk-updates.mjs apply`, install, verify and test it; keep a harness at its pin if verify or its tests fail.
- [ ] Run the fixed check on each bump commit.
- [ ] Record the outcome below.

## Acceptance criteria

- [ ] Each bumped harness's `pnpm run verify` and `pnpm test` pass, and its bump commit passes `sdk-updates.mjs check`.
- [ ] `pnpm check`, `pnpm typecheck` and the CI results-drift check pass.

## Tests

Each harness's own `verify` and `test`, and `scripts/ci/results-drift.mjs`.

## Docs to update

None beyond this todo.

## Risks and open questions

The verify runs execute the new releases' code locally, under the harness scripts' allowlisted environment.

## Definition of done

- [x] Claimed: the first commit created this file in `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
