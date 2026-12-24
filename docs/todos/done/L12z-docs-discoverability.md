# L12z: robots.txt, a sitemap check, one share image, JSON-LD on the home page and a redirect guard

| Field | Value |
| --- | --- |
| ID | `L12z` |
| Status | `done` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) (the L12 docs redesign) |
| Round / milestone | Round L (publish and docs, accepted 2026-12-01) |
| Depends on | L12e |
| Size | S to M |

**Dependency note:** The cell first read "L12e (done, a part of L12)".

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
- [x] Add `public/robots.txt` and a test for it, including the `next.` host's header.
- [x] Add the sitemap test.
- [x] Add the share-image script, the PNG, the head tags and their tests.
- [x] Add the home page's JSON-LD and make the CSP tests cover it.
- [x] Add the published-paths list, the `redirects` option and the guard test.
- [x] Check the Markdown twins, `llms.txt`, the page-size budget, the content tests and Pagefind.
- [x] Update L12, the plan and `apps/docs/README.md`; move this file to `done/`.

## Acceptance criteria

- [x] `robots.txt` allows crawling and names the sitemap index. The `next.` host serves the same file and keeps `X-Robots-Tag: noindex`, because a crawler reads `noindex` only on a page it may fetch.
- [x] A test fails when the sitemap and the built pages disagree.
- [x] Every page names one share image, a PNG at 1200 by 630, in `og:image` and `twitter:image`, with alt text.
- [x] The home page, and no other page, carries JSON-LD for the project and its repository.
- [x] A committed list of published paths fails a test when a path disappears without an entry in `redirects`.
- [x] The CSP derivation adds no hash for the JSON-LD block, and the CSP tests still fail for an executable script that has no hash.

## Outcome

- `public/robots.txt` allows every crawler and names the sitemap index. The `next.` host serves the same file. `scripts/ci/site-stage-dist.mjs --noindex` adds `X-Robots-Tag: noindex` to its `/*` rule, so a crawler fetches a page there and reads the header.
- The sitemap test compares the sitemap's 1,176 addresses with the built pages. Astro leaves the stub of a `redirects` entry out of the sitemap, so the test leaves stubs out too.
- `public/share.png` (1200 by 630, 61 KB) is drawn from the book's colours, the Instrument Serif and IBM Plex Sans files and the prompt mark. `scripts/render-share-image.ts` draws it in a local Chrome, with switches that turn off the network, and kills Chrome's process group on a timeout. Chrome writes the PNG and then hangs in its teardown until a watchdog ends it with status 2, so the script treats the new file as the result. `scripts/share-image.json` records a hash of the inputs, Chrome's switches included, and a hash of the PNG. A test fails when an input changes without a new render, and another fails on a hand-edited PNG. The alt text, the tagline and the footer come from constants in `src/discoverability.ts`, and a test checks that the alt holds the words the image prints.
- Every page carries `og:image`, `og:image:type`, `og:image:width`, `og:image:height`, `og:image:alt`, `twitter:image` and `twitter:image:alt`, from Starlight's `head` option. The URL is the production address on every host.
- The home page carries one JSON-LD block with a `WebSite` and a `SoftwareSourceCode` node. `src/csp/policy.ts` already treated `application/ld+json` as a data block that runs nothing, so L12m's derivation needed no change. New cases in `csp.test.ts` pin that: they derive the headers from the built home page, show that its JSON-LD text gets no hash, and show that an inline executable script added beside it gets a hash and changes the derived `_headers`. The committed `_headers` is unchanged because the build's JSON-LD adds nothing to it.
- `test/published-paths.txt` lists the 45 pages we publish. It leaves out TypeDoc's member pages, over 1,100 of them, which follow the API. `src/redirects.ts` holds the `redirects` map, empty today, and a test fails for a listed path that is neither built nor redirected. This guard is our own design.

## Tests

Tests over the built site, in `apps/docs/test/`, reached through `builtSite()`: `discoverability.test.ts` for `robots.txt`, the sitemap, the head tags and the JSON-LD, and `published-paths.test.ts` for the redirect guard. `csp.test.ts` gains cases for JSON-LD. The share image has a test that reads the PNG's header and compares the recorded hash of its inputs.

## Docs to update

L12's split table, its Lamina-comparison rows and an "L12z progress" paragraph, the plan's count of L12 sub-todos, and `apps/docs/README.md`.

## Risks and open questions

- **Owner decision.** The published-paths list leaves out TypeDoc's member pages, about 1,130 of them, which no acceptance criterion covers. They follow the API, so a list of them could not stay in step by hand. The alternative is to list them too and regenerate the list with a script, so that removing an export also needs a redirect. Say which you want.
- The image must be rendered with a local Chromium, so the build never needs a browser: the PNG is committed and a test catches a stale one.
- `og:image` needs an absolute URL, so the `next.` host's pages point at the production image. Pages there are `noindex`, so no preview of them matters.
- JSON-LD must never become an executable script; its text escapes `<` so it cannot close the element early.

## Definition of done

- [x] Claimed: the first commit made this file under `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and the docs tests pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (round one, high: 5 confirmed, all fixed; round two, low: 2 confirmed, both fixed), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
