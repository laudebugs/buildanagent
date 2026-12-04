# L15b: Write the blog's first article, on running an agent in a browser

| Field | Value |
| --- | --- |
| ID | `L15b` |
| Status | `ready` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) |
| Round / milestone | Round L (publish and docs, added 2026-12-04) |
| Depends on | [L15a](L15a-blog-section.md) |
| Size | M (a few hours) |

## Goal

Publish the blog's first article at `buildanagent.fyi/blog/`. It tells how the playground in the manual runs an agent loop against a model in the reader's browser tab, with no server. It reads as a discovery: the article states five conjectures, tests each one and reports which survived. The owner asked for it on 2026-12-04 and chose the opening questions: what it takes to run a model in a browser with no server, whether a small model can drive an agent loop, which tests pick the model, how to isolate it, and why to go beyond a scripted model.

## Context

- The first draft, written 2026-12-04 with the owner in a Claude Code session, is the starting point. It is committed on the branch `draft/running-an-agent-in-a-browser` at `apps/site/src/pages/blog/running-an-agent-in-a-browser.md`, and the first commit of this todo takes it with `git checkout draft/running-an-agent-in-a-browser -- apps/site/src/pages/blog/running-an-agent-in-a-browser.md`. The first commit of this todo adds it at the same path. It states every number from the research reports below and cites none yet.
- [`docs/research/book/tool-calling-on-small-browser-models.md`](../../research/book/tool-calling-on-small-browser-models.md): T81a's measurement of Qwen3 0.6B, 1.7B and 4B, the pass rule, the failure modes and the memory guard. Source of the model table.
- [`docs/research/book/more-small-models-for-the-playground.md`](../../research/book/more-small-models-for-the-playground.md): T81f's six more models, their tool-call formats, T81h's native-format test and T81i's Hermes bridge. Source of the confound section.
- [`docs/research/book/browser-playground.md`](../../research/book/browser-playground.md): the choice of WebLLM, WebGPU support and hosting.
- `apps/manual/src/playground/` (`host.ts`, `bundle.ts`, `local-model/`) and `apps/manual/public/_headers`: the sandboxed frame, the fetch shim, the bridge and the content security policy. Source of the sandbox and bridge sections.
- [WebLLM's README](https://github.com/mlc-ai/web-llm/blob/main/README.md) and its source at 0.2.89: the primary sources for what WebLLM does. The research reports' fact-check logs (`docs/research/book/fact-check-*.md`) cite them.

## Scope

**In scope**

- Fact-check the draft section by section against its sources, in a log with row ids `L15b-<n>`, beside the landing page's log.
- Replace the draft's illustrative tool-call envelope with a real one from [`docs/research/book/tool-calling-spike-run/results.jsonl`](../../research/book/tool-calling-spike-run/results.jsonl).
- Add links from the article to the manual's playground and to the research reports, and add the article's front matter. The links are absolute (`https://manual.buildanagent.fyi/...` and `https://github.com/laudebugs/buildanagent/blob/main/...`), because a relative link resolves against `/blog/<slug>/`.
- Add a link to `/blog/` from the site's landing page or footer, unless the owner puts it in the shared header (see [L15a](L15a-blog-section.md)).

**Out of scope** (and which todo covers it)

- The blog itself: [L15a](L15a-blog-section.md).
- Re-running any measurement. The article reports the 2026-11-29 runs and says so.
- Choosing more models for the picker. The owner paused the model search on 2026-11-29.

## Tasks

- [ ] Add the draft as a post and make L15a's build checks pass on it.
- [ ] Fact-check each section before the next is edited. Log every number and every claim about WebLLM, the sandbox and the bridge as ✅, ✏️ or ⚠️ in `docs/plans/reviews/fact-check-running-an-agent-in-a-browser.md` (the folder `scripts/ci/fact-check-log.mjs` reads, as for `fact-check-landing-page.md`), and run `pnpm fact-check-logs --write`.
- [ ] Re-read the two research reports in full for the model numbers: 94 and 81 of 95, the 0.6B result, the six models' scores, and the native-format screen of 13 of 19 and 6 of 19.
- [ ] Check the claim that the bridge was built around Qwen3 against `apps/manual/spikes/tool-calling/` and the git history, and state the finding. The draft says the bridge borrows Qwen3's tool-result wrapping and that Qwen3 was measured first.
- [ ] Replace the sample envelope with one from a recorded run.
- [ ] Confirm the draft's title and date with the owner. The draft's title says "Five Conjectures" and its date is 2026-12-04.
- [ ] Link `/blog/` from the site's landing page or footer, re-run `apps/site/test/landing.test.ts`, and add a row to `docs/plans/reviews/fact-check-landing-page.md` for any new claim in the landing copy.
- [ ] Run the writing review on the whole post and fix its findings.

## Acceptance criteria

- [ ] The landing tests pass with the new link, and the landing log has a row for each new claim
- [ ] The post builds in `apps/site`, passes the docs-writing checks and appears first in the blog index
- [ ] Every number in the post has a row in the fact-check log, and no row is ⚠️ without a stated reason
- [ ] The post says which results are single-machine, single-day measurements, and names the Qwen3 confound
- [ ] Every link in the post is absolute and resolves (`pnpm check:links` covers only repository paths), and the post's code blocks match what the playground sends
- [ ] A code block of more than five lines comes from a tested example file, as [docs-writing.md](../../guidelines/docs-writing.md) requires, and the post's blocks stay at five lines or fewer unless one does
- [ ] The post ends on a conclusion and a call to try a listing in the playground, not on a caveat

## Tests

L15a's blog tests cover the build and the post's links. `scripts/ci/fact-check-log.mjs` checks the fact-check log.

## Docs to update

The plan's todo table.

## Risks and open questions

- The measurements describe WebLLM 0.2.89 and one M1 Pro on 2026-11-29. A later release may change the `tools` result, so the post says "as of November 2026".
- The post names models and a Hugging Face host. The licence of each model the post names should be stated as the research report states it, and the owner dropped three models over licence terms, so the post lists only the models it measured.
- Whether the post should go out before `check:playground-picker` and `check:playground-panel` pass again. They fail on `main` after #537, as [T81e](../done/T81e-playground-local-model-for-agents-and-langchain.md) records.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
