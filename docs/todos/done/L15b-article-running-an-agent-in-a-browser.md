# L15b: Write the blog's first article, on running an agent in a browser

| Field | Value |
| --- | --- |
| ID | `L15b` |
| Status | `done` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) |
| Round / milestone | Round L (publish and docs, added 2026-12-04) |
| Depends on | L15a |
| Size | M (a few hours) |

## Goal

Publish the blog's first article at `buildanagent.fyi/blog/`, titled "Can a Browser Tab Run an Agent Loop?". It tells how the playground in the manual runs an agent loop against a model in the reader's browser tab, with no server. It opens with three questions and answers them in turn: what it takes to run a model in a browser with no server; whether a small model can drive an agent loop and which tests pick the model; and how to keep the model away from the code that calls it. The owner asked for it on 2026-12-04. The article must also disclose the confound: we built the bridge around Qwen3's format, so Qwen3's scores may reflect the bridge and not the model.

## Context

- The owner's draft, written 2026-12-04 in a Claude Doc and edited heavily by the owner, is the starting point; the owner supplied it when this todo was claimed. This todo adds it as `apps/site/src/pages/blog/running-an-agent-in-a-browser.md`, keeping the owner's wording and fixing only grammar, garbles and facts. The draft states every number from the research reports below and cites none yet.
- [`docs/research/book/tool-calling-on-small-browser-models.md`](../../research/book/tool-calling-on-small-browser-models.md): T81a's measurement of Qwen3 0.6B, 1.7B and 4B, the pass rule, the failure modes and the memory guard. Source of the model table.
- [`docs/research/book/more-small-models-for-the-playground.md`](../../research/book/more-small-models-for-the-playground.md): T81f's six more models, their tool-call formats, T81h's native-format test and T81i's Hermes bridge. Source of the confound section.
- [`docs/research/book/browser-playground.md`](../../research/book/browser-playground.md): the choice of WebLLM, WebGPU support and hosting.
- `apps/manual/src/playground/` (`host.ts`, `bundle.ts`, `local-model/`) and `apps/manual/public/_headers`: the sandboxed frame, the fetch shim, the bridge and the content security policy. Source of the sandbox and bridge sections.
- [WebLLM's README](https://github.com/mlc-ai/web-llm/blob/main/README.md) and its source at 0.2.89: the primary sources for what WebLLM does. The research reports' fact-check logs (`docs/research/book/fact-check-*.md`) cite them.

## Scope

**In scope**

- Fact-check the draft section by section against its sources, in a log with row ids `L15b-<n>`.
- Replace the draft's illustrative tool-call envelope with a real one from [`docs/research/book/tool-calling-spike-run/results.jsonl`](../../research/book/tool-calling-spike-run/results.jsonl).
- Four figures in the manual's style, drawn with the manual's `svgkit` and placed with the docs' `::figure` directive, which the blog now shares.
- Add links from the article to the manual's playground and to the research reports, and add the article's front matter. The links are absolute (`https://manual.buildanagent.fyi/...` and `https://github.com/laudebugs/buildanagent/blob/main/...`), because a relative link resolves against `/blog/<slug>/`.

**Out of scope** (and which todo covers it)

- The blog itself: [L15a](../done/L15a-blog-section.md).
- Re-running any measurement. The article reports the 2026-11-29 runs and says so.
- Choosing more models for the picker. The owner paused the model search on 2026-11-29.

## Tasks

- [x] Add the draft at its path above and make L15a's build checks pass on it.
- [x] Create `docs/plans/reviews/fact-check-running-an-agent-in-a-browser.md`, beside `fact-check-landing-page.md`. `scripts/ci/fact-check-log.mjs` reads that folder.
- [x] Fact-check each section before the next is edited. Give every number and every claim about WebLLM, the sandbox and the bridge one row, marked ✅ confirmed, ✏️ corrected or ⚠️ unverified.
- [x] Run `pnpm fact-check-logs --write`.
- [x] Re-read the two research reports in full for every model number the draft uses: Qwen3 1.7B at 94 of 95 runs and 4B at 81 of 95, Qwen3 0.6B at 2 of 95 (all in `tool-calling-on-small-browser-models.md`); the six other models' scores, and the native-format screen with MiniCPM5 2B at 13 of 19 and Qwen3.5 2B at 6 of 19 (in `more-small-models-for-the-playground.md`).
- [x] The draft says the bridge borrows Qwen3's tool-result wrapping and that Qwen3 was measured first. Check both against `apps/manual/spikes/tool-calling/` and the git history, and record the result as a row in the fact-check log.
- [x] Replace the sample envelope with one from a recorded run, and make the code blocks match what the playground sends.
- [x] Draw the four figures with `svgkit` in `apps/site/figures/blog/`, and place them with the `::figure` directive.
- [x] Keep every code block typed in a post to five lines and test it, and give the blog tested example files (`apps/site/examples/blog/`, a `file=` fence, `apps/site/test/examples.test.ts`) for the longer snippets: the tool prompt, the envelope schema with its engine call, the recorded envelopes and the three runtime calls.
- [x] Re-run `apps/site/test/landing.test.ts` with the shared header's "Blog" link ([L15a](../done/L15a-blog-section.md)), and add a row to `docs/plans/reviews/fact-check-landing-page.md` for any new claim in the landing copy.

## Acceptance criteria

- [x] The landing tests pass with the header link, and the landing log has a row for each new claim
- [x] The post builds in `apps/site`, passes the docs-writing checks and appears first in the blog index
- [x] Every number in the post has a row in the fact-check log, and no row is ⚠️ without a stated reason
- [x] The post says which results are single-machine, single-day measurements, and names the Qwen3 confound
- [x] Every link in the post is absolute and resolves
- [x] Every code block matches what the playground sends, and every block longer than five lines comes from a tested example file ([docs-writing.md](../../guidelines/docs-writing.md))
- [x] The post ends on a conclusion and a call to run an example in the playground, not on a caveat

## Tests

L15a's blog tests cover the build and the post's links. `pnpm check:links` covers only repository paths, so a person checks each absolute URL. `scripts/ci/fact-check-log.mjs` checks the fact-check log.

## Docs to update

The plan's todo table.

## Risks and open questions

- The measurements describe WebLLM 0.2.89 and one M1 Pro on 2026-11-29. A later WebLLM release may add Qwen3 to the models its `tools` parameter accepts. That would remove the bridge's reason to exist, so the post says "as of November 2026".
- The post must state each named model's licence as the research report does. The post names only models the research reports measured. The owner dropped three models over licence terms, and the post must not name them.
- Should the post go out before `check:playground-picker` and `check:playground-panel` pass again? Both fail on `main` since #537 ([T81e](../done/T81e-playground-local-model-for-agents-and-langchain.md)). The owner decides.
- The owner confirmed the title ("Can a Browser Tab Run an Agent Loop?") and the date (2026-12-04) on 2026-12-04, and dropped an earlier subtitle the same day. On 2026-12-28 the date moved to 2026-12-28, for publication that day.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
