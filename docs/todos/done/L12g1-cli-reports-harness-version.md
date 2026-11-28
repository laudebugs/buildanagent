# L12g1: Make the CLI report the harness's real version

| Field | Value |
| --- | --- |
| ID | `L12g1` |
| Status | `done` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) (found while writing the L12g protocol and CLI pages) |
| Round / milestone | Round L (publish and docs, added 2026-11-26) |
| Depends on | [L12g](../done/L12g-docs-protocol-cli-pages.md) |
| Size | S (one sitting) |

## Goal

Make `buildanagent rpc` answer `initialize` with the harness's real version, and make each session header the CLI writes record it. Today `serverInfo.version` and every session header's `harnessVersion` read `0.0.0`. The CLI never passes `harnessVersion` to the harness, which then falls back to `"0.0.0"`.

## Context

- `packages/harness/src/create-harness.ts` (`harnessVersion: options.harnessVersion ?? "0.0.0"`) and `packages/cli/src/host.ts`, where the CLI builds its harness without the option.
- `packages/cli/transcripts/rpc-initialize.txt`: the committed transcript shows `"version":"0.0.0"`. The protocol quick start says the number is a known bug.

## Scope

**In scope**

- Pass the harness package's version from the CLI, through a public export of the harness or its package manifest, whichever the maintainability checks allow.
- A test that `initialize` and a new session header carry that version.
- A transcript that shows a placeholder for the version, as `rpc-initialize.txt` does for `sdkVersion`, and a changeset.

**Out of scope**

- Any change to the protocol's `InitializeResult` shape.

## Tasks

- [x] Choose how the CLI learns the harness version without a relative import between packages.
- [x] Pass it, add the tests and rewrite the transcript.

## Acceptance criteria

- [x] `rpc` answers `initialize` with a `serverInfo.version` equal to the harness package's version
- [x] A session the CLI creates records the same `harnessVersion`
- [x] `pnpm check`, `pnpm typecheck`, `pnpm test` and the package checks pass

## Tests

`packages/cli/test/transcripts.test.ts` and a new test in `packages/cli/test/`.

## Docs to update

The transcript, the changeset, the note on `serverInfo.version` in `apps/docs/src/content/docs/protocol/quick-start.md` and `apps/docs/test/transcripts.test.ts`, whose test ties that note to the transcript and fails once the transcript changes.

## Risks and open questions

- **How does the CLI learn the harness version?** It cannot import the harness's `package.json` by a relative path, because the maintainability checks forbid relative imports between packages. Task 1 settles the route, through a public export of the harness or another way those checks allow.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`), and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed

## Outcome

- **The route.** The harness gains `src/version.ts`, which reads its own `package.json` as the SDK's `SDK_VERSION` does, and exports `HARNESS_VERSION` from `@buildanagent/harness`. No relative import between packages is needed, and `check:deps` stays clean.
- **Where the default lives.** `createHarness()` now defaults `harnessVersion` to `HARNESS_VERSION` in place of `"0.0.0"`, so the CLI needed no change in `host.ts`: passing the value there would repeat the default, and every other host would still stamp `0.0.0`.
- **Tests.** `packages/cli/test/version.test.ts` checks `initialize`'s `serverInfo.version` and a new session's header against `HARNESS_VERSION`; `packages/harness/test/smoke.test.ts` ties `HARNESS_VERSION` to the manifest and checks the default and an explicit override.
- **Transcript and docs.** `rpc-initialize.txt` shows `"version":"<version>"`, as it does for `sdkVersion`. The quick start's known-bug note is gone, and the docs test now checks that the transcript shows both placeholders and the page has no `0.0.0`.
- **Changeset.** `.changeset/harness-reports-its-version.md`, a patch for the harness and the CLI.
