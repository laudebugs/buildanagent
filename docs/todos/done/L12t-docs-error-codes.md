# L12t: An error-code reference

| Field | Value |
| --- | --- |
| ID | `L12t` |
| Status | `ongoing` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) (the L12 docs redesign) |
| Round / milestone | Round L (publish and docs, accepted 2026-12-01) |
| Depends on | L12f (done, a part of [L12](../ongoing/L12-docs-redesign.md)) |
| Size | M (a few hours) |

## Goal

Give each error code a written entry. Each of the six published packages exports an error-code union (`GatewayErrorCode`, `SdkErrorCode`, `SafetyErrorCode`, `ProtocolErrorCode`, `HarnessErrorCode` and `CliErrorCode`), and today a reader meets a code only as a union in the generated reference. Each entry says what happened, why, and how to fix it. One table page lists the codes by package, and a test keeps the entries and the unions in step.

## Context

- [L12, sub-todo L12t](../ongoing/L12-docs-redesign.md): the gap, the "Done when", the "Enforced by" and the open question this todo follows.
- `packages/*/src/errors.ts`: the six unions, and the code that throws each member, which is the source of every claim.
- `apps/docs/src/changelog/`: the build-time generator that this todo's generator copies, because it also turns files beside the packages into docs pages.
- [docs-writing.md](../../guidelines/docs-writing.md): the page rules the entries follow.
- The "Problems and fixes" pages of the harness, agent-safety, protocol, CLI, SDK and gateway topics: the entries that name a code and should link its entry.

## Scope

**In scope**

- One Markdown source file for each package, `packages/<pkg>/docs/error-codes.md`, with one entry for each member of the package's union.
- A build-time generator, `apps/docs/src/error-codes/`, that writes a table page and one page for each package under `reference/`.
- The pages in the sidebar, with Markdown twins through the existing twin step, and a line for each in `test/published-paths.txt`.
- A test that compares each union's members with the entries in both directions.
- Links from the "Problems and fixes" entries that name a code to that code's entry.

**Out of scope** (and which todo covers it)

- A page for each code, as `docs/errors/` has in the Lamina repository: one page for each package serves the 109 codes without 109 pages.
- Changes to a package's behaviour or to its tarball.

## Tasks

- [x] Claim the todo.
- [ ] Write the source files, reading the code that throws each code.
- [ ] Write the generator, the sidebar entries and the published-paths lines.
- [ ] Write the test that compares unions and entries, and the generator's unit tests.
- [ ] Link the "Problems and fixes" entries to the entries.
- [ ] Update L12 and the plan; move this file to `done/`.

## Acceptance criteria

- [ ] Every member of the six unions has an entry that says what happened, why and how to fix it.
- [ ] No entry names a code its union lacks, and the test fails in both directions when one side changes.
- [ ] One table page lists the codes by package, and each package has a page of its own.
- [ ] The pages pass the docs tests, have Markdown twins, and the content security policy test still passes.
- [ ] The "Problems and fixes" entries that name a code link to its entry.
- [ ] The decision on `ModelErrorCode` and `RecordingErrorCode` is recorded here and in the pull request.

## Tests

`apps/docs/test/error-codes.test.ts` reads each union with the TypeScript API from the package's `src/errors.ts` and compares it with the source file's entries. The existing content, twin, topics, published-paths and content security policy tests cover the pages.

## Docs to update

L12's split table and a "L12t progress" paragraph, the plan's count of L12 sub-todos, and `apps/docs/README.md`.

## Risks and open questions

- Each entry claims a cause. Every claim is checked against the code that throws the code, and the outcome records it.
- The generated pages are not committed, as the changelog's are not, so a page can pass the build and fail a rule. The test applies the prose rules to the source files directly.

## Definition of done

- [x] Claimed: the first commit made this file under `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and the docs tests pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed
