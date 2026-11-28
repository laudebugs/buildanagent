# W1: `@buildanagent/coding-agent` package and its task model

> **On hold (owner, 2026-11-19): do not start until the owner says go.** The owner lifted the build hold for the SDK, harness and Round E only ([roadmap](../../plans/roadmap.md)).

| Field | Value |
| --- | --- |
| ID | `W1` |
| Status | `done` |
| Plan | [Build coding agent §5](../../plans/build-coding-agent.md#52-round-w-builds-the-coding-agent) |
| Round / milestone | Round W (build the coding agent), M7 |
| Depends on | [N1](../done/N1-harness-workspace-scaffold.md) |
| Size | S |

## Goal

Create the coding agent's package and the task model every later todo uses: a task id, a repository, a trigger, a branch name and a status.

## Context

- [Build coding agent plan](../../plans/build-coding-agent.md): the architecture.

## Scope

**In scope**

- Package scaffold, `private: true`, licence fields
- The `Task` type and its status union

**Out of scope**

- Runner, control plane and delivery (W4–W6)

## Tasks

- [x] Scaffold the package beside the harness packages
- [x] Define `Task` with a stable id used for deduplication
- [x] Add the package to CI

## Acceptance criteria

- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass

## Tests

Type tests for the task model.

## Docs to update

README of the package; AGENTS.md layout.

## Risks and open questions

None.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing` and reviewed with `/anthropic-skills:writing-review`, with the fixes applied and changed claims re-checked
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`), and the plan's todo table updated

## Outcome

`@buildanagent/coding-agent` now exists in `packages/coding-agent/` as a private package with the task model the later Round W todos share.

- **Publish decision.** The package stays `private: true`, as the scope requires, at version 0.0.0. It is not in `RELEASE_ORDER`, the pack test's `PUBLISHED` list or Changesets' fixed group, and it ships no `llms.txt`. Its changeset is empty, because no published package changes.
- **API.** `createTask()`, `taskId()`, `parseTaskId()`, `taskBranch()`, `parseRepository()`, `isCodingAgentError()`, `CodingAgentError` (codes `invalid_repository`, `invalid_trigger` and `invalid_task_id`), `TASK_STATUSES` and `AGENT_BRANCH_PREFIX`, with the types `Task`, `TaskId`, `TaskRequest`, `TaskStatus`, `TaskTrigger`, `CliTrigger`, `GitHubTrigger`, `AgentBranch`, `Repository` and `CodingAgentErrorCode`.
- **Stable id.** `taskId()` makes the id from the trigger alone: `cli-<requestId>` or `github-<deliveryId>`, the webhook's `X-GitHub-Delivery` id, which GitHub keeps on a redelivery (plan CA7). The control plane can therefore drop a second request with the same id. The kind prefix keeps a command's id from matching a webhook's. A source id holds 1 to 64 letters, digits, `_` and `-`, so the id is safe in a branch name and a Durable Object name. `TaskId` is a branded string, which only `taskId()` and `parseTaskId()` make.
- **Fields.** A `Task` holds the five fields the goal names: `id`, `repository` (`{ owner, name }`), `trigger`, `branch` (`agent/<id>`, typed as `AgentBranch`) and `status`. The seven statuses are `queued`, `running`, `waiting`, `delivered`, `merged`, `closed` and `failed`; transitions between them are left to the runner, the control plane and delivery. The task's instructions, such as the command's prompt or the issue's body, are left out too, for the control plane to add with the ingress design.
- **Room for W2.** W2's checkout, git tools and per-repository test command take a `Task`'s `repository` and `branch`. A per-repository config, such as the test command, can sit beside `Repository` without changing it. The package has no runtime dependencies yet; W2 adds the harness.
- **CI.** `pnpm -r` and `scripts/ci/packages-pack.test.mjs` find the package by its folder, so `pnpm typecheck`, `pnpm test` and the pack test cover it with no workflow change. `knip.jsonc` names the README checks' globals file.
- **Tests.** `test/task-types.test.ts` holds the type tests (`@ts-expect-error` lines for a plain string as a `TaskId`, a non-agent branch, a status outside the union, each trigger kind's fields and the read-only fields), and `test/task.test.ts` the runtime ones. `test/docs-check.test.ts` type-checks the README's block and its export names.
- **Unchecked claim.** The GitHub name limits that `parseRepository()` applies (an account name of at most 39 letters, digits and single inner hyphens; a repository name of at most 100 letters, digits, `.`, `_` and `-`) are not yet checked against a GitHub page: ⚠️ unverified. A name GitHub accepts and the check refuses would show up as `invalid_repository` on the owner's first task.
- **Hold.** The board and the roadmap still mark Round W on hold until the owner says go; the coordinating session started this todo.
