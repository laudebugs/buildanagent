# L12z: robots.txt, a sitemap check, one share image, JSON-LD on the home page and a redirect guard

| Field | Value |
| --- | --- |
| ID | `L12z` |
| Status | `ongoing` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) (the L12 docs redesign) |
| Round / milestone | Round L (publish and docs, accepted 2026-12-01) |
| Depends on | L12e (done, a part of [L12](../ongoing/L12-docs-redesign.md)) |
| Size | S to M |

## Goal

Make the docs easy for search engines and link previews to read, and make a moved page impossible to miss. A build writes `sitemap-index.xml` and no `robots.txt`. Its pages carry no `og:image` and no JSON-LD, `astro.config.mjs` has no `redirects`, and no test guards a published path. This todo adds the five missing pieces, each with a test that fails when it breaks.

## Context

- [L12, sub-todo L12z](../ongoing/L12-docs-redesign.md): the gap, the "Done when" and "Enforced by" this todo follows.
- `apps/docs/public/_headers`, `scripts/ci/site-stage-dist.mjs` and `apps/docs/wrangler.toml`: the `next.docs.buildanagent.fyi` host serves the same build and gets `X-Robots-Tag: noindex` added to its one `/*` rule.
- `apps/docs/src/csp/policy.ts` and `test/csp.test.ts` (L12m): the hash derivation that JSON-LD must not disturb.
- `apps/docs/test/built-site.ts`: the one build that the tests over built pages share.
- `apps/manual/scripts/generate-icons.mjs`: the precedent for a committed image that a script renders in headless Chromium, with a recorded hash of its inputs.

## Scope

**In scope**

- `apps/docs/public/robots.txt`: crawling allowed, the sitemap index named.
- A test that fails when the sitemap and the built pages disagree.
- One share image, a committed 1200 by 630 PNG that a script renders from the book's tokens, fonts and mark, named in `og:image` and `twitter:image` on every page, with alt text.
- JSON-LD for the project and its repository on the home page only.
- A committed list of published paths and a test that fails when a path leaves the build without an entry in `redirects`. This guard is our own design: Lamina PDF checked old addresses once in each todo, and nothing in Starlight or Astro enforces the list.

**Out of scope** (and which todo covers it)

- Sitemap `lastmod`: it needs the full git history at build time.
- A per-page share image: one image serves every page.
- Any workflow change: the deploy already serves `public/` and adds the `noindex` header.

## Tasks

- [x] Claim the todo.
- [ ] Add `public/robots.txt` and a test for it, including the `next.` host's header.
- [ ] Add the sitemap test.
- [ ] Add the share-image script, the PNG, the head tags and their tests.
- [ ] Add the home page's JSON-LD and make the CSP tests cover it.
- [ ] Add the published-paths list, the `redirects` option and the guard test.
- [ ] Check the Markdown twins, `llms.txt`, the page-size budget, the content tests and Pagefind.
- [ ] Update L12, the plan and `apps/docs/README.md`; move this file to `done/`.

## Acceptance criteria

- [ ] `robots.txt` allows crawling and names the sitemap index. The `next.` host serves the same file and keeps `X-Robots-Tag: noindex`, because a crawler reads `noindex` only on a page it may fetch.
- [ ] A test fails when the sitemap and the built pages disagree.
- [ ] Every page names one share image, a PNG at 1200 by 630, in `og:image` and `twitter:image`, with alt text.
- [ ] The home page, and no other page, carries JSON-LD for the project and its repository.
- [ ] A committed list of published paths fails a test when a path disappears without an entry in `redirects`.
- [ ] The CSP derivation adds no hash for the JSON-LD block, and the CSP tests still fail for an executable script that has no hash.

## Tests

Tests over the built site, in `apps/docs/test/`, reached through `builtSite()`: `discoverability.test.ts` for `robots.txt`, the sitemap, the head tags and the JSON-LD, and `published-paths.test.ts` for the redirect guard. `csp.test.ts` gains cases for JSON-LD. The share image has a test that reads the PNG's header and compares the recorded hash of its inputs.

## Docs to update

L12's split table, its Lamina-comparison rows and an "L12z progress" paragraph, the plan's count of L12 sub-todos, and `apps/docs/README.md`.

## Risks and open questions

- The image must be rendered with a local Chromium, so the build never needs a browser: the PNG is committed and a test catches a stale one.
- `og:image` needs an absolute URL, so the `next.` host's pages point at the production image. Pages there are `noindex`, so no preview of them matters.
- JSON-LD must never become an executable script; its text escapes `<` so it cannot close the element early.

## Definition of done

- [x] Claimed: the first commit made this file under `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and the docs tests pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
