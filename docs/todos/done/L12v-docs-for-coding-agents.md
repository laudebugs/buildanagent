# L12v: Docs for coding agents, inside each package

| Field | Value |
| --- | --- |
| ID | `L12v` |
| Status | `done` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) (the L12 docs redesign) |
| Round / milestone | Round L (publish and docs, accepted 2026-12-01) |
| Depends on | L12l, L12g, L12h, L12i, L12j |
| Size | M (a few hours) |

**Dependency note:** The cell first read "L12l (done) and L12g to L12j (done), all parts of L12". L12v needs L12g, L12h, L12i and L12j only for the four packages' content.

## Goal

Put each package's guides where a coding agent looks: inside the installed package. Today each tarball holds only `package.json`, the README, the changelog, `llms.txt`, the licences and `dist/`, so an agent that reads `node_modules` finds no guide. After this todo, `pnpm pack` lists a `docs/` folder with the package's guides as Markdown and an index stamped with the package's version. Each package also offers a short `AGENTS.md` snippet for a user's own repository, and a "Use with a coding agent" page shows the snippets and says how to point an agent at the folder.

## Context

- [L12, sub-todo L12v](../ongoing/L12-docs-redesign.md#seven-sub-todos-were-proposed-on-2026-11-25-and-the-owner-accepted-them-on-2026-12-01): the gap, the "Done when" and the "Enforced by" this todo follows.
- [L12l](L12l-docs-markdown-twins.md) and `apps/docs/src/twins/`: the Markdown twins the guides come from.
- [L12t](L12t-docs-error-codes.md): the error-code sources in `packages/<pkg>/docs/error-codes.md`, a folder no package ships today.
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

- [x] Claim the todo.
- [x] Decide the layout of the shipped folder beside the L12t sources, and record it here.
- [x] Write the guide generator, its link rule and its stale test.
- [x] Write the pack-time index and the six snippets.
- [x] Write the page, add it to the sidebar and the published paths, and test that each snippet's points match the page.
- [x] Extend the pack test and the `llms.txt` check; add the allowlist test.
- [x] Add a changeset; record the tarball sizes before and after.
- [x] Update L12 and the plan; move this file to `done/`.

## Acceptance criteria

- [x] `pnpm pack` of each of the six packages lists `docs/INDEX.md` naming `@buildanagent/<pkg>@<version>`, the snippet and the guides, and nothing else under `docs/`.
- [x] Every relative link in a shipped guide resolves to a shipped file, and no shipped file holds an absolute local path or a secret.
- [x] Each package's `llms.txt` points at its shipped docs, and its docs check fails when it doesn't.
- [x] The page shows all six snippets, and a test fails when a snippet's points and the page's differ.
- [x] No file outside each package's `files` allowlist can ship, which a test shows with planted files.
- [x] The changeset gate passes, and the tarball sizes before and after are recorded here.

## Outcome

- **Layout (decision).** The tarball's `docs/` folder holds `INDEX.md`, `agents-snippet.md` and `guides/`. Each package's `files` lists the three by name, not `docs`, so the L12t sources in the same folder (`error-codes.md`, and the SDK's and harness's working notes) stay out, and the L12t generator and test are unchanged. Moving the sources would have touched ADRs, plans and done todos that link to them.
- **Guides (decision).** `apps/docs/src/package-guides/guides.ts` renders the twin of each page in the package's sidebar topic, with the twin step's own flattener. The guides are committed under `packages/<pkg>/docs/guides/`, and `pnpm --filter @buildanagent/docs guides` rewrites them. They are not built at pack time, because the release's pack job installs only the root and `packages/*`, not the docs app's dependencies, and sessions never edit the workflow. `test/package-guides.test.ts` fails while a committed guide is stale. The gateway and the SDK ship the "SDK & gateway" topic (18 guides each); agent-safety 7, protocol 4, the harness 11 and the CLI 3. Each package ships the error-code pages its topic lists: the gateway and the SDK both ship the gateway's and the SDK's, and every other package ships its own. The changelog pages stay out, because every tarball ships `CHANGELOG.md`, and so does the error-code table, which links to all six packages.
- **Link rule.** A link to a page the package ships becomes a relative link to that guide's file. A link to any other docs page becomes the address of its twin on the site, `https://docs.buildanagent.fyi/<slug>.md`. `shippedLinkProblems()` in `scripts/shipped-docs.mjs` reads inline links, reference definitions and HTML `href` and `src` attributes, fails one that reaches no shipped file or a root path, and checks each anchor against the target's headings with GitHub's slugs (the rules of `pnpm check:links`). The docs test runs it on the rendered guides, and the pack test on each tarball's `docs/` and `llms.txt`, which it also scans for local paths and key-shaped text.
- **Version stamp (decision).** `docs/INDEX.md` starts with `# <name> docs`, then the line ``Version: `@buildanagent/<pkg>@<version>` ``, which `VERSION_LINE` in `scripts/write-docs-index.mjs` matches. The script runs last in each package's `prepack`, reads only the package's folder and imports only Node, so it stamps the version the Version packages pull request set. The pack test compares the stamp with the packed `package.json`. `scripts/write-docs-index.mjs` is a command line with no main-module guard over `scripts/docs-index.mjs`, so it writes the index however it is reached, a symbolic link included. It exits 1, failing the pack, when the written index lacks the stamp. The release workflow's pack job checks only the tarball's file name, and this change leaves the workflow alone. The pull request's pack test checks the stamp in every tarball, and the script's exit fails a release pack that would ship none. `scripts/ci/docs-index.test.mjs` runs the command through a symbolic link and on a package with no guides.
- **Snippets.** Each `packages/<pkg>/docs/agents-snippet.md` makes seven points, in one order: What it is, Import, Guides, Offline, Keys, Error codes and Untrusted text. The Import point carries the `pnpm add` command for the package. pnpm lets a user's code import only the packages the user adds, so the agent-safety, protocol, harness and CLI snippets also say to add `@buildanagent/gateway` and `@buildanagent/sdk` as dev dependencies before their Offline point uses the test setup and `ScriptedModel`. The page "Use with a coding agent" (`start/coding-agents`, in the SDK & gateway topic after "Keep tests offline") shows all six snippets through `file=` fences, which now admit a package's `docs/agents-snippet.md` ([docs-writing.md](../../guidelines/docs-writing.md#show-code-only-from-tested-files) states the exception), and lists the seven points. `test/agent-snippets.test.ts` fails when a snippet's points differ from the page's, when a snippet names another package's `node_modules` path, when it names another of our packages without a `pnpm add` command that installs it, or when it names a code its package lacks or a guide its package doesn't ship; a negative case pins each rule.
- **Supply chain.** The pack test checks each published `package.json`'s `files` against one exact list, plants `.env`, `.env.local`, `docs/.env`, `docs/scratch.md`, `scratch/notes.md` and `apps/leak.md` in every package before packing and fails if one ships, compares the tarball's `docs/` with the guides git tracks, and scans the shipped docs for home folders, temp paths, file URLs and key-shaped text (`scripts/shipped-docs.mjs`). `docsProblems()` in `scripts/package-docs.mjs` fails a package whose `files` lacks a docs entry or lists a wider one, or whose `prepack` doesn't stamp the index.
- **`llms.txt`.** It gains a "Guides" section that links `docs/INDEX.md`, `docs/agents-snippet.md` and every guide, and `llmsDocsProblems()` in `scripts/package-docs.mjs` fails each package's docs check when the committed file misses one.
- **Tarball sizes at 0.1.0-alpha.52 (compressed bytes, before → after):** gateway 215,556 → 239,244 (+11.0%), SDK 335,547 → 358,518 (+6.8%), agent-safety 245,285 → 263,011 (+7.2%), protocol 41,547 → 47,686 (+14.8%), harness 1,460,178 → 1,499,088 (+2.7%), CLI 87,946 → 92,045 (+4.7%). Unpacked, the largest addition is the harness's 122 KB.
- **Changeset.** A `patch` for all six packages: the change adds files and touches no API, and under 0.x a `patch` never breaks one, as for L12w's metadata change. `scripts/ci/changeset-gate.mjs origin/main` passes.
- **Workflows.** No workflow changes.

## Tests

`node --test scripts/ci/packages-pack.test.mjs`, the docs tests (`cd apps/docs && npx vitest run`), the six packages' docs-check tests and one docs build.

## Docs to update

L12's split table, its comparison row and a "L12v progress" paragraph; the plan's count of L12 sub-todos; `apps/docs/README.md`.

## Risks and open questions

- Shipped guides link to the website for any page the package doesn't ship, and the website may describe a newer version.
- The tarballs grow. The outcome records by how much.

## Definition of done

- [x] Claimed: the first commit made this file under `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm typecheck` and the named tests pass locally, and `pnpm check` reports nothing in this change's files; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
