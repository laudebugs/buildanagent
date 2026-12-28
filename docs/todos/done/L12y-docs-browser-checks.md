# L12y: Browser checks for the docs in headless Chrome

| Field | Value |
| --- | --- |
| ID | `L12y` |
| Status | `done` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) (the L12 docs redesign) |
| Round / milestone | Round L (publish and docs, accepted 2026-12-01) |
| Depends on | L12a, L12l |
| Size | M (a few hours) |

**Dependency note:** The cell first read "L12b and L12l (both done, parts of L12)". L12b merged without a todo file, so the cell names L12a, which L12b depends on in L12's split table.

## Goal

Check the built docs in a real browser on every pull request. Today `docs-build.yml` runs no browser, so nothing in CI sees what a reader sees: the colours axe would flag, the `next.` banner, the favicon at tab size, the clipboard and the figure labels on a phone. `test/logo.test.ts` draws the favicon only where Playwright is installed, which CI lacks, and `test/copy-markdown.test.ts` drives a fake clipboard. This todo adds one browser suite, `check:browser`, that runs against a built site in headless Chrome, and one step in `docs-build.yml` that runs it on the pinned Chrome for Testing build the book's CI already installs.

## Context

- [L12, sub-todo L12y](../ongoing/L12-docs-redesign.md#seven-sub-todos-were-proposed-on-2026-11-25-and-the-owner-accepted-them-on-2026-12-01): the gap, "Done when" and "Enforced by" this todo follows. L12's "Tests" and "Unverified items" sections name the browser checks and the favicon item this todo closes.
- L12m's amendment in the same file: once L12y exists, one browser check loads a page and finds no CSP violation, coloured code and a working search.
- `.github/workflows/book-build.yml`: installs Chrome for Testing 157.0.8103.78 with `browser-actions/setup-chrome@v2.2.0` and checks the installed version.
- `apps/manual/scripts/lib/browser-check.mjs` and `check:header`: the book's axe rules and its static server for `dist/`. The book drives Playwright; this suite talks to Chrome over the DevTools protocol directly, so it needs no new browser library.
- `apps/docs/scripts/render-share-image.ts` (L12z): the pattern for spawning Chrome with an allowlisted environment and a temporary profile, and for killing its process group.
- `apps/docs/src/version/banner.ts`, `src/components/copy-markdown.ts`, `src/plugins/figure.ts` and `public/favicon.svg`: what the checks exercise.

**Workflow authorization.** Sessions never edit `.github/workflows/`. The owner told the coordinating session on 2026-12-02 that this session may make L12y's workflow change itself, so this todo edits `docs-build.yml`, and only that file.

## Scope

**In scope**

- `apps/docs/scripts/browser-check.ts`, run as `pnpm --filter @buildanagent/docs check:browser`, with its helpers and unit tests for the parts that need no browser.
- axe-core with no violation on the home page, a written page and a reference page, in both themes, at 390 and 1280 px.
- The banner on a `next.` hostname, mapped to the loopback address inside Chrome, and its absence on another host.
- The favicon drawn at 16 px in both colour schemes, which replaces the Playwright-only render in `test/logo.test.ts`.
- "Copy as Markdown" writing the twin's text to the browser's real clipboard, after a real click.
- Every figure label at least 12 px at a 358 px width.
- L12m's browser check: no CSP violation under the served `_headers`, coloured code and a working search.
- Fixes in the docs' CSS or templates for any violation axe finds.
- One step in `docs-build.yml` that installs the pinned Chrome and runs the suite before the artifact upload.

**Out of scope** (and which todo covers it)

- Forced-colour rendering of the figures: no acceptance criterion asks for it.
- Browsers other than Chrome. The book's WebKit runs need Playwright.
- `pnpm test`: the suite needs Chrome, so it stays out, as the book's `check:*` scripts do.
- A release's docs: `docs-deploy.yml`'s `build-release` job builds them from the release tag and runs no browser. Risks records it as a follow-up for the owner.

## Tasks

- [x] Claim the todo.
- [x] Write the Chrome launcher, the DevTools client and the static server that applies `_headers`.
- [x] Write the checks: axe, banner, favicon, clipboard, figure labels, CSP with code colours and search.
- [x] Fix what axe finds in the docs' CSS and templates.
- [x] Move the favicon render out of `test/logo.test.ts` into the suite.
- [x] Add the step to `docs-build.yml`.
- [x] Document `check:browser` in `apps/docs/README.md`.
- [x] Update L12, the plan's count of L12 sub-todos and the Lamina-comparison rows; move this file to `done/`.

## Acceptance criteria

- [x] In headless Chrome, axe reports no violation on a home, a written and a reference page, in both themes at 390 and 1280 px.
- [x] The banner shows on a `next.` hostname and stays hidden on the loopback address.
- [x] The favicon reads at 16 px in light and dark.
- [x] "Copy as Markdown" writes the twin's text to the real clipboard.
- [x] Every figure label is at least 12 px at a 358 px width.
- [x] A page loads under the served CSP with no violation, coloured code and a search that returns results.
- [x] The suite fails when Chrome is missing in CI and skips with its reason locally.
- [x] `docs-build.yml` runs the suite on Chrome for Testing 157.0.8103.78, with no secret and no action `actions.lock` does not already pin, and still uploads the same `docs-dist` artifact.
- [x] A page that stops existing fails the suite: every page must answer 200 with the heading asked for, never the 404 page.
- [x] Every result axe leaves undecided is on an allow-list that names its rule, the element it covers and why.

## Outcome

- `scripts/browser-check.ts`, run as `pnpm --filter @buildanagent/docs check:browser`, makes 109 checks against a build in about 8 s on a Mac. `scripts/browser/serve.ts` serves `dist/` on loopback with the headers `dist/_headers` sets, and throws on a rule it cannot apply. `scripts/browser/chrome.ts` starts Chrome with an allowlisted environment, a temporary profile, a discard-port proxy and a host rule for `next.localhost`, and talks to it over the DevTools protocol on a pipe. On exit, on Ctrl-C and on an escaped error it kills Chrome's process group and deletes the profile.
- Every page the suite loads must answer HTTP 200, must not be the 404 page and, where the suite names one, must carry the expected `h1`. The static server answers a missing path with the 404 page, so without this guard a moved page would have let axe check the 404 page and pass. Pointing the reference page at a path that does not exist fails the run: `…/functions/run-moved/ answered HTTP 404, not 200`.
- On macOS, Chrome with a temporary `HOME` hung on every navigation until `--use-mock-keychain` was added. On Linux the suite passes `--no-sandbox`, because Ubuntu 24.04 blocks the user namespace Chrome's sandbox needs; the browser loads only our build from loopback.
- axe-core 4.14.1, the book's pin, released 2026-11-16, is now a devDependency of the docs, loaded with `require.resolve`. The suite runs the book's rule sets (WCAG 2.0 and 2.1, A and AA, and best practices) on `/`, `/concepts/the-gateway/` and `/reference/sdk/buildanagent/sdk/functions/run/`, in both themes at 390 and 1280 px, and on the home page from `next.localhost` at 390 px. It waits for Expressive Code's script to give each sideways-scrolling block its `tabindex` first; axe flagged `scrollable-region-focusable` when it read the page sooner than a reader could.
- axe found two real violations, both fixed and no rule disabled. `landmark-unique`: Expressive Code's script makes a block that scrolls sideways a `role="region"` with no name, so the gateway page had several regions nobody could tell apart. `src/design/code-labels.ts`, an Expressive Code plugin, writes each block's name to `data-region-label`: its place and title, such as "Code block 3: make-model.ts". A script in `Footer.astro` (`src/components/code-regions.ts`) copies the name to `aria-label` exactly while the block has `role="region"`, and removes it when the role goes. The first version set `aria-label` on every `pre` at build time, which ARIA forbids on an element with no role; axe left 10 such results undecided on the gateway page. The suite now checks on each axe run that every region has its own name and no other block has one. The script adds one hash to the policy in `public/_headers`. `label-content-name-mismatch` (WCAG 2.5.3): Starlight's search button is named "Search" but also showed "Ctrl K" or "⌘ K". `starlight.css` hides the hint; the shortcut still works, and `aria-keyshortcuts` still announces it.
- The banner shows on `next.localhost` and stays hidden on `127.0.0.1`. The favicon, loaded from the server under the page's policy, draws at 16 px with 85 ink pixels in each scheme, an open frame and an accent caret, and draws differently in light and dark. That render replaces the Playwright-only one in `test/logo.test.ts`.
- A mouse click dispatched through the protocol on "Copy as Markdown" reports "Copied", and the clipboard, primed with other text, then holds the twin's 1,878 characters exactly.
- The suite finds the nine pages with figures in the build and measures 88 labels in each theme at 358 px; the smallest is 12.00 px.
- axe leaves some results undecided, and the suite now reports them and fails on any that `ALLOWED_INCOMPLETE` in `scripts/browser/guard.ts` does not cover. Over all 14 axe runs it left 86, all `color-contrast`, in three places, each on the allow-list for the reason it states:
  - figure labels (`.docs-figure svg.fig`): axe does not work out the colour of an SVG shape behind a label. The labels take the panel's text, comment and terracotta colours on the panel background or on boxes filled with it, pairs `test/contrast.test.ts` measures at 4.5:1 or more;
  - Starlight's "On this page" list (`starlight-toc`), at 1280 px: it sits in a fixed sidebar, so axe reports its background as overlapped, and its one-letter entries as too short to judge. It takes the page's text, muted text and accent on the page background, pairs `docs/design/book-tokens.json` measures;
  - a terminal frame's title (`.expressive-code figcaption`): the bar's three dots are a pseudo-element axe cannot see past. The title is the panel's text colour on the panel background, a measured pair.

  Each entry matches by rule and by an ancestor container, so it accepts every undecided `color-contrast` result inside that container, including one a later change adds: any figure label, any entry of the "On this page" list, any frame title. We accept that judgment call because an entry hides only what axe cannot measure. A contrast axe can measure and finds too low is a violation, and a violation fails the suite whatever the list says. The colours these containers use are checked instead: the panel pairs by `test/contrast.test.ts`, and the page's text, muted text and accent on the page background by the measured pairs in `docs/design/book-tokens.json`.
- No loaded page logged a CSP violation, an exception or a console error. Code on the gateway page shows at least three token colours under the policy, and search for "approval" lists 5 results in both themes. That closes L12m's browser item.
- `docs-build.yml` installs Chrome for Testing 157.0.8103.78 with the same `browser-actions/setup-chrome@v2.2.0` step and version check as `book-build.yml`, then runs the suite before the upload. The artifact's name and path are unchanged, and the workflow still holds no secret. The owner authorized this session to edit `docs-build.yml`, and only that file. `actions.lock` lists actions per workflow, so although it already pinned that action for `book-build.yml`, the coordinating session had to run `gh actions-lock`. That added the action to the `docs-build.yml` list, and `gh actions-lock --verify` now reports all 15 workflows valid. `scripts/ci/sites-workflows.test.mjs` pins the order: the build, the Chrome install, the version check and `check:browser`, all before the upload, with `contents: read` and no secret.

## Tests

The suite itself is `pnpm --filter @buildanagent/docs check:browser`, run against `pnpm --filter @buildanagent/docs build`. `apps/docs/test/browser-tools.test.ts` covers, with no browser, the `_headers` reader, the choice between failing and skipping when Chrome is missing, the guard against a missing page, the sorting of axe's undecided results, and the code-block names. `scripts/ci/sites-workflows.test.mjs` pins the new steps of `docs-build.yml` and fails when the workflow or any of its jobs widens its token beyond `contents: read`, with inline fixtures for `write-all` and `id-token: write`. `cd apps/docs && npx vitest run` and the CI-script tests that read `docs-build.yml` must pass.

## Docs to update

`apps/docs/README.md` (a section on `check:browser`), L12's split table, its "L12y progress" paragraph, its Tests and "Unverified items" sections and its Lamina-comparison rows, and the plan's count of L12 sub-todos.

## Risks and open questions

- A failing browser check now stops the docs artifact, so it also stops the deploy. A flaky check would block main's docs; the suite waits on page events, not fixed sleeps, where it can.
- CI runs Chrome 157 and a local run may use a newer Chrome, so a local pass does not prove a CI pass.
- **Follow-up for the owner.** `docs-deploy.yml`'s `build-release` job builds a release tag's docs without the browser suite. The tag's commit ran the suite when it was pushed to `main`, so the gap is small, and the owner authorized this todo to edit only `docs-build.yml`. Adding the same three steps to that job would close it.
- Headless Chrome keeps its own clipboard, not the system's. The check proves the page's clipboard calls succeed in a real browser, not that macOS or Linux receive the text.

## Definition of done

- [x] Claimed: the first commit made this file under `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and the docs tests pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message. Round one (high) confirmed 5 findings and round two (low) confirmed 2; all 7 are fixed
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
