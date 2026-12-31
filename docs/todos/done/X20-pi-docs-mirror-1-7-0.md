# X20: Re-mirror the Pi docs at v1.7.0

| Field | Value |
| --- | --- |
| ID | `X20` |
| Status | `done` |
| Plan | [Pi reference](../../reference/pi/README.md); [CI §3c](../../plans/ci.md#3c-weekly-sdk-updates-added-2026-11-19) |
| Round / milestone | Round X (CI) |
| Depends on | None |
| Size | M (a few hours) |

## Goal

`verify/pi` pins Pi 1.7.0, but `docs/reference/pi/source` still mirrors the docs at tag `v1.5.2`. This todo mirrors the docs at `v1.7.0` and re-verifies them, so the reference, the guide and the fact-check describe the release the repo tests.

## Context

- [`docs/reference/pi/fact-check.md`](../../reference/pi/fact-check.md) and its README carry a dated note on the mismatch: the settings check finds `notices` undocumented and `enableInstallTelemetry` documented but missing.
- `verify/pi/results/factcheck-api.json`: the raw settings diff.
- The `pi-coding-agent` CHANGELOG: 1.6.1 replaced `showCacheMissNotices` with `notices.*`, and 1.7.0 removed `enableInstallTelemetry`, its getter and setter, and `PI_TELEMETRY`.
- AGENTS.md, "Process for documenting an SDK": the steps this todo repeats.

## Scope

**In scope**

- Re-mirror `docs/reference/pi/source` from tag `v1.7.0`, the tag that matches `verify/pi`'s pin.
- Re-run the four `verify/pi` tiers and update `guide.md`, `fact-check.md` and the README to 1.7.0, removing the dated notes.

**Out of scope** (and which todo covers it)

- Changing the `verify/pi` pin. The weekly update check owns it.

## Tasks

- [x] Fetch the Pi docs at tag `v1.7.0` (done at `v1.11.0`) into `docs/reference/pi/source`, and record the mirror date.
- [x] Run `verify/pi`'s checks and read `verify/pi/results/`.
- [x] Update `guide.md` for the settings and behavior that changed between 1.5.2 and 1.7.0.
- [x] Rewrite `fact-check.md` and the README for 1.7.0, and drop the November 2026 notes.

## Acceptance criteria

- [x] `docs/reference/pi/source` matches the tag of `verify/pi`'s pin, `v1.11.0`.
- [x] `verify/pi/results/factcheck-api.json` lists neither `notices` as undocumented nor `enableInstallTelemetry` as missing.
- [x] `pnpm check` and `pnpm check:links` pass.

## Tests

Run `pnpm run verify` for `verify/pi` and compare its results with the claims in `fact-check.md`.

## Docs to update

`docs/reference/pi/guide.md`, `fact-check.md` and `README.md`.

## Risks and open questions

Pi 1.7.0 may have changed behavior the guide describes beyond the two settings; the re-verify step finds out.

## Implementation record

The weekly update of 2026-12-29 raised `verify/pi`'s pin to 1.11.0 before this todo started, so the docs were mirrored at `v1.11.0` instead of `v1.7.0` (commit `968e9384`, fetched 2026-12-31). Every tier ran again. The [fact-check log](../../plans/reviews/fact-check-pi-1-11-0.md) lists each changed claim. The settings check no longer reports a difference between the docs and the package. Beyond the two settings, the default system prompt gained a `model` section, an abort during a batch of tool calls now gives every call a result, and our skill's model id had left Pi's catalog.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step (open: CI ran the test suite, because some tests are known to fail on the owner's Mac)
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
