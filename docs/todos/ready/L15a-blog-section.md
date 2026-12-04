# L15a: Add a blog to the website for writing about LLMs and agents

| Field | Value |
| --- | --- |
| ID | `L15a` |
| Status | `ready` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) |
| Round / milestone | Round L (publish and docs, added 2026-12-04) |
| Depends on | None |
| Size | M (a few hours) |

## Goal

Give `apps/site` a blog at `buildanagent.fyi/blog`, a place to write about LLMs and agents. The owner asked for it on 2026-12-04, and named the first article, on running an agent in a browser ([L15b](L15b-article-running-an-agent-in-a-browser.md)). The blog is one index page, one layout for a post and Markdown posts that the site builds like its package pages. [Publish and docs §1](../../plans/publish-and-docs.md#1-goal-and-non-goals) listed a blog as a non-goal on 2026-11-19. The pull request that filed this todo lifted that non-goal.

## Context

- [`apps/site/src/pages/packages/sdk.md`](../../../apps/site/src/pages/packages/sdk.md) and [`apps/site/src/layouts/Page.astro`](../../../apps/site/src/layouts/Page.astro): how the site renders a Markdown page inside one layout, which the post layout copies.
- [`apps/site/test/site.test.ts`](../../../apps/site/test/site.test.ts): builds the site with `astro build` under an allowlisted environment and checks the pages, the links and the [docs-writing rules](../../guidelines/docs-writing.md). A post must pass the same checks.
- [ADR 0049](../../decisions/0049-two-sites-on-cloudflare.md): the two-sites decision. On `main`, `apps/site` has no `public/_headers` and its `wrangler.toml` sets no headers, so the site has no content security policy; only the docs ([L12m](../done/L12m-docs-csp.md)) and the manual do.
- [L12p](../done/L12p-shared-header-source.md): the header is one shared source read by three apps. A "Blog" link in it changes the manual and the docs too.

## Scope

**In scope**

- `/blog/`: an index page listing posts newest first, each with its title, date and description.
- A post layout: title, date, description, reading time and the shared header and footer, in the book's tokens.
- One Markdown file per post under `apps/site/src/pages/blog/`, with front matter that the test checks (`title`, `description`, `date`).
- A test that builds the site from a fixture post and fails on a post without front matter, a date in the future, a broken link, a relative or repository-path link (a post lives at `/blog/<slug>/`, so only an absolute URL or a site route works), or a break of the docs-writing rules, and that checks the index lists every post. The fixture lives in `apps/site/test/fixtures/blog/`, and this todo publishes no post: `test/global-build.ts` copies the fixture into `src/pages/blog/` before it calls `buildSite()` and removes it in a `finally`, and `.gitignore` lists `src/pages/blog/fixture-*.md` in case a crash leaves a copy. Astro does not route a page whose name starts with an underscore, so the fixture needs a plain name. `ROUTES` in `site.test.ts` gains `blog`.

**Out of scope** (and which todo covers it)

- The first article: [L15b](L15b-article-running-an-agent-in-a-browser.md).
- An RSS feed, tags, comments and search. Add them when a second post exists.
- Changing the shared header: it stays as it is unless the owner answers the first open question below.
- A content security policy for the site: a separate todo, modelled on L12m, if the owner wants one.

## Tasks

- [ ] Read how `site.test.ts` builds the site and what it checks, then add the blog's checks beside them.
- [ ] Add the post layout and the index page.
- [ ] Give the tests a fixture post that `global-build.ts` copies in and removes, so the live site shows no placeholder.
- [ ] Add the tests.
- [ ] Update the plan's todo table.
- [ ] Update the `site/` sentence in `AGENTS.md`'s `apps/` bullet and the `apps/site/` row of `README.md` to name the blog.
- [ ] Check the built page in a narrow and a wide window, in both colour schemes, and record how in the pull request.

## Acceptance criteria

- [ ] `apps/site` builds `/blog/`, which lists every post, newest first, and says so when it has none
- [ ] The test fails on a post that links by a relative or repository path
- [ ] The `site/` sentence of `AGENTS.md` and the `apps/site/` row of `README.md` name the blog
- [ ] A post page shows its title, date, description and reading time
- [ ] The tests fail on a missing front-matter field, a future date and a broken link
- [ ] The deploy checks accept the built site with no change to `.github/`
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass offline from the repo root

## Tests

`apps/site/test/`: the existing build test, plus a blog test file.

## Docs to update

The plan's todo table, the `site/` sentence in `AGENTS.md`'s `apps/` bullet and the `apps/site/` row of `README.md`, which name the landing page and the package pages.

## Risks and open questions

- Should the shared header gain a "Blog" link? It reads from one source that the manual and the docs also use, so the link would show on all three sites. The owner decides. Until they do, nothing links to `/blog/` from this todo, and [L15b](L15b-article-running-an-agent-in-a-browser.md) adds a link from the site's own landing page or footer, which only `apps/site` uses, once the first post exists.
- Merging this todo deploys an empty `/blog/` to production, where nothing links to it. L15b should merge soon after.
- The site has no content security policy, so highlighted code blocks need none today. A later policy would have to allow whatever highlighter this todo picks, so prefer one that adds no inline script.
- A post that quotes a measurement goes stale. Each post should carry a date and say what it measured, and the todo should not add a "last updated" rule until a second post needs it.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
