# X25: Follow the Claude Agent SDK's move to MCP SDK v2

| Field | Value |
| --- | --- |
| ID | `X25` |
| Status | `ready` |
| Plan | [CI §3c](../../plans/ci.md#3c-weekly-sdk-updates-added-2026-11-19) |
| Depends on | None |
| ADRs | None |
| Branch | `todo/X25-claude-sdk-mcp-v2-peer` |
| PR title | `chore(deps): follow the Claude Agent SDK to MCP SDK v2` |
| Size | S (under 200 changed lines, without the lockfile and the results) |
| PR | — |

**Dependency note:** This todo waits for a release. Start it when a `@anthropic-ai/claude-agent-sdk` release that is at least a week old declares the peer `@modelcontextprotocol/server`. As of 2026-12-29, none does: the newest, 0.3.358, still declares `@modelcontextprotocol/sdk` `^1.29.0`.

## Goal

Check that our Claude Agent SDK harness still tests what it claims once the SDK replaces its MCP package, and correct every text that the change makes untrue. Anthropic announced the change in 0.3.340: a later 0.3.x release replaces the peer dependency `@modelcontextprotocol/sdk` (v1) with `@modelcontextprotocol/server` `^2.3.0` (v2). The weekly update brings that release in like any other, so a pull request that looks routine will carry it.

## Context

- [The SDK's changelog](https://github.com/anthropics/claude-agent-sdk-typescript/blob/main/CHANGELOG.md), 0.3.340, "Deprecated": the source of the announcement. It also tells an app that imports `@modelcontextprotocol/sdk` to declare that package itself.
- `sdk.d.ts` of 0.3.355, lines 4 to 12: it imports the types `CallToolResult`, `ElicitResult`, `JSONRPCMessage`, `McpServer` and `ToolAnnotations` from `@modelcontextprotocol/sdk`. `McpSdkServerConfigWithInstance` exposes `McpServer` to apps as `instance`.
- `docs/reference/claude-agent-sdk/source/typescript.md`, "Import the `/core` entry when you bundle the Agent SDK": the root entry carries its own copy of the MCP package, and `/core` loads yours.

What of ours it touches:

- **`verify/claude-agent-sdk`.** Its `package.json` doesn't declare the MCP package, so pnpm installs the peer: 1.32.2 today. Its ten examples import only the SDK's root entry, and six of them build an in-process server with `createSdkMcpServer`. We therefore expect them to run unchanged, but nobody has tested that.
- **`tsconfig.base.json`.** It sets `skipLibCheck`, so a peer that fails to resolve turns the SDK's MCP types into `any`, and the type-check still passes.
- **`pnpm-lock.yaml`.** `verify/cloudflare-agents` already pins both `@modelcontextprotocol/sdk` 1.32.2 and `@modelcontextprotocol/server` 2.4.0. Other packages, such as `@google/genai`, keep v1 as their peer.
- **Our packages.** None depends on the Claude Agent SDK. `packages/harness` uses `@modelcontextprotocol/client`, which this change leaves alone.

## Scope

**In scope:**

- The Claude harness on the first eligible release with the v2 peer, with its results.
- The reference, the skill, the comparison docs and the book, wherever they describe the changed behaviour.

**Out of scope** (name the todo that covers it):

- The MCP pins of `verify/cloudflare-agents`. The weekly SDK update raises them (CI §3c).
- Moving `packages/harness` to another MCP client. No todo covers it, because this change doesn't call for it.

## Target files

| File | Change |
| --- | --- |
| `verify/claude-agent-sdk/package.json`, `pnpm-lock.yaml` | The new pin and its peer |
| `verify/claude-agent-sdk/results/` | Rewritten by the update job's Linux run |
| `docs/reference/claude-agent-sdk/{guide,fact-check,README}.md` | The peer, any changed MCP behaviour and a dated update section |
| `.agents/skills/claude-agent-sdk/SKILL.md` | The peer and any new gotcha |

## Steps

- [ ] Read the changelog from 0.3.355 to the release that changes the peer. Note every entry on MCP, `createSdkMcpServer`, `tool()` and `/core`.
- [ ] Take the weekly update's pull request if one is open. Otherwise raise the pin by hand to a release that is at least a week old.
- [ ] Check in the lockfile that `verify/claude-agent-sdk` resolves `@modelcontextprotocol/server`, and that no other importer lost its v1 peer.
- [ ] Prove that the types resolve: in a scratch file, assign a number to a variable of type `McpSdkServerConfigWithInstance["instance"]`, and expect a type error. Delete the file.
- [ ] Fetch the docs again, run the harness's `verify`, and compare the results with the committed ones.
- [ ] Compare the tool definitions in the transcripts of the examples that define tools. The schema conversion moves with the MCP package.
- [ ] Correct the texts, fact-check each changed claim, and run the verification below.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The v2 peer isn't installed | The scratch file shows it, although `pnpm typecheck` passes |
| A tool's JSON Schema changes in a transcript | The fact-check says what changed and why |
| `sdk-updates.mjs check` refuses the update because the peer has a new name | The cause is written down, and a rule changes only with a test |
| An in-process server built with v1's `McpServer` is passed as `instance` | A probe shows whether it still works, and the guide says so |

## Acceptance criteria

- [ ] The ten examples in `verify/claude-agent-sdk/examples/` pass, or each change is explained.
- [ ] The scratch file fails to compile for the expected reason.
- [ ] No text of ours names `@modelcontextprotocol/sdk` as the Claude Agent SDK's peer, except in dated records.

## Tests

The harness's own examples and its four tiers. Add an example only if the SDK's documented behaviour changes in a way that no example covers.

## Verification

```sh
pnpm -C verify/claude-agent-sdk run fetch-docs
pnpm -C verify/claude-agent-sdk run verify
node scripts/ci/results-drift.mjs
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

The Claude Agent SDK reference and skill, the [TypeScript gap report](../../comparison/typescript-gaps.md) if a listed line or gap moves, and CI plan §4.

## Risks and open questions

The builder finds out the first three. The owner decides the fourth.

- **When does the release come?** The changelog promises only a 0.3.x release seven days or more after 0.3.340, which came out on 2026-12-08. That week has passed without it.
- **Can an app still pass in a tool server that it built with the old MCP package?** In code, the question is whether a v1 `McpServer` still works as `instance`. The announcement doesn't say.
- **Does the model still see the same description of each tool's input?** `/core` in 0.3.355 writes that description, a JSON Schema, with v1's helpers. The v2 package may write a different one for the same tool.
- **Should our test harness list the new MCP package, `@modelcontextprotocol/server`, among its own dependencies?** Its code doesn't import the package, so the pin would only make the tested version visible. The builder brings the owner a recommendation.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim X25`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish X25`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
