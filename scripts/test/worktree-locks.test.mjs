import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readLockEntries, resolveLockLogPath } from "../lib/worktree-locks.mjs";
import { claimTodo, finishTodo, getTodoClaimStatus, parseClaimArgs, releaseTodo } from "../todo-claim.mjs";
import { evaluateWriteRequest, parseWriteRequestArgs, registerWorktreeOwner } from "../worktree-write-request.mjs";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const TODO_CLAIM_SCRIPT = join(REPO_ROOT, "scripts/todo-claim.mjs");

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "scaffold-worktree-test-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function initTempTodoRepo(root) {
  execFileSync("git", ["init", "-q", "-b", "main", root]);
  execFileSync("git", ["-C", root, "config", "user.email", "test@example.com"]);
  execFileSync("git", ["-C", root, "config", "user.name", "Test"]);
  for (const state of ["ready", "ongoing", "done"]) {
    mkdirSync(join(root, "docs", "todos", state), { recursive: true });
  }
  writeFileSync(
    join(root, "docs", "todos", "ready", "T1-sample-task.md"),
    "# T1: Sample task\n\n| Field | Value |\n|---|---|\n| Status | `ready` |\n",
    "utf8",
  );
  execFileSync("git", ["-C", root, "add", "."]);
  execFileSync("git", ["-C", root, "commit", "-q", "-m", "chore: seed todo"]);
  return join(root, ".git", "worktree-locks.jsonl");
}

function runNodeAsync(scriptPath, args, env) {
  return new Promise((resolvePromise) => {
    const child = spawn("node", [scriptPath, ...args], { env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("close", (code) => resolvePromise({ code, stdout, stderr }));
  });
}

test("worktree write request enforces policy modes, denies unregistered worktrees, and logs every call", () => {
  withTempDir((dir) => {
    const logPath = join(dir, "locks.jsonl");
    const wt = join(dir, "wt-a");
    const unregistered = join(dir, "main");
    mkdirSync(wt);
    mkdirSync(unregistered);

    const unreg = evaluateWriteRequest({
      logPath,
      worktree: unregistered,
      requester: "session-b",
      writeLockPolicy: "owner-decides",
    });
    assert.equal(unreg.allowed, false);
    assert.equal(unreg.entry.status, "denied_unregistered");

    registerWorktreeOwner({ logPath, worktree: wt, branch: "feat/a", ownerSession: "session-a" });

    const cases = [
      {
        requester: "session-a",
        policy: "deny-cross-write",
        decision: "",
        approver: "",
        allowed: true,
        status: "allowed_owner",
      },
      {
        requester: "session-b",
        policy: "deny-cross-write",
        decision: "",
        approver: "",
        allowed: false,
        status: "denied",
      },
      {
        requester: "session-b",
        policy: "owner-decides",
        decision: "",
        approver: "",
        allowed: false,
        status: "pending_owner",
      },
      {
        requester: "session-b",
        policy: "owner-decides",
        decision: "allow",
        approver: "owner",
        allowed: true,
        status: "approved",
      },
      {
        requester: "session-b",
        policy: "owning-session-decides",
        decision: "",
        approver: "",
        allowed: false,
        status: "pending_owning_session",
      },
      {
        requester: "session-b",
        policy: "owning-session-decides",
        decision: "allow",
        approver: "session-a",
        allowed: true,
        status: "approved",
      },
    ];
    for (const row of cases) {
      const res = evaluateWriteRequest({
        logPath,
        worktree: wt,
        requester: row.requester,
        writeLockPolicy: row.policy,
        decision: row.decision,
        approver: row.approver,
      });
      assert.equal(res.allowed, row.allowed, `${row.policy}/${row.decision}`);
      assert.equal(res.entry.status, row.status, `${row.policy}/${row.decision}`);
    }

    const entries = readLockEntries(logPath);
    assert.equal(entries.length, 2 + cases.length);
  });
});

test("resolveLockLogPath rejects absolute paths and parent-directory escapes", () => {
  withTempDir((root) => {
    initTempTodoRepo(root);
    assert.throws(() => resolveLockLogPath(root, "/tmp/escape.jsonl"), /Invalid worktrees\.logPath/);
    assert.throws(() => resolveLockLogPath(root, ".git/../../.zshrc"), /Invalid worktrees\.logPath/);
    assert.match(resolveLockLogPath(root, ".git/worktree-locks.jsonl"), /worktree-locks\.jsonl$/);
  });
});

test("todo-claim supports claim -> finish with deterministic default session (no explicit --session)", () => {
  withTempDir((root) => {
    const logPath = initTempTodoRepo(root);
    const prevEnv = process.env.AGENT_SESSION_ID;
    delete process.env.AGENT_SESSION_ID;
    try {
      const claimed = claimTodo({ repoDir: root, todoId: "T1", logPath });
      assert.match(claimed.toPath, /ongoing\/T1-sample-task\.md$/);
      assert.match(readFileSync(claimed.toPath, "utf8"), /\| Status \| `ongoing` \|/);

      const finished = finishTodo({ repoDir: root, todoId: "T1", logPath });
      assert.match(finished.toPath, /done\/T1-sample-task\.md$/);
      assert.match(readFileSync(finished.toPath, "utf8"), /\| Status \| `done` \|/);
      assert.equal(getTodoClaimStatus({ repoDir: root, todoId: "T1", logPath }).holder, null);
    } finally {
      if (prevEnv !== undefined) {
        process.env.AGENT_SESSION_ID = prevEnv;
      }
    }
  });
});

test("a claim on a todo whose Status row has extra words fails and leaves the file in ready/", () => {
  withTempDir((root) => {
    const logPath = initTempTodoRepo(root);
    const readyPath = join(root, "docs", "todos", "ready", "T1-sample-task.md");
    const blockedTodo = "# T1: Sample task\n\n| Field | Value |\n|---|---|\n| Status | ready (blocked) |\n";
    writeFileSync(readyPath, blockedTodo, "utf8");

    assert.throws(
      () => claimTodo({ repoDir: root, todoId: "T1", sessionId: "session-a", logPath }),
      /has no Status row that reads ready, ongoing or done/,
    );
    assert.equal(readFileSync(readyPath, "utf8"), blockedTodo);
    assert.equal(existsSync(join(root, "docs", "todos", "ongoing", "T1-sample-task.md")), false);
    assert.deepEqual(readLockEntries(logPath), []);
  });
});

test("releasing a claim moves the todo back to ready/, and another session can then claim it", () => {
  withTempDir((root) => {
    const logPath = initTempTodoRepo(root);
    claimTodo({ repoDir: root, todoId: "T1", sessionId: "session-a", logPath });

    const released = releaseTodo({ repoDir: root, todoId: "T1", sessionId: "session-a", logPath });

    assert.match(released.toPath, /ready\/T1-sample-task\.md$/);
    assert.match(readFileSync(released.toPath, "utf8"), /\| Status \| `ready` \|/);
    assert.equal(getTodoClaimStatus({ repoDir: root, todoId: "T1", logPath }).holder, null);
    const reclaimed = claimTodo({ repoDir: root, todoId: "T1", sessionId: "session-b", logPath });
    assert.equal(reclaimed.entry.holder, "session-b");
  });
});

test("only the holder releases a claim, and the refusal says how to release for another session", () => {
  withTempDir((root) => {
    const logPath = initTempTodoRepo(root);
    claimTodo({ repoDir: root, todoId: "T1", sessionId: "session-a", logPath });

    assert.throws(
      () => releaseTodo({ repoDir: root, todoId: "T1", sessionId: "session-b", logPath }),
      /held by "session-a", not "session-b"; pass --session "session-a"/,
    );
    assert.equal(getTodoClaimStatus({ repoDir: root, todoId: "T1", logPath }).holder, "session-a");
  });
});

test("a claim whose worktree is gone is released in the lock log alone, leaving the ready/ file as it is", () => {
  withTempDir((root) => {
    const logPath = initTempTodoRepo(root);
    const readyPath = join(root, "docs", "todos", "ready", "T1-sample-task.md");
    const before = readFileSync(readyPath, "utf8");
    // What a claim made in another worktree leaves behind once that worktree is deleted: an entry and no moved file.
    writeFileSync(logPath, `${JSON.stringify({ type: "todo_claim", todoId: "T1", holder: "session-gone" })}\n`);

    const released = releaseTodo({ repoDir: root, todoId: "T1", sessionId: "session-gone", logPath });

    assert.equal(released.toPath, null);
    assert.equal(readFileSync(readyPath, "utf8"), before);
    assert.equal(getTodoClaimStatus({ repoDir: root, todoId: "T1", logPath }).holder, null);
  });
});

test("releasing a todo that nobody claimed fails", () => {
  withTempDir((root) => {
    const logPath = initTempTodoRepo(root);
    assert.throws(
      () => releaseTodo({ repoDir: root, todoId: "T1", sessionId: "session-a", logPath }),
      /has no claim to release/,
    );
  });
});

test("todo-claim detects ongoing todo claimed on another git branch", () => {
  withTempDir((root) => {
    const logPath = initTempTodoRepo(root);
    // A branch with no ongoing/ folder at all sorts before the claiming branch, so the scan must step over it.
    execFileSync("git", ["-C", root, "branch", "docs/untouched"]);
    execFileSync("git", ["-C", root, "checkout", "-q", "-b", "feat/other-claim"]);
    execFileSync("git", [
      "-C",
      root,
      "mv",
      "docs/todos/ready/T1-sample-task.md",
      "docs/todos/ongoing/T1-sample-task.md",
    ]);
    execFileSync("git", ["-C", root, "commit", "-q", "-m", "chore: claim T1 on branch"]);
    execFileSync("git", ["-C", root, "checkout", "-q", "main"]);

    assert.throws(
      () => claimTodo({ repoDir: root, todoId: "T1", sessionId: "session-b", logPath }),
      /ongoing on branch "feat\/other-claim"/,
    );
  });
});

test("concurrent racing processes claiming T1 serialize cleanly and loser names winner", async () => {
  const dir = mkdtempSync(join(tmpdir(), "scaffold-worktree-test-"));
  try {
    const logPath = initTempTodoRepo(dir);
    const cleanEnv = { PATH: process.env.PATH || "", HOME: process.env.HOME || "", USER: "tester" };
    const [resA, resB] = await Promise.all([
      runNodeAsync(
        TODO_CLAIM_SCRIPT,
        ["claim", "T1", "--repo", dir, "--log", logPath, "--session", "session-a"],
        cleanEnv,
      ),
      runNodeAsync(
        TODO_CLAIM_SCRIPT,
        ["claim", "T1", "--repo", dir, "--log", logPath, "--session", "session-b"],
        cleanEnv,
      ),
    ]);
    const results = [resA, resB];
    const winners = results.filter((r) => r.code === 0);
    const losers = results.filter((r) => r.code === 1);
    assert.equal(winners.length, 1, `expected 1 winner, got ${JSON.stringify(results)}`);
    assert.equal(losers.length, 1, `expected 1 loser, got ${JSON.stringify(results)}`);
    const winnerName = winners[0].stdout.includes("session-a") ? "session-a" : "session-b";
    assert.match(losers[0].stderr, new RegExp(`already claimed by "${winnerName}"`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI arg parsers reject unknown flags and missing flag values in-process", () => {
  assert.throws(() => parseWriteRequestArgs(["--bogus"]), /Unknown flag/);
  assert.throws(() => parseWriteRequestArgs(["--worktree"]), /requires a value/);
  assert.throws(() => parseClaimArgs(["claim", "T1", "--bogus"]), /Unknown flag/);
  assert.throws(() => parseClaimArgs(["claim", "T1", "--session"]), /requires a value/);
});
