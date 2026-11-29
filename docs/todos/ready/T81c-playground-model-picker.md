# T81c: Let the reader pick a model, see where it downloads from and learn what the browser may delete

| Field | Value |
| --- | --- |
| ID | `T81c` |
| Status | `ready` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T81b](../ongoing/T81b-playground-local-model-engine.md) |
| Size | M |

## Goal

Give the reader the owner's model switcher: a scripted model with no download, and the local models grouped by provider with a mark for each provider (a vendor's official mark where its brand guidelines allow it, a monogram badge otherwise), plus a setup dialog that shows each model's download source and size and a notice that the browser may take a download back.

## Context

- [`browser-playground.md`](../../research/book/browser-playground.md), "The owner reviewed one design on 2026-11-28" (the picker) and "WebLLM is the closest runtime" (the storage notice and the sizes).
- [T81a](../done/T81a-playground-tool-calling-spike.md) and [its report](../../research/book/tool-calling-on-small-browser-models.md): the picker may offer Qwen3 1.7B and 4B, which pass, and not Qwen3 0.6B, which fails. SmolLM3 3B was not measured, so it is not offered.
- The owner's open questions 1 and 2: where the weights live, and which model is the desktop default. The default is Qwen3 1.7B, which the owner proposed and the measurement supports: it is both the most reliable of the models that pass (94 of 95 runs, against 81 for 4B) and the fastest (a median of 2.4 s per run, against 5.3 s).
- MDN's page on storage quotas and eviction: a browser may evict a whole origin under pressure, and Safari deletes script-written data after seven days of browser use without a visit when tracking prevention is on.

## Scope

**In scope**

- A picker grouped by provider (Qwen and the scripted model), with a mark for each provider and model (see the brand-terms task below), a size, a "recommended" mark on the default and a "download needed" or "ready" state.
- A setup dialog, shown before the first download, that names the source host, the size, what stays in the browser's cache and a button to remove it. It reads each model's size from the weights' repository at build time instead of repeating numbers that go stale.
- A storage notice in the dialog: the browser may delete the download, and the reader can download again.
- The choice and the readiness remembered in `localStorage`, with a try/catch and a working page without it.
- Only the models T81a approved, Qwen3 1.7B and 4B, with 1.7B as the default.

**Out of scope**

- Phones' list of models (T84).

## Tasks

- [ ] Check each vendor's brand terms (Alibaba's Qwen, Hugging Face and any other maker the picker names) for whether the book may show its official mark, and record the terms and the verdict in the todo's notes. The owner suggested provider and model icons ("Maybe use the providers/models icons too"); the design drew monograms because copying vendors' logos into a mockup risks misusing their marks, and the coordinating session told the owner so, with no objection. Use an official mark only where the guidelines allow it, and a monogram otherwise.
- [ ] Build the picker and its marks with the book's tokens in both themes.
- [ ] Build the setup dialog and the remove button, and read the sizes at build time.
- [ ] Add the storage notice and the persistence-request wording, without asking the browser for persistent storage unless the owner decides to.
- [ ] Add a Playwright check for the dialog, the picker and the remove button against a stub engine.

## Acceptance criteria

- [ ] The picker lists only models T81a cleared, grouped by provider, with a mark and a size each, and every official mark has a recorded brand-terms verdict that allows it.
- [ ] The dialog states the source host and the size before any download starts, and no weight is requested before the reader confirms.
- [ ] Removing a model deletes its cache, and the picker shows "download needed" again.
- [ ] Sizes in the dialog come from the build, and a test fails if one is hard-coded.
- [ ] Keyboard and screen-reader use work, and both themes pass the contrast checks.

## Tests

Vitest for the size reader and the stored choice; a Playwright check, `check:playground-picker`, for the dialog and the remove button.

## Docs to update

`apps/manual/README.md` and the book plan's BK25 with the final model list.

## Risks and open questions

- T81a checked the licences. The three Qwen3 model cards state Apache-2.0, while the `mlc-ai` and `onnx-community` builds the picker downloads state none and name the Qwen3 model as their `base_model`. The setup dialog therefore cites Qwen3's licence and links the original model card.
- The weights' host is the owner's open question 1.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
