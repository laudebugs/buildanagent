# L15a: Add a blog to the website for writing about LLMs and agents

| Field | Value |
| --- | --- |
| ID | `L15a` |
| Status | `done` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) |
| Round / milestone | Round L (publish and docs, added 2026-12-04) |
| Depends on | None |
| Size | M (a few hours) |

## Goal

Give `apps/site` a blog at `buildanagent.fyi/blog`, a place to write about LLMs and agents. The owner asked for it on 2026-12-04, and named the first article, on running an agent in a browser ([L15b](../ready/L15b-article-running-an-agent-in-a-browser.md)). The blog is one index page, one layout for a post, and Markdown posts that the site builds like its package pages. The plan's [non-goals](../../plans/publish-and-docs.md#1-goal-and-non-goals) no longer list a blog.

## Context

- [`apps/site/src/pages/packages/sdk.md`](../../../apps/site/src/pages/packages/sdk.md) and [`apps/site/src/layouts/Page.astro`](../../../apps/site/src/layouts/Page.astro): how the site renders a Markdown page inside one layout, which the post layout copies.
- [`apps/site/test/site.test.ts`](../../../apps/site/test/site.test.ts): builds the site with `astro build` under an allowlisted environment and checks the pages, the links and the [docs-writing rules](../../guidelines/docs-writing.md). A post must pass the same checks.
- [ADR 0049](../../decisions/0049-two-sites-on-cloudflare.md): the two-sites decision. On `main`, `apps/site` has no `public/_headers` and its `wrangler.toml` sets no headers, so the site has no content security policy; only the docs ([L12m](../done/L12m-docs-csp.md)) and the manual do.
- [L12p](../done/L12p-shared-header-source.md): the header is one shared source read by three apps. A "Blog" link in it changes the manual and the docs too.

## Scope

**In scope**

- `/blog/`: an index page listing posts newest first, each with its title, date and description.
- A "Blog" link in the shared header (`@buildanagent/manual/site-chrome`, [L12p](../done/L12p-shared-header-source.md)). The owner answered yes on 2026-12-04, so the link shows on the manual, the docs and the site, and each app's header tests change with it.
- A post layout: title, date, description, reading time and the shared header and footer, in the design tokens `apps/site` already uses (`src/styles/tokens.css`).
- One Markdown file per post under `apps/site/src/pages/blog/`, with front matter that the test checks (`title`, `description`, `date`).
- A test that builds the site from a fixture post.
  - It fails on a post without front matter, a future date, a broken link, a relative or repository-path link, or a break of the docs-writing rules. A post lives at `/blog/<slug>/`, so only an absolute URL or a site route works.
  - It checks that the index lists every post.
- The fixture, which keeps this todo from publishing a post.
  - It lives in `apps/site/test/fixtures/blog/`. `test/global-build.ts` copies it into `src/pages/blog/` before it calls `buildSite()` and removes it in a `finally`.
  - Astro does not route a page whose name starts with an underscore, so the fixture needs a plain name, and `.gitignore` lists `src/pages/blog/fixture-*.md` in case a crash leaves a copy.
  - `ROUTES` in `site.test.ts` gains `blog`.

**Out of scope** (and which todo covers it)

- The first article: [L15b](../ready/L15b-article-running-an-agent-in-a-browser.md).
- An RSS feed, tags, comments and search. Add them when a second post exists.
- A content security policy for the site: a separate todo, modelled on L12m, if the owner wants one.

## Tasks

- [x] Read how `site.test.ts` builds the site and what it checks, then add the blog's checks beside them.
- [x] Add the post layout and the index page.
- [x] Add the "Blog" link to the shared header source, and update the header tests in the manual, the docs and the site.
- [x] Give the tests a fixture post that `global-build.ts` copies in and removes, so the live site shows no placeholder.
- [x] Add the tests.
- [x] Update the docs listed under Docs to update.
- [x] Check how the site highlights code blocks, and note in the pull request any inline script or style the highlighting adds.
- [x] Check the built page in a narrow and a wide window, in both colour schemes, and record how in the pull request.

## Acceptance criteria

- [x] `apps/site` builds `/blog/`, which lists every post, newest first, and shows the line "No posts yet." when it has none
- [x] The test fails on a post that links by a relative or repository path
- [x] The header of the manual, the docs and the site links to `/blog/`, and each app's header test checks it
- [x] The docs listed under Docs to update name the blog
- [x] A post page shows its title, date, description and reading time
- [x] The tests fail on a missing front-matter field, a future date and a broken link
- [x] The deploy checks accept the built site with no change to `.github/`
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass offline from the repo root

## Tests

`apps/site/test/`: the existing build test, plus a blog test file.

## Docs to update

The plan's todo table. Also the `site/` sentence in `AGENTS.md`'s `apps/` bullet and the `apps/site/` row of `README.md`: each names the landing page and the package pages today, and each must name the blog too.

## Risks and open questions

- The shared header link shows on three sites, so the manual's and the docs' header tests and their deploy checks must accept it.
- Merging this todo deploys a "Blog" link to an empty `/blog/` on production. L15b is the next pull request after this one.
- With no content security policy (see Context), highlighted code blocks need no exception today. A later policy would have to allow the highlighting the site uses.
- A post that quotes a measurement goes stale, so each post carries a date and says what it measured.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

- `/blog/` lists the posts under `apps/site/src/pages/blog/`, newest first, or "No posts yet." when there are none. A post uses `src/layouts/Post.astro`: title, date, description and reading time (220 words a minute, at least one minute) inside the shared header and footer.
- The shared header gained a "Blog" link between Site and GitHub (`https://buildanagent.fyi/blog/`). `siteChromeLinks` takes a `blogHref` option so the site itself links to `/blog/`. The manual's, the docs' and the site's header tests and `apps/manual/scripts/header-check.mjs` name the new link. No deploy check pinned the header links, so `.github/` is unchanged.
- `test/blog-rules.ts` holds the post rules (front matter, date not in the future, absolute or site-route links that the build produced) and `test/blog.test.ts` runs them on every post and on samples that break each rule. `test/global-build.ts` copies the fixture posts in `test/fixtures/blog/` into the blog for the build and removes them in a `finally`; `site.test.ts` runs the docs-writing checks over the blog and its posts.
- Highlighted code is Shiki's `github-dark` output with inline `style` attributes on `pre` and on every token span, as on the package pages; the site has no content security policy today, and a later one would have to allow them. The blog adds no script.
- No changeset: `apps/site`, `apps/manual` and `apps/docs` are private.
