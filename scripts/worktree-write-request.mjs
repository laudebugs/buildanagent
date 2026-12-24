#!/usr/bin/env node
// Enforce and log cross-worktree write-lock permissions per project-policy.json.
//   node scripts/worktree-write-request.mjs --register --worktree <path> --owner <session> [--branch <name>] [--repo <dir>] [--log <path>]
//   node scripts/worktree-write-request.mjs --worktree <path> --requester <session> [--reason <text>] [--decision allow|deny] [--approver <id>] [--policy <path>] [--repo <dir>] [--log <path>]
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  appendLockEntry,
  getWorktreeOwner,
  loadWorktreePolicy,
  normalizeWorktreePath,
  readFlagValue,
  readLockEntries,
  resolveLockLogPath,
  resolveRepoRoot,
  withExclusiveFileLock,
} from "./lib/worktree-locks.mjs";

const ALLOWED_DECISIONS = new Set(["", "allow", "deny"]);

function lockFileFor(logPath) {
  return join(dirname(logPath), "todo-claim.lock");
}

export function registerWorktreeOwner({ logPath, worktree, branch = "", ownerSession }) {
  if (!ownerSession?.trim()) {
    throw new Error("--owner must be a non-empty session identifier");
  }
  const normalized = normalizeWorktreePath(worktree);
  return withExclusiveFileLock(lockFileFor(logPath), () => {
    const entry = {
      type: "register",
      worktree: normalized,
      branch,
      ownerSession: ownerSession.trim(),
      timestamp: new Date().toISOString(),
    };
    appendLockEntry(logPath, entry);
    return entry;
  });
}

function decideCrossWrite({ writeLockPolicy, ownerSession, requester, decision, approver }) {
  if (writeLockPolicy === "deny-cross-write") {
    return {
      allowed: false,
      status: "denied",
      detail: `Policy "deny-cross-write" blocks "${requester}" from writing to worktree owned by "${ownerSession}".`,
    };
  }
  const policyRule =
    writeLockPolicy === "owner-decides"
      ? { expectedApprover: "owner", pendingStatus: "pending_owner", label: "owner" }
      : writeLockPolicy === "owning-session-decides"
        ? {
            expectedApprover: ownerSession,
            pendingStatus: "pending_owning_session",
            label: `owning session "${ownerSession}"`,
          }
        : null;

  if (!policyRule) {
    throw new Error(`Unsupported writeLockPolicy: ${writeLockPolicy}`);
  }
  if (decision === "allow" && approver === policyRule.expectedApprover) {
    return {
      allowed: true,
      status: "approved",
      detail: `Approved by ${policyRule.label} for "${requester}".`,
    };
  }
  if (decision === "deny") {
    return {
      allowed: false,
      status: "denied",
      detail: `Denied by ${approver || policyRule.label} for "${requester}".`,
    };
  }
  return {
    allowed: false,
    status: policyRule.pendingStatus,
    detail: `Requires approval from ${policyRule.label} (--decision allow --approver "${policyRule.expectedApprover}").`,
  };
}

export function evaluateWriteRequest({
  logPath,
  worktree,
  requester,
  writeLockPolicy,
  reason = "",
  decision = "",
  approver = "",
}) {
  const trimmedRequester = typeof requester === "string" ? requester.trim() : "";
  if (!trimmedRequester) {
    throw new Error("--requester must be a non-empty session identifier");
  }
  if (!ALLOWED_DECISIONS.has(decision)) {
    throw new Error(`Invalid --decision "${decision}": expected "allow" or "deny"`);
  }

  const normalized = normalizeWorktreePath(worktree);
  return withExclusiveFileLock(lockFileFor(logPath), () => {
    const entries = readLockEntries(logPath);
    const ownerSession = getWorktreeOwner(entries, normalized);
    const timestamp = new Date().toISOString();

    if (!ownerSession) {
      const detail = `Worktree "${normalized}" has no registered owner (main is read-only; create sibling worktrees with scripts/worktree-new.sh).`;
      const entry = {
        type: "write_request",
        worktree: normalized,
        ownerSession: null,
        requester: trimmedRequester,
        policy: writeLockPolicy,
        status: "denied_unregistered",
        approver: null,
        reason,
        timestamp,
      };
      appendLockEntry(logPath, entry);
      return { allowed: false, detail, entry };
    }

    if (ownerSession === trimmedRequester) {
      const entry = {
        type: "write_request",
        worktree: normalized,
        ownerSession,
        requester: trimmedRequester,
        policy: writeLockPolicy,
        status: "allowed_owner",
        approver: null,
        reason,
        timestamp,
      };
      appendLockEntry(logPath, entry);
      return { allowed: true, detail: `Owner "${trimmedRequester}" may write directly.`, entry };
    }

    const outcome = decideCrossWrite({
      writeLockPolicy,
      ownerSession,
      requester: trimmedRequester,
      decision,
      approver: approver.trim(),
    });
    const entry = {
      type: "write_request",
      worktree: normalized,
      ownerSession,
      requester: trimmedRequester,
      policy: writeLockPolicy,
      status: outcome.status,
      approver: approver.trim() || null,
      reason,
      timestamp,
    };
    appendLockEntry(logPath, entry);
    return { allowed: outcome.allowed, detail: outcome.detail, entry };
  });
}

export function parseWriteRequestArgs(argv) {
  const opts = {
    register: false,
    repo: "",
    worktree: "",
    branch: "",
    owner: "",
    requester: "",
    reason: "",
    decision: "",
    approver: "",
    policy: "",
    log: "",
  };
  const valueFlags = {
    "--repo": "repo",
    "--worktree": "worktree",
    "--branch": "branch",
    "--owner": "owner",
    "--requester": "requester",
    "--reason": "reason",
    "--decision": "decision",
    "--approver": "approver",
    "--policy": "policy",
    "--log": "log",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--register") {
      opts.register = true;
      continue;
    }
    const key = valueFlags[arg];
    if (!key) {
      throw new Error(`Unknown flag: ${arg}`);
    }
    opts[key] = readFlagValue(argv, i, arg);
    i += 1;
  }
  return opts;
}

function main() {
  let opts;
  try {
    opts = parseWriteRequestArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`worktree-lock: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  if (!opts.worktree) {
    console.error("usage: worktree-write-request.mjs --worktree <path> (--register --owner <id> | --requester <id>)");
    process.exit(2);
  }

  try {
    const repoDir = opts.repo ? resolve(opts.repo) : resolveRepoRoot(process.cwd());
    const policy = loadWorktreePolicy(repoDir, opts.policy || undefined);
    const logPath = opts.log ? resolve(opts.log) : resolveLockLogPath(repoDir, policy.logPath);

    if (opts.register) {
      const entry = registerWorktreeOwner({
        logPath,
        worktree: opts.worktree,
        branch: opts.branch,
        ownerSession: opts.owner,
      });
      console.log(`worktree-lock: registered ${entry.worktree} -> ${entry.ownerSession}`);
      return;
    }

    const result = evaluateWriteRequest({
      logPath,
      worktree: opts.worktree,
      requester: opts.requester,
      writeLockPolicy: policy.writeLockPolicy,
      reason: opts.reason,
      decision: opts.decision,
      approver: opts.approver,
    });
    if (result.allowed) {
      console.log(`worktree-lock: ${result.entry.status} (${result.entry.requester} -> ${result.entry.worktree})`);
      return;
    }
    console.error(`worktree-lock: ${result.entry.status}: ${result.detail}`);
    process.exit(1);
  } catch (error) {
    console.error(`worktree-lock: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
