/**
 * `@buildanagent/coding-agent`, the buildanagent coding agent: the task model every part of the agent shares, from
 * the trigger that starts a task to the draft pull request that ends it.
 *
 * @module @buildanagent/coding-agent
 */
export { CodingAgentError, type CodingAgentErrorCode, isCodingAgentError } from "./errors.js";
export { parseRepository, type Repository } from "./repository.js";
export {
  AGENT_BRANCH_PREFIX,
  type AgentBranch,
  type CliTrigger,
  createTask,
  type GitHubTrigger,
  parseTaskId,
  TASK_STATUSES,
  type Task,
  type TaskId,
  type TaskRequest,
  type TaskStatus,
  type TaskTrigger,
  taskBranch,
  taskId,
} from "./task.js";
