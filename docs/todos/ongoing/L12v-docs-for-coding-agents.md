# L12v: Docs for coding agents, inside each package

| Field | Value |
| --- | --- |
| ID | `L12v` |
| Status | `ongoing` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) (the L12 docs redesign) |
| Round / milestone | Round L (publish and docs, accepted 2026-12-01) |
| Depends on | L12l (done) and L12g to L12j (done), all parts of [L12](L12-docs-redesign.md) |
| Size | M (a few hours) |

## Goal

Put each package's guides where a coding agent looks: inside the installed package. Today each tarball holds only `package.json`, the README, the changelog, `llms.txt`, the licences and `dist/`, so an agent that reads `node_modules` finds no guide. After this todo, `pnpm pack` lists a `docs/` folder with the package's guides as Markdown and an index stamped with the package's version. Each package also offers a short `AGENTS.md` snippet for a user's own repository, and a "Use with a coding agent" page shows the snippets and says how to point an agent at the folder.

## Context

- [L12, sub-todo L12v](L12-docs-redesign.md#seven-sub-todos-were-proposed-on-2026-11-25-and-the-owner-accepted-them-on-2026-12-01): the gap, the "Done when" and the "Enforced by" this todo follows.
- [L12l](../done/L12l-docs-markdown-twins.md) and `apps/docs/src/twins/`: the Markdown twins the guides come from.
- [L12t](../done/L12t-docs-error-codes.md): the error-code sources in `packages/<pkg>/docs/error-codes.md`, a folder no package ships today.
- `scripts/ci/packages-pack.test.mjs`: packs every package and checks the tarball.
- `scripts/package-docs.mjs`: each package's docs checks, which build and check `llms.txt`.
- `.github/workflows/release.yml`: the pack job installs only the root and `packages/*`, so a pack can't use the docs app's dependencies.
- [`.changeset/README.md`](../../../.changeset/README.md): the 0.x bump rule.

## Scope

**In scope**

- A generator that writes each package's guides from the docs pages' twins into a committed folder, and a test that fails while a committed guide is stale.
- A `docs/INDEX.md` written at pack time with `@buildanagent/<pkg>@<version>`.
- An `AGENTS.md` snippet for each of the six packages, shipped in the tarball and shown on a new docs page.
- The page "Use with a coding agent", in the sidebar and in `test/published-paths.txt`.
- The pack test and the `llms.txt` check, both extended, and a test that nothing outside each package's allowlist can ship.
- A changeset.

**Out of scope** (and which todo covers it)

- Changes to `.github/workflows/`: none is needed.
- The generated changelog pages: each tarball already ships `CHANGELOG.md`.

## Tasks

- [ ] Claim the todo.
- [ ] Decide the layout of the shipped folder beside the L12t sources, and record it here.
- [ ] Write the guide generator, its link rule and its stale test.
- [ ] Write the pack-time index and the six snippets.
- [ ] Write the page, add it to the sidebar and the published paths, and test that each snippet's points match the page.
- [ ] Extend the pack test and the `llms.txt` check; add the allowlist test.
- [ ] Add a changeset; record the tarball sizes before and after.
- [ ] Update L12 and the plan; move this file to `done/`.

## Acceptance criteria

- [ ] `pnpm pack` of each of the six packages lists `docs/INDEX.md` naming `@buildanagent/<pkg>@<version>`, the snippet and the guides, and nothing else under `docs/`.
- [ ] Every relative link in a shipped guide resolves to a shipped file, and no shipped file holds an absolute local path or a secret.
- [ ] Each package's `llms.txt` points at its shipped docs, and its docs check fails when it doesn't.
- [ ] The page shows all six snippets, and a test fails when a snippet's points and the page's differ.
- [ ] No file outside each package's `files` allowlist can ship, which a test shows with planted files.
- [ ] The changeset gate passes, and the tarball sizes before and after are recorded here.

## Tests

`node --test scripts/ci/packages-pack.test.mjs`, the docs tests (`cd apps/docs && npx vitest run`), the six packages' docs-check tests and one docs build.

## Docs to update

L12's split table, its comparison row and a "L12v progress" paragraph; the plan's count of L12 sub-todos; `apps/docs/README.md`.

## Risks and open questions

- Shipped guides link to the website for any page the package doesn't ship, and the website may describe a newer version.
- The tarballs grow. The outcome records by how much.

## Definition of done

- [x] Claimed: the first commit made this file under `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and the named tests pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
