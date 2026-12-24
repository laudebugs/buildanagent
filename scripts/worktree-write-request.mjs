#!/usr/bin/env node
// Records who owns each worktree and every request by one session to write to another session's worktree, and
// answers each request from the `worktrees.writeLockPolicy` of project-policy.json.
//   node scripts/worktree-write-request.mjs --register --worktree <path> --owner <session> [--branch <name>] [--repo <dir>] [--log <path>]
//   node scripts/worktree-write-request.mjs --worktree <path> --requester <session> [--reason <text>] [--decision allow|deny] [--approver <id>] [--policy <path>] [--repo <dir>] [--log <path>]
// This is an audit log for sessions that cooperate, not access control: the requester, the decision and the approver
// are whatever the caller passes, and nothing stops a session that never asks. A request exits 0 when it is allowed
// and 1 when it is denied or still needs approval.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFlags } from "./lib/cli-flags.mjs";
import {
  appendLockEntry,
  getWorktreeOwner,
  loadWorktreePolicy,
  lockFileFor,
  normalizeWorktreePath,
  readLockEntries,
  resolveLockLogPath,
  resolveRepoRoot,
  withExclusiveFileLock,
} from "./lib/worktree-locks.mjs";

const ALLOWED_DECISIONS = new Set(["", "allow", "deny"]);

/**
 * The --approver value that stands for the project's owner, the person, under the "owner-decides" policy. It is not
 * a session id: a worktree's owner is a session, held in `ownerSession`.
 */
const PROJECT_OWNER = "owner";

/** Records `ownerSession` as the owner of a worktree. A later registration of the same worktree replaces it. */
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

/** Under each policy that lets someone approve a cross-write: who that is, and the status of a request awaiting them. */
function approvalRule(writeLockPolicy, ownerSession) {
  if (writeLockPolicy === "owner-decides") {
    return { expectedApprover: PROJECT_OWNER, pendingStatus: "pending_owner", label: "owner" };
  }
  if (writeLockPolicy === "owning-session-decides") {
    return {
      expectedApprover: ownerSession,
      pendingStatus: "pending_owning_session",
      label: `owning session "${ownerSession}"`,
    };
  }
  throw new Error(`Unsupported writeLockPolicy: ${writeLockPolicy}`);
}

/** The answer to a request by a session that does not own the worktree. */
function decideCrossWrite({ writeLockPolicy, ownerSession, requester, decision, approver }) {
  if (writeLockPolicy === "deny-cross-write") {
    return {
      allowed: false,
      status: "denied",
      detail: `Policy "deny-cross-write" blocks "${requester}" from writing to worktree owned by "${ownerSession}".`,
    };
  }
  const rule = approvalRule(writeLockPolicy, ownerSession);
  if (decision === "allow" && approver === rule.expectedApprover) {
    return {
      allowed: true,
      status: "approved",
      detail: `Approved by ${rule.label} for "${requester}".`,
    };
  }
  if (decision === "deny") {
    return {
      allowed: false,
      status: "denied",
      detail: `Denied by ${approver || rule.label} for "${requester}".`,
    };
  }
  return {
    allowed: false,
    status: rule.pendingStatus,
    detail: `Requires approval from ${rule.label} (--decision allow --approver "${rule.expectedApprover}").`,
  };
}

/** The answer to any write request: the owning session may write, an unregistered worktree takes no writes, and anyone else's request goes to the policy. */
function decideWriteRequest({ writeLockPolicy, worktree, ownerSession, requester, decision, approver }) {
  if (!ownerSession) {
    return {
      allowed: false,
      status: "denied_unregistered",
      detail: `Worktree "${worktree}" has no registered owner (main is read-only; create sibling worktrees with scripts/worktree-new.sh).`,
    };
  }
  if (ownerSession === requester) {
    // "allowed_owner" means the worktree's owning session, not the project's owner.
    return { allowed: true, status: "allowed_owner", detail: `Owner "${requester}" may write directly.` };
  }
  return decideCrossWrite({ writeLockPolicy, ownerSession, requester, decision, approver });
}

/**
 * Decides one request to write to a worktree and appends the request, with its outcome, to the lock log. Every call
 * is logged, whatever the answer. Returns `{ allowed, detail, entry }`, where `entry` is the logged line.
 */
export function recordWriteRequest({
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
  const trimmedApprover = approver.trim();
  return withExclusiveFileLock(lockFileFor(logPath), () => {
    const ownerSession = getWorktreeOwner(readLockEntries(logPath), normalized);
    const outcome = decideWriteRequest({
      writeLockPolicy,
      worktree: normalized,
      ownerSession,
      requester: trimmedRequester,
      decision,
      approver: trimmedApprover,
    });
    // An approver is recorded only for a request that went to the policy; the two direct answers involve none.
    const wentToPolicy = Boolean(ownerSession) && ownerSession !== trimmedRequester;
    const entry = {
      type: "write_request",
      worktree: normalized,
      ownerSession,
      requester: trimmedRequester,
      policy: writeLockPolicy,
      status: outcome.status,
      approver: wentToPolicy ? trimmedApprover || null : null,
      reason,
      timestamp: new Date().toISOString(),
    };
    appendLockEntry(logPath, entry);
    return { allowed: outcome.allowed, detail: outcome.detail, entry };
  });
}

/** The flags of a worktree-write-request command line. Throws on an unknown flag or a flag without its value. */
export function parseWriteRequestArgs(argv) {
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
  return {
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
    ...parseFlags(argv, valueFlags, { "--register": "register" }),
  };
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

    const result = recordWriteRequest({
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
