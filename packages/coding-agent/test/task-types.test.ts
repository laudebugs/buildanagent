// Type tests: each `@ts-expect-error` line makes `pnpm typecheck` fail if the rule it marks stops holding.
import assert from "node:assert/strict";
import {
  type AgentBranch,
  createTask,
  TASK_STATUSES,
  type Task,
  type TaskId,
  type TaskStatus,
  type TaskTrigger,
  taskId,
} from "@buildanagent/coding-agent";
import { test } from "vitest";

const TRIGGER: TaskTrigger = { kind: "cli", requestId: "r1" };
const TASK = createTask({ repository: { owner: "octo-org", name: "billing" }, trigger: TRIGGER });

test("a plain string is not a task id", () => {
  // @ts-expect-error only taskId() and parseTaskId() make a TaskId
  const id: TaskId = "cli-r1";
  assert.equal(id, taskId(TRIGGER));
});

test("a task id is still a string", () => {
  const text: string = TASK.id;
  assert.equal(text, "cli-r1");
});

test("a branch must start with agent/ and end in a task id", () => {
  // @ts-expect-error the agent never writes to another branch
  const main: AgentBranch = "main";
  // @ts-expect-error a branch's suffix must be a TaskId, not any string
  const loose: AgentBranch = "agent/anything";
  const branch: AgentBranch = `agent/${TASK.id}`;
  assert.deepEqual([main, loose, branch], ["main", "agent/anything", TASK.branch]);
});

test("TASK_STATUSES lists exactly the statuses of TaskStatus", () => {
  // The assignment fails to compile if the union gains or loses a status that this record doesn't match.
  const all: Record<TaskStatus, true> = {
    queued: true,
    running: true,
    waiting: true,
    delivered: true,
    merged: true,
    closed: true,
    failed: true,
  };
  assert.deepEqual([...TASK_STATUSES].sort(), Object.keys(all).sort());
});

test("a status outside the union fails to compile", () => {
  // @ts-expect-error a task has no "done" status: it is merged, closed or failed
  const status: TaskStatus = "done";
  assert.equal(TASK_STATUSES.includes(status), false);
});

test("each trigger kind requires its own fields", () => {
  const triggers: TaskTrigger[] = [
    // @ts-expect-error a command's trigger needs its request id
    { kind: "cli" },
    // @ts-expect-error a webhook's trigger needs its delivery id, event and issue
    { kind: "github", deliveryId: "d1" },
    // @ts-expect-error a webhook starts a task on a label or a comment only
    { kind: "github", deliveryId: "d1", event: "push", issue: 1 },
    // @ts-expect-error a command has no delivery id
    { kind: "cli", deliveryId: "d1" },
  ];
  assert.equal(triggers.length, 4);
});

test("a task's fields are read-only", () => {
  const task: Task = { ...TASK };
  // @ts-expect-error a status change makes a new task value
  task.status = "running";
  assert.equal(task.status, "running");
});
