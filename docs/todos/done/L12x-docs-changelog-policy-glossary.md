# L12x: A changelog page, a versioning-policy page and a glossary

| Field | Value |
| --- | --- |
| ID | `L12x` |
| Status | `ongoing` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) (the L12 docs redesign) |
| Round / milestone | Round L (publish and docs, accepted 2026-12-01) |
| Depends on | L12c (done, a part of [L12](../ongoing/L12-docs-redesign.md)) |
| Size | S (one sitting) |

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

- A build-time transform, in `apps/docs/src/changelog/`, that merges the six changelogs by version and drops commit hashes. A generated page, `reference/changelog`, holds the result.
- A written `reference/versioning-policy` page and a written `reference/glossary` page.
- The three pages in the sidebar, each with a Markdown twin through the existing twin step.
- Links from the gateway's and the SDK's generated reference indexes to their guides.

**Out of scope** (and which todo covers it)

- Reference links for the other four packages: L12g to L12j did them.
- Rewriting the changelog entries: they stay as the changesets wrote them.

## Tasks

- [x] Claim the todo.
- [ ] Write the changelog transform and its unit test, and generate the page at build time.
- [ ] Write the versioning-policy page, checking each claim against `.changeset/README.md` and `config.json`.
- [ ] Write the glossary, one entry for each term the concept pages define, each linking its page.
- [ ] Add the three pages to the sidebar and link the gateway and SDK reference indexes to their guides.
- [ ] Update L12 and the plan; move this file to `done/`.

## Acceptance criteria

- [ ] The changelog page renders the six packages' changelog entries by version, without commit hashes.
- [ ] The policy page states the 0.x rule as `.changeset/README.md` states it today.
- [ ] Each term the concept pages define has one glossary entry that links to the page defining it.
- [ ] The gateway's and the SDK's reference indexes link their guides.
- [ ] The three pages pass the docs tests, have Markdown twins and appear in `llms.txt`, and the content security policy test still passes.

## Tests

A unit test for the changelog transform (`apps/docs/test/changelog.test.ts`). The existing content, twin, reference-link, topics and content security policy tests cover the pages.

## Docs to update

L12's split table and a "L12x progress" paragraph, the plan's count of L12 sub-todos, and `apps/docs/README.md`.

## Risks and open questions

- The changelog page is large (about 100 KB of Markdown), so it must stay inside the 200 KiB page budget.
- The generated page cannot pass the prose rules, because the changelog entries predate them; it is exempt, as the generated API reference is.

## Definition of done

- [x] Claimed: the first commit made this file under `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and the docs tests pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
