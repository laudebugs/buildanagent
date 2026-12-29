# Z19b: Say which built-in and MCP tools are safe to repeat

| Field | Value |
| --- | --- |
| ID | `Z19b` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z19a |
| ADRs | None |
| Branch | `todo/Z19b-mark-built-in-and-mcp-tools` |
| PR title | `feat(harness): say which built-in and MCP tools are safe to repeat` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** It merges before `Z19c`, which makes the harness ask. Otherwise `bash` would ask before every command after one that was stopped.

## Goal

Give the harness's own tools the right rule before the harness asks about a possible repeat. After a stopped test run, the agent can then list files without a question. An app can also name the MCP tools that are safe to repeat.

## Context

An **open write** is a call of a tool with `effect: { kind: "write" }` whose outcome is `unknown` or `partial`, and which nothing has settled yet. A tool with an `effect.businessKey` or the mark `safeToRepeat: true` leaves none.

- `packages/harness/src/tools/builtins/`: `bash`, `write` and `edit` declare a write and no business key. So does `packages/harness/src/memory/tool.ts`.
- `bash.ts` returns a plain error result for a command that ran into its timeout, with no outcome. A sandbox failure or an abort makes it throw.
- `packages/harness/src/mcp/manager.ts`: every MCP tool counts as a write, because a server's hints are claims by code that the harness doesn't control. A disabled tool throws before anything is sent, and the log then says `unknown`.

**What the owner decided on 2026-12-29:**

- **`bash`:** only the same command again counts as a repeat, and a timeout counts as unknown.
- **`write`, `edit` and `memory`** are marked as safe to repeat.
- **MCP:** the app can name single tools of a server as safe to repeat. All others are protected.

## Scope

**In scope:**

- `safeToRepeat` on the four built-in tools. For `bash` it is a function that compares the two commands.
- The outcome `unknown` for a `bash` command that ran into its timeout, with the output that it has today.
- A setting for each MCP server that names the tools that are safe to repeat.
- The outcome `not_applied` for a disabled MCP tool, because nothing was sent.

**Out of scope** (name the todo that covers it):

- The guard itself (`Z19a`), and its use in the harness (`Z19c`).

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/tools/builtins/bash.ts`, `files.ts` | The marks, and the outcome of a timeout |
| `packages/harness/src/memory/tool.ts` | The mark |
| `packages/harness/src/mcp/manager.ts`, `types.ts` | The setting, its check, and the outcome of a disabled tool |
| `packages/harness/test/tools/`, `test/mcp/`, `test/memory/` | Tests |

## Steps

- [ ] Get the owner's answer on the MCP setting's name.
- [ ] Write the tests, then the marks, the setting and the two outcomes.
- [ ] Update TSDoc and docs, and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| `bash` was stopped, and the next command differs | Safe to repeat |
| `bash` was stopped, and the same command comes again | A possible repeat |
| The same command comes with another `timeout_ms` | A possible repeat, because the command is the same |
| A command runs into its timeout | `unknown`, and the model still reads the output |
| A command exits with 124 by itself | No outcome, as today |
| `write`, `edit` or `memory` fails in the middle | Safe to repeat |
| An MCP tool that the app named | Safe to repeat |
| The app names a tool that the server doesn't have | The tool's absence is reported as the MCP settings report others |
| A disabled MCP tool is called | `not_applied`, and nothing stays open |

## Acceptance criteria

- [ ] No built-in tool except `bash`, for the same command, can lead to a question.
- [ ] The harness still asks nothing until `Z19c`.

## Tests

One test for each edge case. The `bash` cases use a sandbox stand-in.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm check:deps
pnpm check:duplicates
pnpm check:unused
pnpm check:ids
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/harness/README.md` and its `llms.txt` (`--write`).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

For the owner: the name of the MCP setting, and what happens when it names a tool that the server doesn't have. Proposal: `safeToRepeat: ["search"]` on the server's config, and a warning for an unknown name.

An action that is repeated in a differently written `bash` command isn't caught. A repeated `edit` can, in rare cases, insert a text twice. The docs say both.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z19b`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z19b`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
