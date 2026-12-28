import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readLockEntries, resolveLockLogPath } from "../lib/worktree-locks.mjs";
import { claimTodo, finishTodo, getTodoClaimStatus, parseClaimArgs, releaseTodo } from "../todo-claim.mjs";
import { parseWriteRequestArgs, recordWriteRequest, registerWorktreeOwner } from "../worktree-write-request.mjs";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const TODO_CLAIM_SCRIPT = join(REPO_ROOT, "scripts/todo-claim.mjs");

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "todo-claim-test-"));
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

/** A lock log in which "session-a" owns the worktree `wt-a`, beside an unregistered folder `main`. */
function withRegisteredWorktree(fn) {
  withTempDir((dir) => {
    const logPath = join(dir, "locks.jsonl");
    const registered = join(dir, "wt-a");
    const unregistered = join(dir, "main");
    mkdirSync(registered);
    mkdirSync(unregistered);
    registerWorktreeOwner({ logPath, worktree: registered, branch: "feat/a", ownerSession: "session-a" });
    fn({ logPath, registered, unregistered });
  });
}

test("a write request for a worktree with no registered owner is denied", () => {
  withRegisteredWorktree(({ logPath, unregistered }) => {
    const result = recordWriteRequest({
      logPath,
      worktree: unregistered,
      requester: "session-b",
      writeLockPolicy: "owner-decides",
    });
    assert.equal(result.allowed, false);
    assert.equal(result.entry.status, "denied_unregistered");
  });
});

const WRITE_REQUEST_CASES = [
  {
    name: "the owning session may write to its own worktree under any policy",
    request: { requester: "session-a", writeLockPolicy: "deny-cross-write" },
    expected: { allowed: true, status: "allowed_owner" },
  },
  {
    name: "deny-cross-write refuses another session",
    request: { requester: "session-b", writeLockPolicy: "deny-cross-write" },
    expected: { allowed: false, status: "denied" },
  },
  {
    name: "owner-decides leaves another session's request pending until the owner answers",
    request: { requester: "session-b", writeLockPolicy: "owner-decides" },
    expected: { allowed: false, status: "pending_owner" },
  },
  {
    name: "owner-decides allows another session once the owner approves",
    request: { requester: "session-b", writeLockPolicy: "owner-decides", decision: "allow", approver: "owner" },
    expected: { allowed: true, status: "approved" },
  },
  {
    name: "owning-session-decides leaves another session's request pending until the owning session answers",
    request: { requester: "session-b", writeLockPolicy: "owning-session-decides" },
    expected: { allowed: false, status: "pending_owning_session" },
  },
  {
    name: "owning-session-decides allows another session once the owning session approves",
    request: {
      requester: "session-b",
      writeLockPolicy: "owning-session-decides",
      decision: "allow",
      approver: "session-a",
    },
    expected: { allowed: true, status: "approved" },
  },
];

for (const { name, request, expected } of WRITE_REQUEST_CASES) {
  test(name, () => {
    withRegisteredWorktree(({ logPath, registered }) => {
      const result = recordWriteRequest({ logPath, worktree: registered, ...request });
      assert.equal(result.allowed, expected.allowed);
      assert.equal(result.entry.status, expected.status);
    });
  });
}

test("every write request is appended to the lock log, whatever its answer", () => {
  withRegisteredWorktree(({ logPath, registered, unregistered }) => {
    recordWriteRequest({ logPath, worktree: unregistered, requester: "session-b", writeLockPolicy: "owner-decides" });
    recordWriteRequest({ logPath, worktree: registered, requester: "session-a", writeLockPolicy: "owner-decides" });
    recordWriteRequest({ logPath, worktree: registered, requester: "session-b", writeLockPolicy: "deny-cross-write" });

    const statuses = readLockEntries(logPath)
      .filter((entry) => entry.type === "write_request")
      .map((entry) => entry.status);
    assert.deepEqual(statuses, ["denied_unregistered", "allowed_owner", "denied"]);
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
  const dir = mkdtempSync(join(tmpdir(), "todo-claim-test-"));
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
