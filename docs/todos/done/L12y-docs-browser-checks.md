# L12y: Browser checks for the docs in headless Chrome

| Field | Value |
| --- | --- |
| ID | `L12y` |
| Status | `done` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) (the L12 docs redesign) |
| Round / milestone | Round L (publish and docs, accepted 2026-12-01) |
| Depends on | L12b and L12l (both done, parts of [L12](../ongoing/L12-docs-redesign.md)) |
| Size | M (a few hours) |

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
- A release's docs: `docs-deploy.yml`'s `build-release` job builds them from the release tag and runs no browser. The tag's commit ran the checks when it was pushed to `main`.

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

## Outcome

- `scripts/browser-check.ts`, run as `pnpm --filter @buildanagent/docs check:browser`, makes 81 checks against a build in about 5 s on a Mac. `scripts/browser/serve.ts` serves `dist/` on loopback with the headers `dist/_headers` sets, and throws on a rule it cannot apply. `scripts/browser/chrome.ts` starts Chrome with an allowlisted environment, a temporary profile, a discard-port proxy and a host rule for `next.localhost`, and talks to it over the DevTools protocol on a pipe. On exit, on Ctrl-C and on an escaped error it kills Chrome's process group and deletes the profile.
- On macOS, Chrome with a temporary `HOME` hung on every navigation until `--use-mock-keychain` was added. On Linux the suite passes `--no-sandbox`, because Ubuntu 24.04 blocks the user namespace Chrome's sandbox needs; the browser loads only our build from loopback.
- axe-core 4.14.1, the book's pin, released 2026-11-16, is now a devDependency of the docs, loaded with `require.resolve`. The suite runs the book's rule sets (WCAG 2.0 and 2.1, A and AA, and best practices) on `/`, `/concepts/the-gateway/` and `/reference/sdk/buildanagent/sdk/functions/run/`, in both themes at 390 and 1280 px, and on the home page from `next.localhost` at 390 px. It waits for Expressive Code's script to give each sideways-scrolling block its `tabindex` first; axe flagged `scrollable-region-focusable` when it read the page sooner than a reader could.
- axe found two real violations, both fixed and no rule disabled. `landmark-unique`: Expressive Code's script makes a block that scrolls sideways a `role="region"` with no name, so the gateway page had several regions nobody could tell apart. `src/design/code-labels.ts`, an Expressive Code plugin, now names each `pre` by its place and title, such as "Code block 3: make-model.ts". On a block that does not scroll, the `pre` keeps no role, so the name goes unused there. `label-content-name-mismatch` (WCAG 2.5.3): Starlight's search button is named "Search" but also showed "Ctrl K" or "⌘ K". `starlight.css` hides the hint; the shortcut still works, and `aria-keyshortcuts` still announces it.
- The banner shows on `next.localhost` and stays hidden on `127.0.0.1`. The favicon, loaded from the server under the page's policy, draws at 16 px with 85 ink pixels in each scheme, an open frame and an accent caret, and draws differently in light and dark. That render replaces the Playwright-only one in `test/logo.test.ts`.
- A mouse click dispatched through the protocol on "Copy as Markdown" reports "Copied", and the clipboard, primed with other text, then holds the twin's 1,878 characters exactly.
- The suite finds the nine pages with figures in the build and measures 88 labels in each theme at 358 px; the smallest is 12.00 px.
- No loaded page logged a CSP violation, an exception or a console error. Code on the gateway page shows at least three token colours under the policy, and search for "approval" lists 5 results in both themes. That closes L12m's browser item.
- `docs-build.yml` installs Chrome for Testing 157.0.8103.78 with the same `browser-actions/setup-chrome@v2.2.0` step and version check as `book-build.yml`, then runs the suite before the upload. The artifact's name and path are unchanged, and the workflow still holds no secret. `actions.lock` already pins that action for `book-build.yml`, but it lists actions per workflow, so `gh actions-lock --verify` fails until `gh actions-lock` adds the action to the `docs-build.yml` list. This session was not permitted to rewrite the lock, so that one line is left for the coordinating session or the owner.

## Tests

The suite itself is `pnpm --filter @buildanagent/docs check:browser`, run against `pnpm --filter @buildanagent/docs build`. `apps/docs/test/browser-tools.test.ts` covers, with no browser, the `_headers` reader, the choice between failing and skipping when Chrome is missing, and the code-block names. `cd apps/docs && npx vitest run` and the CI-script tests that read `docs-build.yml` must pass.

## Docs to update

`apps/docs/README.md` (a section on `check:browser`), L12's split table, its "L12y progress" paragraph, its Tests and "Unverified items" sections and its Lamina-comparison rows, and the plan's count of L12 sub-todos.

## Risks and open questions

- A failing browser check now stops the docs artifact, so it also stops the deploy. A flaky check would block main's docs; the suite waits on page events, not fixed sleeps, where it can.
- CI runs Chrome 157 and a local run may use a newer Chrome, so a local pass does not prove a CI pass.
- Headless Chrome keeps its own clipboard, not the system's. The check proves the page's clipboard calls succeed in a real browser, not that macOS or Linux receive the text.

## Definition of done

- [x] Claimed: the first commit made this file under `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and the docs tests pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
