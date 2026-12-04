# L15c: Put the manual's theme switcher and syntax highlighting on the site

| Field | Value |
| --- | --- |
| ID | `L15c` |
| Status | `ongoing` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) |
| Round / milestone | Round L (publish and docs, added 2026-12-04) |
| Depends on | [L15a](../done/L15a-blog-section.md) |
| Size | M (a few hours) |

## Goal

The owner asked on 2026-12-04 for two changes to `apps/site`: the manual's theme switcher on every page, the home page included, and the manual's syntax highlighting on the blog's and the package pages' code blocks. Both reuse what the manual already owns, so the site's pages look like the manual's and no style or script is copied.

## Context

- `apps/manual/src/components/ThemePicker.astro`, `public/scripts/theme.js` and `public/scripts/popover-anchor.js`: the picker's markup, the blocking script that applies a stored theme before the first paint, and the script that hangs the list under its button.
- `apps/manual/src/markdown/highlight.ts` and `code-kinds.ts`: Shiki tokenizes, the book's classifier sorts each token into one of nine syntax kinds, and `tok-*` classes take their colours from the `--panel-*` tokens. No colour comes from Shiki.
- `apps/docs` reaches its theme through Expressive Code themes built from the same panel tokens (`src/design/theme.ts`). It cannot share the `tok-*` classes, so the docs stay as they are.
- `apps/manual/src/design/site-chrome.ts` and `tokens.ts`: the precedent for sharing through the manual's `exports`.
- Open [PR #586](https://github.com/laudebugs/buildanagent/pull/586) (the blog's first article) also touches `apps/site`; this todo keeps to other files where it can.

## Scope

**In scope**

- Export from `@buildanagent/manual` the picker component, `themes.css`, a new `theme-picker.css` and `code-kinds.css` (moved out of `components.css`), the two scripts and a rehype plugin, `rehypeCodeKinds`.
- Render the picker in the site's header, so it appears on the landing page, the blog and the package pages.
- Highlight fenced code with the plugin in place of Astro's Shiki.
- Tests in `apps/site/test` for the picker, the code classes and the scripts the pages load.

**Out of scope** (and which todo covers it)

- Theme storage shared between the sites. They sit on different origins.
- The docs site's highlighting.
- The reading-settings panel and the phone toolbar.

## Tasks

- [ ] Move the picker's and the syntax kinds' rules into their own manual stylesheets, and update the manual tests that read them.
- [ ] Add the plugin and the `exports` entries.
- [ ] Switch the site to the `unified()` processor with `syntaxHighlight: false` and the plugin.
- [ ] Load the scripts as built assets, the theme script first and blocking.
- [ ] Add the picker to the header and its button style to `site.css`.
- [ ] Add the tests, a fact-check row for the picker's note, and check both themes at 390 and 1280 px in Chrome.

## Acceptance criteria

- [ ] Every page of the site has the picker, hidden until the script shows it
- [ ] A fenced block with a language holds `tok-*` spans and no inline colour or `astro-code` class
- [ ] The only inline script on a page is none: both scripts are files, and the theme script comes first in `<head>`
- [ ] The figures and landing page follow every palette
- [ ] `pnpm check`, `pnpm typecheck`, `pnpm check:links`, `pnpm fact-check-logs` and the site, docs and manual tests pass

## Tests

`apps/site/test/theme.test.ts` builds on the site's existing build and checks the picker on every route, the classes of a code block, the scripts in `<head>` and the stylesheet's rules. The manual's own tests keep covering the moved rules.

## Docs to update

The plan's todo table. `AGENTS.md` lists the site's features, so its `site/` line gains the theme switcher and the highlighting.

## Risks and open questions

- The sites are on different origins (`buildanagent.fyi` and `manual.buildanagent.fyi`), so a reader's choice, stored under the same `manual-theme` and `manual-palette` keys, is not shared between them. The picker says only "Saved on this device".
- The site has no content security policy today. Both scripts are files, so a later policy can allow them by path.
- PR #586 may need a rebase after this one: it also changes the site's Markdown pipeline and its tests.
- `unified()` replaces Astro's default Markdown processor on the site. Smart quotes stay off to keep today's output.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
