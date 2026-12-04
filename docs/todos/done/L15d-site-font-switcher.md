# L15d: Put the manual's reading settings, the font switcher, on the site

| Field | Value |
| --- | --- |
| ID | `L15d` |
| Status | `done` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) |
| Round / milestone | Round L (publish and docs, added 2026-12-04) |
| Depends on | [L15c](../done/L15c-site-theme-switcher-and-highlighting.md) |
| Size | M (a few hours) |

## Goal

The owner asked on 2026-12-04 for a way to switch fonts on the site, as on the manual. The manual offers fonts and text size in one control, its reading settings, so this todo brings that control whole: the "Aa" button, the typeface pairings and the five text sizes. It reuses the manual's component, scripts and styles through `@buildanagent/manual` exports, as [L15c](../done/L15c-site-theme-switcher-and-highlighting.md) did for the theme picker, and the site's own type tokens take the reader's choice.

## Context

- `apps/manual/src/components/ReadingSettings.astro`, `reading-options.ts`: the button and the panel, built from `docs/design/book-tokens.json`.
- `apps/manual/public/scripts/reading-settings.js`: the blocking script that puts a stored choice on `<html>` before the first paint. `reading-panel.js` runs the panel; its offline-saving code does nothing where no service worker controls the page, as on the site.
- `apps/manual/src/styles/reading.css` (generated) maps each pairing onto `--font-display`, `--font-body` and `--weight-display`, and each size onto the root font size. `reading-panel.css` styles the panel.
- `apps/site/src/styles/tokens.css` already defines `--font-display` (Instrument Serif), `--font-body` (Literata) and `--font-code`, so the manual's overrides land on the site's tokens. The code font is not part of any pairing.
- `THIRD-PARTY-NOTICES.md`, `LICENSE` and `apps/manual/public/fonts/*/OFL.txt`: the four extra families (Atkinson Hyperlegible, Space Grotesk, Inter, Bitter) are OFL subsets with a licence file each, and the site already carries byte-identical copies of the other three.
- Open [PR #586](https://github.com/laudebugs/buildanagent/pull/586) (the blog's first article) also touches `apps/site`; this todo keeps to other files where it can.

## Scope

**In scope**

- Export the reading panel, its two scripts and its two stylesheets from `@buildanagent/manual`.
- Render the panel in the site's header beside the theme picker, so every page has it.
- Load the early script in `<head>` after the theme script, and the panel script as a built file.
- Serve the four pairings' font files and licences from the site's `public/fonts/`, and update the notices.
- Give the site's headings the pairing's heading weight.
- Tests in `apps/site/test` for the control, the early script, the font files and the stylesheet.

**Out of scope** (and which todo covers it)

- Storage shared between the sites. They sit on different origins.
- Saving the chosen fonts for offline reading: the site has no service worker.
- The phone toolbar, which only the manual has.

## Tasks

- [x] Add the `exports` entries.
- [x] Add the panel to `SiteHeader.astro`, the scripts and styles to `Base.astro`, and the button's style to `site.css`.
- [x] Replace the fixed heading weight in `site.css` with `--weight-display`.
- [x] Copy the four font folders, licences included, and update `THIRD-PARTY-NOTICES.md` and `LICENSE`.
- [x] Add the tests, a fact-check row, and check the landing page, a post and a package page in each pairing at 390 and 1280 px, light and dark.

## Acceptance criteria

- [x] Every page has the "Aa" button, hidden until the script shows it, and the panel lists the manual's four pairings and five sizes
- [x] A stored choice is applied by a file script in `<head>`, before any stylesheet and after the theme script
- [x] Each pairing sets the site's heading, body and wordmark faces; code and figure labels stay in the code font
- [x] Every font file the built CSS names is in the build, and the font files are byte-identical to the manual's
- [x] `pnpm check`, `pnpm typecheck`, `pnpm check:links`, `pnpm fact-check-logs` and the site, docs and manual tests pass

## Tests

`apps/site/test/reading.test.ts` builds on the site's existing build. `apps/site/test/landing.test.ts` already checks that every file under `public/fonts` is byte-identical to the manual's, so it covers the new folders.

## Docs to update

The plan's todo table, `THIRD-PARTY-NOTICES.md`, `LICENSE`, the fact-check log and `AGENTS.md`'s `site/` line.

## Risks and open questions

- The sites are on different origins, so a choice stored under `manual-reading-font` and `manual-reading-size` is not shared between `buildanagent.fyi` and `manual.buildanagent.fyi`. The panel says only "Saved on this device".
- The site's font folder grows by about 370 KB, well under Cloudflare's 25 MiB limit on one asset; no file nears it. A pairing's fonts load only when the reader picks it, except Book's two upright files, which every page's `<head>` preloads.
- The early script preloads the default pairing's two files, which the site's `<head>` already preloads. The browser fetches each once.
- PR #586 may need a merge of main after either PR lands: both change files in `apps/site`.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Readability review run by a fresh sub-agent with the `write-readable-code` skill, with its findings fixed
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
