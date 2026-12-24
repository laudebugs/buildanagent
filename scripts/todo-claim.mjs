#!/usr/bin/env node
// Claims a todo for one session, checked against folder state, the other git worktrees and branches, and a lock log
// that every worktree of the repository shares.
//   node scripts/todo-claim.mjs <status|claim|finish|release> <todo-id> [--session <id>] [--repo <dir>] [--branch <name>] [--log <path>]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFlags } from "./lib/cli-flags.mjs";
import { STATES } from "./lib/todo-plans.mjs";
import {
  appendLockEntry,
  getActiveTodoClaims,
  getWorktreeOwner,
  loadWorktreePolicy,
  lockFileFor,
  normalizeWorktreePath,
  readLockEntries,
  resolveCurrentBranch,
  resolveLockLogPath,
  resolveRepoRoot,
  withExclusiveFileLock,
} from "./lib/worktree-locks.mjs";

/** The Status row of a todo's field table, such as "| Status | `ready` |". Group 2 is the status; groups 1 and 3 are the text around it. */
const STATUS_ROW_RE = /^(\|\s*Status\s*\|\s*)`?(ready|ongoing|done)`?(\s*\|[ \t]*)$/im;

/** The todo's file in one worktree, with the state folder it is in, or null when no folder holds it. */
function findTodoInRepo(repoDir, todoId) {
  for (const state of STATES) {
    const folder = join(repoDir, "docs", "todos", state);
    if (!existsSync(folder)) {
      continue;
    }
    const prefix = `${todoId}-`;
    const match = readdirSync(folder).find(
      (name) => name.endsWith(".md") && (name === `${todoId}.md` || name.startsWith(prefix)),
    );
    if (match) {
      return { state, fileName: match, filePath: join(folder, match) };
    }
  }
  return null;
}

function listLinkedWorktreePaths(repoDir) {
  const out = execFileSync("git", ["-C", repoDir, "worktree", "list", "--porcelain"], {
    encoding: "utf8",
  });
  return out
    .split(/\r?\n/)
    .filter((line) => line.startsWith("worktree "))
    .map((line) => normalizeWorktreePath(line.slice("worktree ".length).trim()));
}

/** Another worktree of this repository whose ongoing/ holds the todo, or null. */
function findOtherWorktreeClaim(repoDir, todoId) {
  const current = normalizeWorktreePath(repoDir);
  for (const wt of listLinkedWorktreePaths(repoDir)) {
    if (wt === current) {
      continue;
    }
    const found = findTodoInRepo(wt, todoId);
    if (found && found.state === "ongoing") {
      return { worktree: wt, fileName: found.fileName };
    }
  }
  return null;
}

/**
 * The first branch other than main and the current one whose docs/todos/ongoing/ holds the todo, or null. Most
 * branches share one ongoing/ tree, so each distinct tree is listed once: two git calls plus one per distinct tree,
 * where one call per branch took seconds in a repository with a few hundred branches.
 */
function findOtherBranchClaim(repoDir, todoId) {
  const currentBranch = resolveCurrentBranch(repoDir);
  const refsRaw = execFileSync(
    "git",
    ["-C", repoDir, "for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes/origin"],
    { encoding: "utf8" },
  );
  // "origin" is how git shortens refs/remotes/origin/HEAD.
  const skip = new Set(["main", "origin", "origin/main", "origin/HEAD", currentBranch, `origin/${currentBranch}`]);
  const refs = refsRaw.split(/\r?\n/).filter((ref) => ref && !skip.has(ref));
  if (refs.length === 0) {
    return null;
  }
  // One line per ref, in order: the id of its ongoing/ tree, or "<ref>:docs/todos/ongoing missing".
  const treeIds = execFileSync("git", ["-C", repoDir, "cat-file", "--batch-check=%(objectname)"], {
    encoding: "utf8",
    input: `${refs.map((ref) => `${ref}:docs/todos/ongoing`).join("\n")}\n`,
  })
    .trimEnd()
    .split(/\r?\n/);
  const fileNameByTree = new Map();
  for (const [index, ref] of refs.entries()) {
    const treeId = treeIds[index];
    if (!/^[0-9a-f]+$/.test(treeId)) {
      continue;
    }
    if (!fileNameByTree.has(treeId)) {
      const names = execFileSync("git", ["-C", repoDir, "ls-tree", "--name-only", treeId], { encoding: "utf8" });
      const hit = names.split(/\r?\n/).find((name) => name === `${todoId}.md` || name.startsWith(`${todoId}-`));
      fileNameByTree.set(treeId, hit ?? null);
    }
    const fileName = fileNameByTree.get(treeId);
    if (fileName !== null) {
      return { branch: ref, filePath: `docs/todos/ongoing/${fileName}` };
    }
  }
  return null;
}

function updateTodoStatusField(filePath, nextStatus) {
  const content = readFileSync(filePath, "utf8");
  if (!STATUS_ROW_RE.test(content)) {
    // Moving the file without its Status would leave the two out of step, which check-todos.mjs rejects.
    throw new Error(`${filePath} has no Status row that reads ready, ongoing or done, so its status cannot be updated`);
  }
  const updated = content.replace(STATUS_ROW_RE, `$1\`${nextStatus}\`$3`);
  writeFileSync(filePath, updated, "utf8");
}

/** The session to act as when --session is absent: AGENT_SESSION_ID, else the worktree's registered owner, else "<user>@<branch>". */
function resolveDefaultSession(repoDir, entries) {
  if (process.env.AGENT_SESSION_ID?.trim()) {
    return process.env.AGENT_SESSION_ID.trim();
  }
  const registered = getWorktreeOwner(entries, repoDir);
  if (registered) {
    return registered;
  }
  return `${process.env.USER || "agent"}@${resolveCurrentBranch(repoDir)}`;
}

/** The session a claim, finish or release acts as: `sessionId` when given, else the default session. */
function resolveHolder(resolvedRepo, sessionId, logPath) {
  const holder =
    sessionId !== undefined ? sessionId.trim() : resolveDefaultSession(resolvedRepo, readLockEntries(logPath));
  if (!holder) {
    throw new Error("--session must be a non-empty identifier");
  }
  return holder;
}

/**
 * Where the todo stands: its folder in this worktree, and who else holds it according to the lock log, the other
 * worktrees and the other branches. `branchClaim` is a branch scan made earlier (`scanBranchesForClaim`); when it is
 * left out, the scan runs here, unless `skipBranchScan` is set.
 *
 * `holder` is a label for people, not always a session: the claiming session's id when the lock log has a claim,
 * else "worktree:<path>" or "branch:<name>" for a claim seen only in a folder, else null.
 */
export function getTodoClaimStatus({ repoDir, todoId, logPath, skipBranchScan = false, branchClaim }) {
  const resolvedRepo = resolve(repoDir);
  const local = findTodoInRepo(resolvedRepo, todoId);
  const entries = readLockEntries(logPath);
  const activeClaim = getActiveTodoClaims(entries).get(todoId) || null;
  const otherWorktree = findOtherWorktreeClaim(resolvedRepo, todoId);
  let otherBranch = null;
  if (!otherWorktree) {
    if (branchClaim !== undefined) {
      otherBranch = branchClaim;
    } else if (!skipBranchScan) {
      otherBranch = findOtherBranchClaim(resolvedRepo, todoId);
    }
  }
  const holder =
    activeClaim?.holder ||
    (otherWorktree ? `worktree:${otherWorktree.worktree}` : null) ||
    (otherBranch ? `branch:${otherBranch.branch}` : null);
  return {
    todoId,
    state: local ? local.state : "missing",
    fileName: local ? local.fileName : null,
    holder,
    activeClaim,
    otherWorktree,
    otherBranch,
  };
}

/**
 * Moves the todo file to its next state folder, sets its Status and records `entry` in the lock log. If the Status
 * or the log cannot be written, the file goes back where it was with its old content.
 */
function transitionTodoFile({ fromPath, toPath, nextStatus, logPath, entry }) {
  const originalContent = readFileSync(fromPath, "utf8");
  mkdirSync(dirname(toPath), { recursive: true });
  renameSync(fromPath, toPath);
  try {
    updateTodoStatusField(toPath, nextStatus);
    appendLockEntry(logPath, entry);
  } catch (error) {
    // Roll the move back as far as possible, then report the failure that caused it.
    try {
      writeFileSync(toPath, originalContent, "utf8");
      renameSync(toPath, fromPath);
    } catch {
      // The rollback failed too. The first error says what went wrong, so that is the one to throw.
    }
    throw error;
  }
}

/**
 * Claims a ready todo for a session: moves its file to ongoing/, sets its Status and records the claim in the lock
 * log. Throws when another session, worktree or branch already holds the todo, or when it is not in ready/.
 */
export function claimTodo({ repoDir, todoId, sessionId, logPath, branch }) {
  const resolvedRepo = resolve(repoDir);
  // The lock guards the lock log, and other claimants wait at most two seconds for it. The branch scan reads only
  // git refs, which the lock does not guard, so it runs before the lock is taken.
  const branchClaim = findOtherBranchClaim(resolvedRepo, todoId);
  return withExclusiveFileLock(lockFileFor(logPath), () => {
    const holder = resolveHolder(resolvedRepo, sessionId, logPath);

    const status = getTodoClaimStatus({ repoDir: resolvedRepo, todoId, logPath, branchClaim });
    if (status.state === "missing") {
      throw new Error(`Todo "${todoId}" not found under docs/todos/{ready,ongoing,done}`);
    }
    if (status.activeClaim && status.activeClaim.holder !== holder) {
      throw new Error(
        `Todo "${todoId}" is already claimed by "${status.activeClaim.holder}" (${status.activeClaim.worktree})`,
      );
    }
    if (status.otherWorktree) {
      throw new Error(`Todo "${todoId}" is already ongoing in worktree ${status.otherWorktree.worktree}`);
    }
    if (status.otherBranch) {
      throw new Error(`Todo "${todoId}" is already ongoing on branch "${status.otherBranch.branch}"`);
    }
    if (status.state !== "ready") {
      throw new Error(`Todo "${todoId}" is in "${status.state}/", not "ready/"`);
    }

    const fromPath = join(resolvedRepo, "docs", "todos", "ready", status.fileName);
    const toPath = join(resolvedRepo, "docs", "todos", "ongoing", status.fileName);
    const entry = {
      type: "todo_claim",
      todoId,
      holder,
      branch: branch || resolveCurrentBranch(resolvedRepo),
      worktree: normalizeWorktreePath(resolvedRepo),
      timestamp: new Date().toISOString(),
    };
    transitionTodoFile({ fromPath, toPath, nextStatus: "ongoing", logPath, entry });
    return { fromPath, toPath, entry };
  });
}

/** Finishes a todo the session holds: moves its file ongoing/ -> done/, sets its Status and ends the claim in the lock log. */
export function finishTodo({ repoDir, todoId, sessionId, logPath }) {
  const resolvedRepo = resolve(repoDir);
  return withExclusiveFileLock(lockFileFor(logPath), () => {
    const holder = resolveHolder(resolvedRepo, sessionId, logPath);

    const status = getTodoClaimStatus({
      repoDir: resolvedRepo,
      todoId,
      logPath,
      skipBranchScan: true,
    });
    if (status.state !== "ongoing") {
      throw new Error(`Todo "${todoId}" must be in "ongoing/" to finish (currently "${status.state}")`);
    }
    if (status.activeClaim && status.activeClaim.holder !== holder) {
      throw new Error(`Todo "${todoId}" is held by "${status.activeClaim.holder}", not "${holder}"`);
    }

    const fromPath = join(resolvedRepo, "docs", "todos", "ongoing", status.fileName);
    const toPath = join(resolvedRepo, "docs", "todos", "done", status.fileName);
    const entry = {
      type: "todo_release",
      todoId,
      holder,
      worktree: normalizeWorktreePath(resolvedRepo),
      timestamp: new Date().toISOString(),
    };
    transitionTodoFile({ fromPath, toPath, nextStatus: "done", logPath, entry });
    return { fromPath, toPath, entry };
  });
}

/**
 * Gives an abandoned claim back, so another session can claim the todo. A todo in this worktree's ongoing/ moves
 * back to ready/. A todo that is already in ready/ here, because the claim was made in a worktree that is gone, only
 * has its claim ended in the lock log. Like finish, only the claim's holder may release it; pass the holder's id as
 * `sessionId` to release for a session that no longer runs.
 */
export function releaseTodo({ repoDir, todoId, sessionId, logPath }) {
  const resolvedRepo = resolve(repoDir);
  return withExclusiveFileLock(lockFileFor(logPath), () => {
    const holder = resolveHolder(resolvedRepo, sessionId, logPath);

    const status = getTodoClaimStatus({
      repoDir: resolvedRepo,
      todoId,
      logPath,
      skipBranchScan: true,
    });
    if (status.activeClaim && status.activeClaim.holder !== holder) {
      throw new Error(
        `Todo "${todoId}" is held by "${status.activeClaim.holder}", not "${holder}"; pass --session "${status.activeClaim.holder}" to release it for that session`,
      );
    }
    const entry = {
      type: "todo_release",
      todoId,
      holder,
      worktree: normalizeWorktreePath(resolvedRepo),
      timestamp: new Date().toISOString(),
    };
    if (status.state === "ongoing") {
      const fromPath = join(resolvedRepo, "docs", "todos", "ongoing", status.fileName);
      const toPath = join(resolvedRepo, "docs", "todos", "ready", status.fileName);
      transitionTodoFile({ fromPath, toPath, nextStatus: "ready", logPath, entry });
      return { fromPath, toPath, entry };
    }
    if (status.state === "ready" && status.activeClaim) {
      appendLockEntry(logPath, entry);
      return { fromPath: null, toPath: null, entry };
    }
    throw new Error(
      `Todo "${todoId}" has no claim to release (it is in "${status.state}/" with no claim in the lock log)`,
    );
  });
}

/** The action, todo ID and flags of a todo-claim command line. Throws on an unknown flag or a flag without its value. */
export function parseClaimArgs(argv) {
  const [action, todoId, ...flags] = argv;
  const valueFlags = {
    "--session": "session",
    "--repo": "repo",
    "--log": "log",
    "--branch": "branch",
  };
  return {
    action: action || "",
    todoId: todoId || "",
    session: undefined,
    repo: "",
    log: "",
    branch: "",
    ...parseFlags(flags, valueFlags),
  };
}

function main() {
  const startMs = Date.now();
  let opts;
  try {
    opts = parseClaimArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`todo-claim: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  if (!["status", "claim", "finish", "release"].includes(opts.action) || !opts.todoId) {
    console.error(
      "usage: todo-claim.mjs <status|claim|finish|release> <todo-id> [--session <id>] [--repo <dir>] [--branch <name>] [--log <path>]",
    );
    process.exit(2);
  }

  try {
    const repoDir = opts.repo ? resolve(opts.repo) : resolveRepoRoot(process.cwd());
    const policy = loadWorktreePolicy(repoDir);
    const logPath = opts.log ? resolve(opts.log) : resolveLockLogPath(repoDir, policy.logPath);

    if (opts.action === "status") {
      const status = getTodoClaimStatus({ repoDir, todoId: opts.todoId, logPath });
      const holderInfo = status.holder ? ` holder=${status.holder}` : " unclaimed";
      console.log(`todo-claim: ${opts.todoId} state=${status.state}${holderInfo} (${Date.now() - startMs}ms)`);
      return;
    }
    if (opts.action === "claim") {
      const res = claimTodo({
        repoDir,
        todoId: opts.todoId,
        sessionId: opts.session,
        logPath,
        branch: opts.branch,
      });
      console.log(`todo-claim: claimed ${opts.todoId} by ${res.entry.holder} (${Date.now() - startMs}ms)`);
      return;
    }
    if (opts.action === "release") {
      const res = releaseTodo({
        repoDir,
        todoId: opts.todoId,
        sessionId: opts.session,
        logPath,
      });
      console.log(`todo-claim: released ${opts.todoId} by ${res.entry.holder} (${Date.now() - startMs}ms)`);
      return;
    }
    const res = finishTodo({
      repoDir,
      todoId: opts.todoId,
      sessionId: opts.session,
      logPath,
    });
    console.log(`todo-claim: finished ${opts.todoId} by ${res.entry.holder} (${Date.now() - startMs}ms)`);
  } catch (error) {
    console.error(`todo-claim: ${error instanceof Error ? error.message : String(error)} (${Date.now() - startMs}ms)`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
