// The lock log that every worktree of a repository shares, and the file lock that guards it. Zero dependencies.
// The log is a JSON Lines file in the git common directory. Each line is one event: a worktree's owner being
// registered, a todo being claimed or released, or a request to write to another session's worktree.
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

const STALE_LOCK_MS = 15_000;
const LOCK_WAIT_STEP_MS = 10;
const LOCK_MAX_WAIT_MS = 2_000;
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

export const DEFAULT_WRITE_LOCK_POLICY = "owner-decides";
export const DEFAULT_LOCK_LOG_PATH = ".git/worktree-locks.jsonl";

function sleepSyncMs(ms) {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
}

/** The path as git and the log compare it: absolute, with symlinks resolved when the path exists. */
export function normalizeWorktreePath(pathInput) {
  const abs = resolve(pathInput);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

/** The top folder of the worktree that holds `startDir`, or `startDir` itself outside a git repository. */
export function resolveRepoRoot(startDir = process.cwd()) {
  try {
    const out = execFileSync("git", ["-C", resolve(startDir), "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
    }).trim();
    return out || resolve(startDir);
  } catch {
    return resolve(startDir);
  }
}

/** The checked-out branch's name. Git answers "HEAD" for a detached checkout; "detached" means git itself failed. */
export function resolveCurrentBranch(repoDir) {
  try {
    return execFileSync("git", ["-C", resolve(repoDir), "rev-parse", "--abbrev-ref", "HEAD"], {
      encoding: "utf8",
    }).trim();
  } catch {
    return "detached";
  }
}

/** The git directory all of a repository's worktrees share, as an absolute path. */
export function resolveGitCommonDir(repoDir) {
  const out = execFileSync("git", ["-C", resolve(repoDir), "rev-parse", "--git-common-dir"], {
    encoding: "utf8",
  }).trim();
  return isAbsolute(out) ? out : resolve(repoDir, out);
}

/**
 * A policy's log path is written from the git common directory. A leading ".git/" names that directory too, so that
 * the default reads naturally in a normal clone, and is dropped.
 */
function pathInsideCommonDir(policyLogPath) {
  return policyLogPath.startsWith(".git/") ? policyLogPath.slice(".git/".length) : policyLogPath;
}

/** Whether a policy's log path is relative and free of empty, "." and ".." segments, so it cannot leave the git common directory. */
export function isSafeLockLogRelativePath(policyLogPath) {
  if (typeof policyLogPath !== "string" || !policyLogPath.trim()) {
    return false;
  }
  if (isAbsolute(policyLogPath) || policyLogPath.includes("\0") || policyLogPath.includes("\\")) {
    return false;
  }
  const segments = pathInsideCommonDir(policyLogPath).split("/");
  return segments.every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
}

/** The lock log's absolute path for a policy's `logPath`. Throws when the path would leave the git common directory. */
export function resolveLockLogPath(repoDir, policyLogPath = DEFAULT_LOCK_LOG_PATH) {
  if (!isSafeLockLogRelativePath(policyLogPath)) {
    throw new Error(
      `Invalid worktrees.logPath "${policyLogPath}": must be a relative path inside the git common directory`,
    );
  }
  const commonDir = resolve(resolveGitCommonDir(repoDir));
  const resolved = resolve(commonDir, pathInsideCommonDir(policyLogPath));
  const rel = relative(commonDir, resolved);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`worktrees.logPath "${policyLogPath}" escapes git common directory`);
  }
  return resolved;
}

/**
 * The `worktrees` settings of the repository's project-policy.json: who may approve a write to another session's
 * worktree, and where the lock log is. A repository without the file gets the defaults; a policy file named with
 * `policyPathOverride` must exist.
 */
export function loadWorktreePolicy(repoDir, policyPathOverride) {
  const policyPath = policyPathOverride ? resolve(policyPathOverride) : join(resolve(repoDir), "project-policy.json");
  if (!existsSync(policyPath)) {
    if (policyPathOverride) {
      throw new Error(`Policy file not found: ${policyPath}`);
    }
    return {
      writeLockPolicy: DEFAULT_WRITE_LOCK_POLICY,
      logPath: DEFAULT_LOCK_LOG_PATH,
    };
  }
  const parsed = JSON.parse(readFileSync(policyPath, "utf8"));
  return {
    writeLockPolicy: parsed?.worktrees?.writeLockPolicy || DEFAULT_WRITE_LOCK_POLICY,
    logPath: parsed?.worktrees?.logPath || DEFAULT_LOCK_LOG_PATH,
  };
}

/** Every entry of the lock log, oldest first; an absent log is empty. */
export function readLockEntries(logPath) {
  if (!existsSync(logPath)) {
    return [];
  }
  const entries = [];
  const raw = readFileSync(logPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        entries.push(parsed);
      }
    } catch {
      // Ignore malformed JSONL lines while preserving prior valid audit history.
    }
  }
  return entries;
}

/** Adds one entry to the end of the lock log. Call it only while holding the log's lock (`withExclusiveFileLock`). */
export function appendLockEntry(logPath, entry) {
  mkdirSync(dirname(logPath), { recursive: true });
  appendFileSync(logPath, `${JSON.stringify(entry)}\n`, "utf8");
}

/** The session most recently registered as the worktree's owner, or null when none was. */
export function getWorktreeOwner(entries, worktreePath) {
  const target = normalizeWorktreePath(worktreePath);
  let owner = null;
  for (const entry of entries) {
    if (
      entry.type === "register" &&
      typeof entry.worktree === "string" &&
      entry.worktree.length > 0 &&
      normalizeWorktreePath(entry.worktree) === target
    ) {
      owner = typeof entry.ownerSession === "string" ? entry.ownerSession : null;
    }
  }
  return owner;
}

/** The claims not yet released, keyed by todo ID; each value is the claim's log entry. */
export function getActiveTodoClaims(entries) {
  const claims = new Map();
  for (const entry of entries) {
    if (entry.type === "todo_claim" && typeof entry.todoId === "string") {
      claims.set(entry.todoId, entry);
    } else if (entry.type === "todo_release" && typeof entry.todoId === "string") {
      claims.delete(entry.todoId);
    }
  }
  return claims;
}

/**
 * Removes the lock file when its holder has had it for longer than STALE_LOCK_MS, which means the holder died.
 * Returns whether the caller should try to take the lock again at once: true when the lock was stale or is already
 * gone, false when a live holder still has it and the caller must wait.
 */
function removeLockIfStale(lockFilePath) {
  let stats;
  try {
    stats = lstatSync(lockFilePath);
  } catch (error) {
    // ENOENT means the holder already released the lock between openSync and lstatSync.
    if (error?.code === "ENOENT") {
      return true;
    }
    throw error;
  }
  if (Date.now() - stats.mtimeMs <= STALE_LOCK_MS) {
    return false;
  }
  // Re-check inode just before unlinking to minimize stale-lock TOCTOU races.
  try {
    const current = lstatSync(lockFilePath);
    if (current.ino === stats.ino) {
      unlinkSync(lockFilePath);
    }
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw error;
    }
  }
  return true;
}

/**
 * The file that guards a lock log. Every script that reads the log and then appends to it holds this lock for both
 * steps. The name dates from when only todo claims used it.
 */
export function lockFileFor(logPath) {
  return join(dirname(logPath), "todo-claim.lock");
}

/**
 * Runs `fn` while holding the lock file and returns its result. Waits up to LOCK_MAX_WAIT_MS for another holder,
 * then throws "Lock busy".
 */
export function withExclusiveFileLock(lockFilePath, fn) {
  mkdirSync(dirname(lockFilePath), { recursive: true });
  const deadline = Date.now() + LOCK_MAX_WAIT_MS;
  let fd = null;
  let ownedIno = null;

  while (fd === null) {
    try {
      fd = openSync(lockFilePath, "wx");
    } catch (error) {
      if (error?.code !== "EEXIST") {
        throw error;
      }
      if (removeLockIfStale(lockFilePath)) {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Lock busy: ${lockFilePath} remained held for >${LOCK_MAX_WAIT_MS}ms`);
      }
      sleepSyncMs(LOCK_WAIT_STEP_MS);
    }
  }

  try {
    writeFileSync(fd, `${process.pid}\n`, "utf8");
    ownedIno = fstatSync(fd).ino;
  } catch (error) {
    // The lock file exists but this call never ran fn, so give the lock up now; left behind, it would block every
    // caller until it went stale.
    closeSync(fd);
    unlinkSync(lockFilePath);
    throw error;
  }

  try {
    return fn();
  } finally {
    try {
      const current = lstatSync(lockFilePath);
      if (current.ino === ownedIno) {
        unlinkSync(lockFilePath);
      }
    } catch {
      // Lock file already gone or replaced after timeout.
    }
    try {
      closeSync(fd);
    } catch {
      // Ignore close error on teardown.
    }
  }
}
