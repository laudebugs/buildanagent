# T78: Research a browser playground that runs the book's listings against a model on the reader's device

| Field | Value |
| --- | --- |
| ID | `T78` |
| Status | `done` |
| Plan | [Book plan §BK9, tier 4](../../plans/build-book.md#bk9-listings-come-from-real-regions-and-become-interactive-in-three-tiers-accepted-the-mechanism-is-proposed) |
| Round / milestone | Round T (textbook) |
| Depends on | [T5](../done/T5-book-interactive-listings.md) |
| Size | M |

## Goal

The owner asked on 2026-11-28 for a playground in the manual: an "Open playground" button, a model downloaded into the browser, and each chapter's samples written with the SDK version the reader is looking at. BK9 already names live editing as tier 4, to be weighed "once our SDK ships". This todo writes the research report that weighs it, records the design the owner reviewed that day, proposes decision BK25 and lists the build todos. Nothing is built here.

## Context

- [Book plan](../../plans/build-book.md) §1 (the non-goal on live code in a browser), BK9 (the four tiers) and BK15 (the assets-only Worker).
- [ADR 0059](../../decisions/0059-offline-manual-service-worker.md): the offline service worker, which a model cache must not collide with.
- [`apps/manual/README.md`](../../../apps/manual/README.md): how listings, tabs and replays work today.
- The owner's design review of 2026-11-28 on a private claude.ai design canvas, "Manual playground designs".

## Scope

**In scope**

- `docs/research/book/browser-playground.md` and its fact-check log.
- Decision BK25 and todos T79–T84 in the book plan. The owner accepted the playground and layout A on 2026-11-28.

**Out of scope**

- Any code. T79 onwards builds it.

## Tasks

- [x] Draft the report section by section with `/anthropic-skills:writing`, fact-checking each section before the next.
- [x] Review the whole report with `/anthropic-skills:writing-review` and fix every finding.
- [x] Add BK25 to the book plan, accepted for the playground and layout A, with todos T79–T84 in §5 (T80 and T81 split).
- [x] Run `pnpm check:links` and the fact-check log check.

## Acceptance criteria

- [x] The report states which SDKs' listings can run in a browser, with file evidence at the pinned versions.
- [x] It names the main technical risk (tool calling on small in-browser models) and the spike that settles it.
- [x] Every claim has a row in the fact-check log.
- [x] The open decisions are listed for the owner. Layout is decided (A, 2026-11-28); the three that remain open are the default model, model hosting and the inline scripted run.

## Tests

`pnpm check:links`; `pnpm fact-check-logs`.

## Docs to update

The book plan (BK25 and §5) and `AGENTS.md`'s list of `docs/research/book/` reports.

## Risks and open questions

The owner still settles weight hosting, the desktop default model and the inline scripted Run. T79 needs none of them.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`) (created directly in `ongoing/`; it never sat in `ready/`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step (docs only: `pnpm check`, `pnpm check:links` and `pnpm fact-check-logs` pass; `typecheck` and `test` cover no file this change touches)
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

Report and fact-check log written on 2026-11-28 ([browser-playground.md](../../research/book/browser-playground.md)). The owner accepted BK25 for the playground and layout A, so the book plan now holds BK25 and the todos T79, T80a, T80b, T81a, T81b, T81c, T82, T83 and T84 (the report's T80 and T81 are split because each was too large for one pull request). Three questions stay with the owner: where the weights live, the desktop default model and the inline scripted Run. The spike showed a sandboxed iframe runs our SDK's example with no request leaving the page, and that no package change is needed, only a `node:*` external setting and a build check.

Checks on 2026-11-28, after the medium review's fixes:

- `pnpm -s check:links`: "Markdown links: 870 files checked, no problems."
- `pnpm -s fact-check-logs`: "Fact-check logs: 41 checked, no problems."
