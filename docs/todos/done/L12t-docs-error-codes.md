# L12t: An error-code reference

| Field | Value |
| --- | --- |
| ID | `L12t` |
| Status | `done` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) (the L12 docs redesign) |
| Round / milestone | Round L (publish and docs, accepted 2026-12-01) |
| Depends on | L12f |
| Size | M (a few hours) |

**Dependency note:** The cell first read "L12f (done, a part of L12)".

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
- [x] Write the source files, reading the code that throws each code.
- [x] Write the generator, the sidebar entries and the published-paths lines.
- [x] Write the test that compares unions and entries, and the generator's unit tests.
- [x] Link the "Problems and fixes" entries to the entries.
- [x] Update L12 and the plan; move this file to `done/`.

## Acceptance criteria

- [x] Every member of the six unions has an entry that says what happened, why and how to fix it.
- [x] No entry names a code its union lacks, and the test fails in both directions when one side changes.
- [x] One table page lists the codes by package, and each package has a page of its own.
- [x] The pages pass the docs tests, have Markdown twins, and the content security policy test still passes.
- [x] The "Problems and fixes" entries that name a code link to its entry.
- [x] The decision on `ModelErrorCode` and `RecordingErrorCode` is recorded here and in the pull request.

## Outcome

- **Codes per package:** gateway 9, SDK 13, agent-safety 12, protocol 6, harness 61, CLI 8: 109 in all.
- **Layout.** Each entry file is `packages/<package>/docs/error-codes.md`. The folder is not in any package's `files`, and `changedFilePatterns` in `.changeset/config.json` does not count it, so the tarballs are unchanged, `scripts/ci/changeset-gate.mjs` passes and no changeset is needed. `apps/docs/src/error-codes/` generates `reference/error-codes` and one page for each package from them, the way the changelog is generated. The sidebar puts the table, the gateway page and the SDK page in the SDK topic, and each other package's page in its own topic.
- **The test** reads each union from `src/errors.ts` with the TypeScript API, so it needs no build, and compares it with the entries both ways and in order. It reads `RecordingErrorCode` through its `Extract<SdkErrorCode, ...>` too.
- **Narrower unions (decision).** `RecordingErrorCode` is `Extract<SdkErrorCode, ...>`, so its three codes already have SDK entries, and a second entry would repeat them. `ModelErrorCode`, whose one member is `thinking_prefix_mismatch`, is the optional `code` field of a failed model message (`AssistantMessage.error`). No error class carries it and nothing is thrown with it, so it is not an error code in the sense of this reference. The table page says so in a closing section, and the test pins both decisions.
- **Fact-check.** Each entry was written from the code that throws its code, read through the throw site and the helper behind it. Where the owner's TSDoc and the code differed, the code won. Corrections found while checking: the gateway's `missing_caps` cannot be fixed by passing capabilities to `createModel()` (the fix is a `catalog` entry), `invalid_options` also covers a non-adapter `createModel()` argument and a bad retry setting, and the SDK's `hook_failed` comes only from `transformContext`, `beforeModelCall`, `afterModelCall` and `shouldStop`. A failed `beforeToolCall` or `afterToolCall` never creates the code, because those hooks take the `closed` fallback, and an abort ends the run `aborted`. Review round one found 13 findings, which changed 17 entries. The medium round found 10 more missing causes, and the low round found 8 more. All are fixed. Entries with many causes use a short lead line and a `- ` list, which the parser and the test accept in Why and Fix, so no cause was dropped to fit the 100-word paragraph limit.
- **Links.** The "Problems and fixes" entries of the harness and agent-safety link the first mention of each code in an entry. The protocol, CLI, SDK and gateway have no such page, so only `testing/offline` gained a link.

## Tests

`apps/docs/test/error-codes.test.ts` reads each union with the TypeScript API from the package's `src/errors.ts` and compares it with the source file's entries. It also applies the banned-word, id, path and length rules to every entry, counting a list's lead line and each item as a paragraph, and tests the parser (labels, one line for each paragraph, the list form with its colon) and the generator. The existing content, twin, topics, published-paths and content security policy tests cover the pages.

## Docs to update

L12's split table and a "L12t progress" paragraph, the plan's count of L12 sub-todos, and `apps/docs/README.md`.

## Risks and open questions

- Each entry claims a cause. Every claim is checked against the code that throws the code, and the outcome records it.
- **Owner decision (judgment call):** `ModelErrorCode` and `RecordingErrorCode` get no entries of their own; see the Outcome. Reverse it by adding an entry to the source file and widening the test.
- The generated pages are not committed, as the changelog's are not, so a page can pass the build and fail a rule. The test applies the prose rules to the source files directly.

## Definition of done

- [x] Claimed: the first commit made this file under `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and the docs tests pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Code review run on the pull request in three rounds (high: 13 findings, medium: 10, low: 8), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed (25 findings, all fixed)
