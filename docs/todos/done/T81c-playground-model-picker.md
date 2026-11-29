# T81c: Let the reader pick a model, see where it downloads from and learn what the browser may delete

| Field | Value |
| --- | --- |
| ID | `T81c` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T81b](../done/T81b-playground-local-model-engine.md) |
| Size | M |

## Goal

Give the reader the owner's model switcher: a scripted model with no download, and the local models grouped by provider with a mark for each provider (a vendor's official mark where its brand guidelines allow it, a monogram badge otherwise), plus a setup dialog that shows each model's download source and size and a notice that the browser may take a download back.

## Context

- [`browser-playground.md`](../../research/book/browser-playground.md), "The owner reviewed one design on 2026-11-28" (the picker) and "WebLLM is the closest runtime" (the storage notice and the sizes).
- [T81a](../done/T81a-playground-tool-calling-spike.md) and [its report](../../research/book/tool-calling-on-small-browser-models.md): the picker may offer Qwen3 1.7B and 4B, which pass, and not Qwen3 0.6B, which fails. SmolLM3 3B was not measured, so it is not offered.
- The owner's open questions 1 and 2: where the weights live, and which model is the desktop default. Qwen3 1.7B is the recommended model (the owner later decided, on 2026-11-29, that the first Run plays the scripted model), which the owner proposed and the measurement supports: it is both the most reliable of the models that pass (94 of 95 runs, against 81 for 4B) and the fastest (a median of 2.4 s per run, against 5.3 s).
- MDN's page on storage quotas and eviction: a browser may evict a whole origin under pressure, and Safari deletes script-written data after seven days of browser use without a visit when tracking prevention is on.

## Scope

**In scope**

- A picker grouped by provider (Qwen and the scripted model), with a mark for each provider and model (see the brand-terms task below), a size, a "recommended" mark on 1.7B and a "download needed" or "ready" state.
- A setup dialog, shown before the first download, that names the source host, the size, what stays in the browser's cache and a button to remove it. It reads each model's size from the weights' repository at build time instead of repeating numbers that go stale.
- A storage notice in the dialog: the browser may delete the download, and the reader can download again.
- The choice and the readiness remembered in `localStorage`, with a try/catch and a working page without it.
- Only the models T81a approved, Qwen3 1.7B and 4B, with 1.7B recommended; the owner decided on 2026-11-29 that the first Run plays the scripted model.

**Out of scope**

- Phones' list of models (T84).

## Tasks

- [x] Check each vendor's brand terms (Alibaba's Qwen, Hugging Face and any other maker the picker names) for whether the book may show its official mark, and record the terms and the verdict in the todo's notes. The owner suggested provider and model icons ("Maybe use the providers/models icons too"); the design drew monograms because copying vendors' logos into a mockup risks misusing their marks, and the coordinating session told the owner so, with no objection. Use an official mark only where the guidelines allow it, and a monogram otherwise.
- [x] Build the picker and its marks with the book's tokens in both themes.
- [x] Build the setup dialog and the remove button, and read the sizes at build time.
- [x] Add the storage notice and the persistence-request wording, without asking the browser for persistent storage unless the owner decides to.
- [x] Add a Playwright check for the dialog, the picker and the remove button against a stub engine.

## Acceptance criteria

- [x] The picker lists only models T81a cleared, grouped by provider, with a mark and a size each, and every official mark has a recorded brand-terms verdict that allows it. Evidence: `PICKER_GROUPS` and `test/model-choice.test.ts`; `check:playground-picker` asserts the groups, marks, sizes and first choice (the scripted model) in both themes. No official mark is shown, so no verdict needs to allow one (see Notes).
- [x] The dialog states the source host and the size before any download starts, and no weight is requested before the reader confirms. Evidence: `check:playground-picker` counts the engine worker's and the model hosts' requests while the dialog is open and after Escape (zero), and after confirming (one weight shard, from the stub).
- [x] Removing a model deletes its cache, and the picker shows "download needed" again. Evidence: `check:playground-picker` reads the Cache API before and after Remove (five keys, then none) and the picker's state; `removeCachedModel()` is unit-tested.
- [x] Sizes in the dialog come from the build, and a test fails if one is hard-coded. Evidence: `modelDownloads()` feeds the manifest and fails the build on a stale measurement; `test/model-choice.test.ts` scans the panel's code for any measured size.
- [x] Keyboard and screen-reader use work, and both themes pass the contrast checks. Evidence: native radio buttons in a fieldset per provider, a modal `<dialog>` with focus on Cancel, Escape and focus return, all driven by keyboard in `check:playground-picker`, which also finds no axe-core violation and no text below 4.5:1 in the light and the dark theme.

## Tests

Vitest for the size reader and the stored choice; a Playwright check, `check:playground-picker`, for the dialog and the remove button.

## Docs to update

`apps/manual/README.md` and the book plan's BK25 with the final model list.

## Risks and open questions

- T81a checked the licences. The three Qwen3 model cards state Apache-2.0, while the `mlc-ai` and `onnx-community` builds the picker downloads state none and name the Qwen3 model as their `base_model`. The setup dialog therefore cites Qwen3's licence and links the original model card.
- The weights' host is the owner's open question 1.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Notes

### Brand terms, checked on 2026-11-29

The picker draws monograms, "S" for the scripted model and "Q" for Qwen, with a size mark for each model, in the book's panel tokens. Neither vendor's terms clearly allow its official mark, so the conservative choice applies.

| Maker | What we found | Verdict |
| --- | --- | --- |
| Qwen (Alibaba Cloud) | No published Qwen or Alibaba Cloud brand or logo guideline turned up in searches of qwen.ai and alibabacloud.com; only Alibaba Cloud's IP-violation reporting policy ([alibabacloud.com/help/tc/legal/latest/411745](https://www.alibabacloud.com/help/tc/legal/latest/411745)), which states no usage terms. Qwen3's licence, Apache-2.0 ([Qwen/Qwen3-1.7B LICENSE](https://huggingface.co/Qwen/Qwen3-1.7B/blob/main/LICENSE)), says in section 6 that it "does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except as required for reasonable and customary use in describing the origin of the Work". Logo pages on third-party sites (Toolradar, ZenMux) are not Alibaba's terms. | Monogram. The name "Qwen3" in text describes the work's origin, which section 6 allows. |
| Hugging Face | The [brand page](https://huggingface.co/brand) offers its logo files "to use in your projects" but states no terms. The [terms of service](https://huggingface.co/terms-of-service) say its "trademarks, and logo" remain its "exclusive property" and that users "may not alter, reproduce, republish, license any of our proprietary materials" without written permission. | Monogram, and no Hugging Face mark at all: the dialog names `huggingface.co` as a host in plain text only. |

The licence links go to the original model cards, [Qwen/Qwen3-1.7B](https://huggingface.co/Qwen/Qwen3-1.7B) and [Qwen/Qwen3-4B](https://huggingface.co/Qwen/Qwen3-4B), whose `cardData.license` read `apache-2.0` through the Hugging Face API on 2026-11-29.

### Choices made in the build

- **Scope.** Only `packages/sdk` tabs show the picker. The other runnable tabs show one line saying they run on the scripted model, because a disabled picker would offer a choice the reader cannot make; T81d and T81e add the picker there.
- **The query switch.** `?local-model=` stays as a one-page override for tests and debugging. It is never stored, and it still opens the dialog before a download.
- **The sizes.** `scripts/model-sizes.ts` sums the files WebLLM fetches at each pinned revision from Hugging Face's tree API, plus the library from GitHub's contents API, into the committed `model-sizes.json`. The build checks the JSON against the pins offline and fails when it is stale. *A deviation the owner may revisit:* the sizes come from this committed measurement, verified against the pins at build time, rather than from a network fetch during the build, so CI stays offline. A new pin therefore needs `model-sizes` run by hand before the build passes. As of 2026-11-29: Qwen3 1.7B, 986,150,347 bytes in 34 files; Qwen3 4B, 2,281,400,242 bytes in 78 files. T81b's line said 968 MB, the tensor cache's `ParamBytes`, which counts the weights alone.
- **Persistent storage.** The book does not call `navigator.storage.persist()`. The notice says the browser may delete the download and that Run asks again.
- **The dialog's length.** The owner found the first dialog wordy. The writing review cut it to one or two short sentences a fact, and left out Safari's seven-day rule, which the notice's one sentence already covers.

### For the owner

- **The first-run model (decided).** On 2026-11-29 the owner decided that a reader's first Run plays the scripted model. With no stored choice and no `?local-model=` override, the picker starts on the scripted model, so the first Run opens no dialog and downloads nothing. Qwen3 1.7B keeps its "Recommended" tag. Choosing it only stores the choice: the next Run, or the picker's "About the … download" button, opens the setup dialog, and the picker shows "Download needed" until then. This replaces the earlier plan to start on 1.7B. The question put to the owner said that choosing 1.7B opens the dialog; the build never did that, so the docs now say what the build does.
- **The sizes (a deviation to revisit).** The sizes come from the committed `model-sizes.json`, which the build checks against the pins, not from a fetch during the build, so CI stays offline. The owner may prefer a fetch at build time; see "The sizes" above.
- **Persistent storage** stays unrequested until the owner decides.
- **The marks** are monograms; an official Qwen or Hugging Face mark would need written permission or a published guideline.
- **WebKit.** `check:header`'s two WebKit phone keyboard checks fail on `main` too; this todo leaves them alone.

