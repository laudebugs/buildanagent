# @buildanagent/coding-agent

The coding agent turns a command you run, or a GitHub issue you label, into a draft pull request on your own repository. This package holds the task model that every part of the agent shares: what started a task, the repository it changes, its branch and where it stands.

As of November 2026 the package is private and not on npm, because the agent serves one person, its owner. The task model comes first, and the runner, the control plane and pull request delivery build on it. The [coding agent plan](https://github.com/laudebugs/buildanagent/blob/main/docs/plans/build-coding-agent.md) says what each later part adds.

## A task starts from a trigger and takes its id from it

`createTask()` takes the repository to change and the trigger that asked for the change. It returns a `Task` that is queued on a branch of its own.

```ts
import { createTask, parseRepository } from "@buildanagent/coding-agent";

const task = createTask({ repository: parseRepository("octo-org/billing"), trigger: { kind: "cli", requestId: "r1" } });
console.log(task.id, task.branch, task.status); // cli-r1 agent/cli-r1 queued
```

A trigger is one of two kinds. A `CliTrigger` carries the `requestId` that your command made for the request. A `GitHubTrigger` carries the webhook's `X-GitHub-Delivery` id as `deliveryId`, the `event` that started the task, `"label"` or `"comment"`, and the `issue` number. `parseRepository()` reads `owner/name` and refuses a name that GitHub would refuse, and `createTask()` checks a `Repository` you built yourself in the same way.

## The same trigger always names the same task

`taskId()` makes the id from the trigger alone: `cli-<requestId>` for a command and `github-<deliveryId>` for a webhook. A retried command sends its request id again, and GitHub keeps the delivery id when it redelivers an event. Both therefore name a task that already exists, so the part of the agent that accepts tasks can drop the second request.

The kind comes first in the id, so a command's request id never matches a webhook's delivery id. A source id holds 1 to 64 letters, digits, `_` and `-`, and starts with a letter or a digit, because the id becomes part of a branch name. `parseTaskId()` reads a stored or typed id back and refuses any string that `taskId()` could not have made. `TaskId` is a branded string, so the compiler rejects a plain string where a task id belongs.

## Every task commits to its own agent branch

A task's `branch` is `agent/` followed by its id, and `taskBranch()` makes it from an id. The agent pushes to branches under `AGENT_BRANCH_PREFIX` and to no other branch. The `AgentBranch` type holds that rule at compile time, so `"main"` and `"agent/anything"` fail to type-check as a task's branch.

## A task's status says where it stands

`TaskStatus` has seven values, and `TASK_STATUSES` lists them in the order a task usually moves through them:

| Status | Meaning |
| --- | --- |
| `queued` | Accepted and not yet started |
| `running` | The agent is working on the task |
| `waiting` | The agent asked you to approve a step or answer a question, and waits for your reply |
| `delivered` | A draft pull request is open for your review; a review comment sets the task running again |
| `merged` | You merged the pull request |
| `closed` | You closed the pull request without merging it |
| `failed` | The task stopped on an error |

Every field of a `Task` is read-only. A status change therefore makes a new task value, and no part of the agent can change a task that another part holds.

## Every failure is a `CodingAgentError` with a code

`CodingAgentError` carries a `code`, and `isCodingAgentError()` narrows an unknown error to it, even one thrown by another copy of the package.

| Code | Cause |
| --- | --- |
| `invalid_repository` | An owner or a name has characters GitHub does not allow, or is empty or too long |
| `invalid_trigger` | A request id or delivery id can't name a task, or an issue number is not a whole number above 0 |
| `invalid_task_id` | A string read back as a task id is not one that `taskId()` makes |

## The package exports these types

The package exports the types `Task`, `TaskId`, `TaskRequest`, `TaskStatus`, `TaskTrigger`, `CliTrigger`, `GitHubTrigger`, `AgentBranch`, `Repository` and `CodingAgentErrorCode`. The runner and the pull request delivery read and write these same types, so each later part of the agent starts from the task this page describes.
