import assert from "node:assert/strict";
import {
  AGENT_BRANCH_PREFIX,
  CodingAgentError,
  createTask,
  isCodingAgentError,
  parseRepository,
  parseTaskId,
  type TaskTrigger,
  taskBranch,
  taskId,
} from "@buildanagent/coding-agent";
import { test } from "vitest";

const DELIVERY = "72d3162e-cc78-11e3-81ab-4c9367dc0958";
const LABELLED: TaskTrigger = { kind: "github", deliveryId: DELIVERY, event: "label", issue: 42 };
const REPO = { owner: "octo-org", name: "billing" };

function rejects(code: string, fn: () => unknown): void {
  assert.throws(fn, (error: unknown) => isCodingAgentError(error) && error.code === code);
}

test("a redelivered webhook gives the same task id", () => {
  assert.equal(taskId(LABELLED), taskId({ ...LABELLED }));
  assert.equal(taskId(LABELLED), `github-${DELIVERY}`);
});

test("a retried command gives the same task id, and a new request a new one", () => {
  assert.equal(taskId({ kind: "cli", requestId: "r1" }), taskId({ kind: "cli", requestId: "r1" }));
  assert.notEqual(taskId({ kind: "cli", requestId: "r1" }), taskId({ kind: "cli", requestId: "r2" }));
});

test("a command and a webhook with the same source id name different tasks", () => {
  assert.notEqual(taskId({ kind: "cli", requestId: DELIVERY }), taskId(LABELLED));
});

test("a new task is queued on agent/<id>", () => {
  const task = createTask({ repository: REPO, trigger: LABELLED });
  assert.deepEqual(task, {
    id: `github-${DELIVERY}`,
    repository: REPO,
    trigger: LABELLED,
    branch: `agent/github-${DELIVERY}`,
    status: "queued",
  });
  assert.ok(task.branch.startsWith(AGENT_BRANCH_PREFIX));
  assert.equal(taskBranch(task.id), task.branch);
});

test("a source id that a branch name can't hold is refused", () => {
  for (const requestId of ["", "-r1", "a/b", "a..b", "a b", "a.lock", "é", "x".repeat(65)]) {
    rejects("invalid_trigger", () => taskId({ kind: "cli", requestId }));
  }
  assert.equal(taskId({ kind: "cli", requestId: "x".repeat(64) }), `cli-${"x".repeat(64)}`);
});

test("an issue number that is not a whole number above 0 is refused", () => {
  for (const issue of [0, -1, 1.5, Number.NaN]) {
    rejects("invalid_trigger", () => taskId({ ...LABELLED, issue }));
  }
});

test("a task id reads back, and a string taskId() could not make is refused", () => {
  const id = taskId(LABELLED);
  assert.equal(parseTaskId(id), id);
  for (const text of ["", "github-", "slack-abc", `agent/${id}`, "cli-a/b", "cli--a"]) {
    rejects("invalid_task_id", () => parseTaskId(text));
  }
});

test("owner/name reads as a repository", () => {
  assert.deepEqual(parseRepository("octo-org/billing"), REPO);
  assert.deepEqual(parseRepository("a/.github"), { owner: "a", name: ".github" });
});

test("a repository GitHub would not accept is refused", () => {
  const bad = ["billing", "a/b/c", "/billing", "octo-org/", "-octo/billing", "octo-/billing", "oc--to/billing"];
  for (const text of [...bad, "octo/.", "octo/..", "octo/a b", `${"o".repeat(40)}/billing`, `o/${"n".repeat(101)}`]) {
    rejects("invalid_repository", () => parseRepository(text));
  }
});

test("createTask() checks a repository it did not parse", () => {
  rejects("invalid_repository", () =>
    createTask({ repository: { owner: "octo org", name: "billing" }, trigger: LABELLED }),
  );
});

test("the error is a CodingAgentError, and the guard rejects other errors", () => {
  assert.throws(() => parseTaskId("x"), CodingAgentError);
  assert.equal(isCodingAgentError(new Error("x")), false);
  assert.equal(isCodingAgentError(null), false);
});
