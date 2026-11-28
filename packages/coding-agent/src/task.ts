import { CodingAgentError } from "./errors.js";
import { checkRepository, type Repository } from "./repository.js";

/** A task started by the owner's `coding-agent` command. `requestId` is the id the command made for this request. */
export interface CliTrigger {
  readonly kind: "cli";
  /** The command's id for this request. It sends the same id again when it retries. */
  readonly requestId: string;
}

/**
 * A task started by a GitHub webhook: the owner labelled an issue or commented on one. `deliveryId` is the webhook's
 * `X-GitHub-Delivery` header, which GitHub keeps when it redelivers the same event.
 */
export interface GitHubTrigger {
  readonly kind: "github";
  /** The webhook's `X-GitHub-Delivery` id. */
  readonly deliveryId: string;
  /** What the owner did on the issue. */
  readonly event: "label" | "comment";
  /** The issue's number in its repository. */
  readonly issue: number;
}

/** What started a task: the owner's command or a GitHub webhook. */
export type TaskTrigger = CliTrigger | GitHubTrigger;

declare const TASK_ID: unique symbol;

/**
 * A task's id, which `taskId()` makes from its trigger: `cli-<requestId>` or `github-<deliveryId>`. The same trigger
 * always gives the same id, so a retried command or a redelivered webhook names a task that already exists.
 */
export type TaskId = string & { readonly [TASK_ID]: true };

/** The branch a task commits to: `agent/` and then the task's id. */
export type AgentBranch = `agent/${TaskId}`;

/** The prefix of every branch the agent writes to. */
export const AGENT_BRANCH_PREFIX = "agent/";

/**
 * Where a task stands. `queued`: accepted and not yet started. `running`: the agent is working on it. `waiting`: the
 * agent asked the owner to approve a step or answer a question, and waits for the reply. `delivered`: a draft pull
 * request is open for the owner's review; a review comment sets the task running again. `merged`: the owner merged
 * the pull request. `closed`: the owner closed the pull request without merging it. `failed`: the task stopped on an
 * error.
 */
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Every `TaskStatus`, in the order a task usually moves through them. */
export const TASK_STATUSES = ["queued", "running", "waiting", "delivered", "merged", "closed", "failed"] as const;

/** One piece of work for the agent: what started it, the repository it changes, its branch and where it stands. */
export interface Task {
  /** The task's id, made from its trigger. */
  readonly id: TaskId;
  /** The repository the task changes. */
  readonly repository: Repository;
  /** What started the task. */
  readonly trigger: TaskTrigger;
  /** The branch the task commits to, `agent/<id>`. */
  readonly branch: AgentBranch;
  /** Where the task stands. */
  readonly status: TaskStatus;
}

/** What `createTask()` needs: the repository to change and what started the task. */
export interface TaskRequest {
  readonly repository: Repository;
  readonly trigger: TaskTrigger;
}

// A request or delivery id becomes part of a branch name and a Durable Object name, so it keeps to characters that
// are safe in both: letters, digits, `_` and `-`, starting with a letter or digit. GitHub's delivery ids are GUIDs.
const SOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const TASK_ID_TEXT = /^(?:cli|github)-[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/**
 * Makes a task's id from its trigger. The kind comes first, so a command's request id can never match a webhook's
 * delivery id. Throws a `CodingAgentError` with code `invalid_trigger` when the source id is empty, longer than 64
 * characters or holds a character other than a letter, a digit, `_` or `-`, or when an issue number is not a whole
 * number above 0.
 */
export function taskId(trigger: TaskTrigger): TaskId {
  const source = trigger.kind === "cli" ? trigger.requestId : trigger.deliveryId;
  if (!SOURCE_ID.test(source)) {
    throw new CodingAgentError("invalid_trigger", `"${source}" can't name a task`);
  }
  if (trigger.kind === "github" && !(Number.isInteger(trigger.issue) && trigger.issue > 0)) {
    throw new CodingAgentError("invalid_trigger", `${trigger.issue} is not an issue number`);
  }
  return `${trigger.kind}-${source}` as TaskId;
}

/**
 * Reads a string back as a task id, such as one stored with a task or typed by the owner. Throws a
 * `CodingAgentError` with code `invalid_task_id` when `taskId()` could not have made it.
 */
export function parseTaskId(text: string): TaskId {
  if (!TASK_ID_TEXT.test(text)) throw new CodingAgentError("invalid_task_id", `"${text}" is not a task id`);
  return text as TaskId;
}

/** The branch a task commits to: `agent/` and the task's id. */
export function taskBranch(id: TaskId): AgentBranch {
  return `${AGENT_BRANCH_PREFIX}${id}`;
}

/**
 * Makes a new task from a request, with its id and branch taken from the trigger and its status `queued`. Throws a
 * `CodingAgentError` when the repository or the trigger is invalid.
 */
export function createTask(request: TaskRequest): Task {
  const id = taskId(request.trigger);
  return {
    id,
    repository: checkRepository(request.repository),
    trigger: request.trigger,
    branch: taskBranch(id),
    status: "queued",
  };
}
