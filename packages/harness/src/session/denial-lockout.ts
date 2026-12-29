/**
 * The denial lockout: once a person has denied one case several times in a row, no more answers to it are taken until
 * an owner unlocks it, so an agent can't wear a person down by asking again. It works only while the app names its
 * owners, because a case nobody can unlock would stop its session for good. The count is read from the session's log
 * each time and kept nowhere else, so it is the same after a restart and in every process.
 */
import type { SessionEntry } from "@buildanagent/protocol";
import type { Clock } from "@buildanagent/sdk/testing";
import { HarnessError } from "../errors.js";
import { isClassifier } from "../permissions/needs-persons-yes.js";
import type { ToolRegistry } from "../tools/types.js";
import { ESCALATION_TOOL } from "./escalation-log.js";
import type { PendingApproval } from "./rebuild.js";

const DEFAULT_MAX_CONSECUTIVE_DENIALS = 3;

/** Who the harness signs its own refusals and expiries as. They don't count towards the denial lockout. */
export const POLICY_APPROVER = "policy";

/** Throws for an answer that is signed with the name the harness keeps for its own refusals. */
export function refuseReservedApprover({ by }: { readonly by?: string }): void {
  if (by !== POLICY_APPROVER) return;
  throw new HarnessError(
    "approver_name_reserved",
    `an answer may not be signed as "${POLICY_APPROVER}", the name the harness signs its own refusals with`,
  );
}

/** The call a request asks about, as `DenialLockoutOptions.denialCaseId` receives it. */
export interface DenialCaseCall {
  /** The tool's canonical name. */
  readonly tool: string;
  /** The input the call would run with, or `{}` once `purgeSession()` has removed it. */
  readonly input: unknown;
}

/**
 * The settings of the denial lockout, which are part of `createApprovals()`'s options. The lockout is off until
 * `lockoutOwners` names someone.
 */
export interface DenialLockoutOptions {
  /**
   * How many denials in a row by a person lock a case. A whole number of at least 1. Default 3. Set it only
   * together with `lockoutOwners`: without an owner `createApprovals()` throws `invalid_permission_config`, because the
   * limit would do nothing.
   */
  readonly maxConsecutiveDenials?: number;
  /**
   * Names the case a call belongs to, for a host that wants a narrower lock than the whole tool. Default the tool's
   * canonical name. It runs again on every earlier request in the log, so it must give one call the same answer each
   * time. Never build the name from text the model is free to vary: a new name starts a new count. It has no effect
   * without `lockoutOwners`, because the lockout is then off.
   */
  readonly denialCaseId?: (call: DenialCaseCall) => string;
  /**
   * The ids of the people who may call `unlockDenialLockout()`. Naming them turns the lockout on. Without this list, or
   * with an empty one, no case ever locks and every unlock is refused. A list that is not an array, or an id that
   * is not a non-empty string, makes `createApprovals()` throw `invalid_permission_config`. Only the current list
   * counts: an app that sets it later gets the count the log already holds. One that removes it, along with
   * `maxConsecutiveDenials`, frees its locked cases.
   */
  readonly lockoutOwners?: readonly string[];
}

/** What `Approvals.unlockDenialLockout()` takes: the case, and who unlocks it. */
export interface DenialUnlock {
  /** The case to unlock: the tool's canonical name, unless `denialCaseId` names the cases. */
  readonly caseId: string;
  /** The owner's id. Fill it in only after you have authenticated the person; it must be one of `lockoutOwners`. */
  readonly by: string;
  /** The clock of the log entry. Default the system clock. */
  readonly clock?: Clock;
  /** Makes the id of the log entry. Default `crypto.randomUUID()`. */
  readonly newId?: () => string;
}

/** An answer that `Approvals.resolve()` did not apply, because the case of its request is locked. */
export interface LockedAnswer {
  /** The request the answer was for. It still waits. */
  readonly requestId: string;
  /**
   * The locked case, as `unlockDenialLockout()` takes it: the tool's canonical name, unless `denialCaseId` names cases.
   */
  readonly caseId: string;
  /** Why the answer was not applied: a person denied the case too many times in a row. */
  readonly code: "APPROVAL_DENIAL_FLOOD";
}

/** The answers among `requestIds` that a lock refuses, in the order given. */
export function lockedAnswers(
  caseByLockedRequest: ReadonlyMap<string, string>,
  requestIds: readonly string[],
): LockedAnswer[] {
  return requestIds.flatMap((requestId) => {
    const caseId = caseByLockedRequest.get(requestId);
    return caseId === undefined ? [] : [{ requestId, caseId, code: "APPROVAL_DENIAL_FLOOD" }];
  });
}

/** The lockout of one `createApprovals()`, with its settings checked. */
export interface DenialLockout {
  /**
   * The requests among `waiting` whose case is locked, by request id, each with its case. Never a handoff. None without
   * an owner.
   */
  lockedRequests(path: readonly SessionEntry[], waiting: readonly PendingApproval[]): Map<string, string>;
  /** Throws `unlock_refused` unless `unlock` names a case and one of the owners. */
  checkUnlock(unlock: DenialUnlock): void;
}

type ApprovalResolved = Extract<SessionEntry, { type: "approval_resolved" }>;

/** Tells the entries one grouped answer wrote from a later answer to a group with the same id. */
class GroupedAnswers {
  readonly #requests = new Set<string>();
  readonly #counted = new Set<string>();

  /** Forgets the entries seen so far: one `resolve()` writes its answers with nothing between them. */
  end(): void {
    this.#requests.clear();
    this.#counted.clear();
  }

  /** Records `entry` as seen, and says whether it belongs to an answer already seen for the same case. */
  recordAndCheckRepeat(entry: ApprovalResolved, caseId: string): boolean {
    // One `resolve()` answers a request once, so a second answer to it is from a later one.
    if (this.#requests.has(entry.resolution.requestId)) this.end();
    this.#requests.add(entry.resolution.requestId);
    if (entry.groupId === undefined) return false;
    const key = JSON.stringify([entry.groupId, caseId]);
    if (this.#counted.has(key)) return true;
    this.#counted.add(key);
    return false;
  }
}

/**
 * How many times in a row a person denied each case on `path`. The quorum policy's own refusals and expiries don't
 * count, a classifier's answers count neither way, an answer to a clarification or a handoff is neither a denial nor an approval, and an approval or an unlock
 * starts over.
 */
function consecutiveDenials(
  path: readonly SessionEntry[],
  caseOf: (call: PendingApproval) => string,
): ReadonlyMap<string, number> {
  const denials = new Map<string, number>();
  const caseOfRequest = new Map<string, string>();
  const grouped = new GroupedAnswers();
  const countAnswer = (entry: ApprovalResolved) => {
    const caseId = caseOfRequest.get(entry.resolution.requestId);
    if (caseId === undefined || entry.resolution.by === POLICY_APPROVER || !("decision" in entry.resolution)) return;
    if (isClassifier(entry.resolution.by)) return;
    // An allow is recorded too, because it also tells where one `resolve()` ends and the next begins.
    const isRepeat = grouped.recordAndCheckRepeat(entry, caseId);
    if (entry.resolution.decision === "allow") denials.delete(caseId);
    else if (!isRepeat) denials.set(caseId, (denials.get(caseId) ?? 0) + 1);
  };
  for (const entry of path) {
    if (entry.type === "approval_resolved") {
      countAnswer(entry);
      continue;
    }
    grouped.end();
    if (entry.type === "denial_lockout_unlocked") denials.delete(entry.caseId);
    // A sandbox escalation is answered through `escalation()`, which has no lockout.
    else if (entry.type === "approval_requested" && entry.request.tool !== ESCALATION_TOOL) {
      caseOfRequest.set(entry.request.id, caseOf(entry));
    }
  }
  return denials;
}

/**
 * The owners `options` names. Throws for a list that is not an array, such as one name, which a `Set` would split into
 * letters, and for an id nobody can have: the cases they guard could never be unlocked.
 */
function checkedOwners({ lockoutOwners = [], maxConsecutiveDenials }: DenialLockoutOptions): ReadonlySet<string> {
  if (!Array.isArray(lockoutOwners)) {
    throw new HarnessError("invalid_permission_config", "lockoutOwners must be an array of owner ids");
  }
  const owners = new Set<unknown>(lockoutOwners);
  for (const owner of owners) {
    if (typeof owner !== "string" || owner === "") {
      throw new HarnessError("invalid_permission_config", "every id in lockoutOwners must be a non-empty string");
    }
  }
  if (owners.size === 0 && maxConsecutiveDenials !== undefined) {
    throw new HarnessError(
      "invalid_permission_config",
      "maxConsecutiveDenials does nothing without lockoutOwners; name the people who may unlock a tool, or remove it",
    );
  }
  return owners as ReadonlySet<string>;
}

function checkedLimit(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new HarnessError(
      "invalid_permission_config",
      `maxConsecutiveDenials must be a whole number of at least 1, got ${limit}`,
    );
  }
  return limit;
}

/**
 * Checks the settings and returns the lockout they describe. Throws `invalid_permission_config` for a bad limit, a bad
 * owner id, or a limit with no owner.
 */
export function denialLockout(registry: ToolRegistry, options: DenialLockoutOptions): DenialLockout {
  const limit = checkedLimit(options.maxConsecutiveDenials ?? DEFAULT_MAX_CONSECUTIVE_DENIALS);
  const owners = checkedOwners(options);
  const caseIdOf = options.denialCaseId ?? ((call: DenialCaseCall) => call.tool);
  const caseOf = ({ request, input }: PendingApproval): string => {
    const caseId: unknown = caseIdOf({ tool: registry.get(request.tool)?.canonicalName ?? request.tool, input });
    if (typeof caseId !== "string" || caseId === "") {
      throw new HarnessError("invalid_permission_config", "denialCaseId must return a non-empty string");
    }
    return caseId;
  };
  return {
    lockedRequests(path, waiting) {
      if (owners.size === 0) return new Map();
      const denials = consecutiveDenials(path, caseOf);
      const caseByLockedRequest = new Map<string, string>();
      for (const pending of waiting) {
        // The call of a handoff already ran, so a lock on more approvals of its tool must not hold the person back.
        if (pending.request.kind === "handoff") continue;
        const caseId = caseOf(pending);
        if ((denials.get(caseId) ?? 0) >= limit) caseByLockedRequest.set(pending.request.id, caseId);
      }
      return caseByLockedRequest;
    },
    checkUnlock({ caseId, by }) {
      if (typeof by !== "string" || by === "" || !owners.has(by)) {
        throw new HarnessError("unlock_refused", "only an owner named in lockoutOwners may unlock a denied case");
      }
      if (typeof caseId !== "string" || caseId === "") {
        throw new HarnessError("unlock_refused", "an unlock must name the case");
      }
    },
  };
}
