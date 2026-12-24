# L12e: Show the docs version, the unreleased banner and a "Docs for main" link

| Field | Value |
| --- | --- |
| ID | `L12e` |
| Status | `done` |
| Plan | [Publish and docs DS5](../../plans/publish-and-docs.md#ds5-the-docs-redesign-l12-proposed-2026-11-22) (the L12 docs redesign) |
| Round / milestone | Round L (publish and docs) |
| Depends on | L12a |
| Size | S |

**Dependency note:** The cell first read "L12 (L12b, merged)". L12b merged without a todo file, so the cell names L12a, which L12b depends on in L12's split table.

## Goal

The docs header shows the SDK's version, read at build time. A small script shows an "Unreleased docs for main" banner when the page is served from a host that begins with `next.`, and nowhere else. Once the SDK is stable, a "Docs for main" link stands in for a version switcher. A test keeps every install line on the `@alpha` tag while only alphas exist.

## Context

- [DS4](../../plans/publish-and-docs.md#ds4-the-docs-follow-main-until-010-then-releases-accepted) and the versioning design in DS5: `docs-deploy.yml` builds `main` once and deploys that build to either host, so the build cannot know its host, and the banner is a runtime hostname check, not a build flag.
- The owner decided on 2026-11-22 that the first stable release, and so the switch to `next.docs.buildanagent.fyi`, waits until the harness work is finished. Today `docs.buildanagent.fyi` serves `main` and `next.` is unused, so the banner must stay hidden now and appear on `next.` after the switch.

## Scope

**In scope**

- The version tag from `packages/sdk/package.json` at build time.
- The hostname-checking banner script, with tests for `docs.`, `next.`, `localhost` and preview hosts, and a statement of how `noindex` is handled.
- The "Docs for main" link, once the SDK is stable.
- A strict install-line test: every install line names `@alpha` while only alphas exist.

**Out of scope**

- Any `.github/workflows` edit, a CSP file (L12m) and a version switcher.

## Tasks

- [x] Read the version at build time and show it in the header.
- [x] Write the banner script and its tests.
- [x] Add the "Docs for main" link.
- [x] Write the install-line test.
- [x] Update `apps/docs/README.md`.

## Acceptance criteria

- [x] No banner shows on `docs.buildanagent.fyi`, `localhost` or a preview host, and it shows on `next.` hosts.
- [x] The header shows the SDK's version.
- [x] The footer shows "Docs for main" only when the SDK is stable.
- [x] A test fails on an install line without `@alpha`.
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass.

## Tests

`apps/docs/test/`, reading the built site with `builtSite()`.

## Docs to update

`apps/docs/README.md` and the L12 umbrella todo.

## Outcome

- The header shows the SDK's version beside the wordmark (`src/version/version.ts`, `SiteTitle.astro`). The tag stays outside the home link, and below 30rem it is hidden to the eye and kept for screen readers.
- A `Banner` override (`Banner.astro`) holds a hidden, `role="note"` banner and one static module script that un-hides it. The only decision is `showsUnreleasedBanner(hostname)` in `src/version/banner.ts`: the lower-cased host, without one trailing dot, begins with `next.`. So `next.docs.buildanagent.fyi` and `next.localhost` show it, and `docs.buildanagent.fyi`, `localhost`, `127.0.0.1`, workers.dev previews, `nextdocs.example` and an empty host do not.
- The footer links "Docs for main" to `https://next.docs.buildanagent.fyi/` only once the SDK is stable (`mainDocsLinkFor(SDK_VERSION)` in `src/chrome.ts`, which uses the install rule's stable switch), so no page links to a host that has no deploy today. The link is one static link on every host, kept outside `siteLinks`.
- `next.` stays out of search engines through the `X-Robots-Tag: noindex` header that `site-stage-dist.mjs --noindex` writes; the build adds no robots meta tag, and a test requires that. The scripts are unchanged.
- `test/install-lines.test.ts` applies the install-line rule to every docs source page and built page: `@alpha` on every package while the SDK's version has `-alpha.`, no `@alpha` once it is stable.
- Tests: `banner.test.ts`, `install-lines.test.ts` and `version-built.test.ts`. Changing the host rule, removing the `hidden` attribute or dropping `@alpha` from an install line each failed them.
- Review fixes (PR #392): `Banner.astro` styles its own banner, because Starlight's rules cover only its own component, and the colour pair is measured in `pairs.ts`. The install-line rule reads only a command's own arguments, keeps subpaths whole, joins backslash continuations (in built HTML too) and throws for a prerelease other than `-alpha.`. It checks a package with any `@` suffix, so a range or a pinned `-alpha.N` fails the alpha rule. The README names the banner's layout shift on `next.` as a known limitation and says the banner's text is in every page's HTML.
