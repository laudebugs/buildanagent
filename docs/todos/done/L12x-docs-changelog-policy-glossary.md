# L12x: A changelog page, a versioning-policy page and a glossary

| Field | Value |
| --- | --- |
| ID | `L12x` |
| Status | `done` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) (the L12 docs redesign) |
| Round / milestone | Round L (publish and docs, accepted 2026-12-01) |
| Depends on | L12a |
| Size | S (one sitting) |

**Dependency note:** The cell first read "L12c (done, a part of L12)". L12c merged without a todo file, so the cell names L12a, which L12c depends on in L12's split table.

## Goal

Give the docs site three pages it lacks: a changelog that shows what changed in each version, a versioning-policy page that states the 0.x rule, and a glossary of the terms the concept pages define. Today each package has a `CHANGELOG.md` that readers of the site never see, and the 0.x rule is written only in the contributor-facing `.changeset/README.md`. The todo also links the gateway's and the SDK's generated reference indexes to their guides, the one reference link that no other todo covers.

## Context

- [L12, sub-todo L12x](../ongoing/L12-docs-redesign.md): the gap, the "Done when" and "Enforced by" this todo follows.
- `.changeset/README.md` and `.changeset/config.json`: the source of the versioning policy (the fixed group, the `alpha` dist-tag, prerelease mode).
- `packages/*/CHANGELOG.md`: the six changelogs the page renders.
- `apps/docs/README.md`: how pages, the sidebar, Markdown twins and the content security policy fit together.
- [docs-writing.md](../../guidelines/docs-writing.md): the page rules, including one term for one thing.

## Scope

**In scope**

- A build-time transform, in `apps/docs/src/changelog/`, that merges the six changelogs by version and drops commit hashes. Generated pages, `reference/changelog` and its continuations, hold the result.
- A written `reference/versioning-policy` page and a written `reference/glossary` page.
- The three pages in the sidebar, each with a Markdown twin through the existing twin step.
- Links from the gateway's and the SDK's generated reference indexes to their guides.

**Out of scope** (and which todo covers it)

- Reference links for the other four packages: L12g to L12j did them.
- Rewriting the changelog entries: they stay as the changesets wrote them.

## Tasks

- [x] Claim the todo.
- [x] Write the changelog transform and its unit test, and generate the page at build time.
- [x] Write the versioning-policy page, checking each claim against `.changeset/README.md` and `config.json`.
- [x] Write the glossary, one entry for each term the concept pages define, each linking its page.
- [x] Add the three pages to the sidebar and link the gateway and SDK reference indexes to their guides.
- [x] Update L12 and the plan; move this file to `done/`.

## Acceptance criteria

- [x] The changelog page renders the six packages' changelog entries by version, without commit hashes.
- [x] The policy page states the 0.x rule as `.changeset/README.md` states it today.
- [x] Each term the concept pages define has one glossary entry that links to the page defining it.
- [x] The gateway's and the SDK's reference indexes link their guides.
- [x] The three pages pass the docs tests, have Markdown twins and appear in `llms.txt`, and the content security policy test still passes.

## Outcome

- The transform drops the commit hash, the "Updated dependencies" entries, the lines that name a dependency's new version and any version in which no package changed. Of the 51 alphas, most changed nothing but the gateway dependency.
- One page came to 217,654 bytes of HTML, over the 200 KiB budget, so the transform cuts the changelog between releases at 45,000 characters. Today that gives two pages, `reference/changelog` and `reference/changelog-2`, and the sidebar lists whatever pages the transform makes.
- The generated pages sit in `.gitignore` and are skipped by the content test, as the API reference is, because the changelog entries predate the prose rules. The sidebar test counts them, and the Markdown twin step reads them like any page.
- The policy page restates `.changeset/README.md` and `config.json` as they stand today: the fixed group of six, alpha releases under the `alpha` tag, `latest` on the deprecated placeholder `0.0.0-bootstrap.0`, the minor bump for a breaking change under 0.x, and `DEFAULTS_HASH`.
- The glossary has 22 entries, one for each term the concept pages define, each linking the heading that defines it.
- The gateway's and the SDK's reference indexes link their guides through `src/api/readmes/`, with no change to a package file, so no changeset is needed.

## Tests

A unit test for the changelog transform (`apps/docs/test/changelog.test.ts`). The existing content, twin, reference-link, topics and content security policy tests cover the pages.

## Docs to update

L12's split table and a "L12x progress" paragraph, the plan's count of L12 sub-todos, and `apps/docs/README.md`.

## Risks and open questions

- The changelog page is large (about 100 KB of Markdown), so it must stay inside the 200 KiB page budget.
- The generated page cannot pass the prose rules, because the changelog entries predate them; it is exempt, as the generated API reference is.

## Definition of done

- [x] Claimed: the first commit made this file under `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and the docs tests pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Code review round one (high): 10 findings confirmed, all fixed
- [x] Code review round two (medium): 6 findings confirmed, all fixed
- [x] Code review (low): 0 findings confirmed
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed (commit `docs: apply writing review to L12x`)
