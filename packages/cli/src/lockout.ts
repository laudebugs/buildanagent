/**
 * The denial lockout at the terminal. Once the person has denied one tool several times in a row, the harness applies
 * no more answers for it until an owner unlocks it. The person at the terminal is the owner, so the CLI remembers which
 * answers the harness refused and unlocks the tool when that person says so.
 */
import type { Harness } from "@buildanagent/harness/server";
import {
  type Approvals,
  createApprovals,
  type LockedAnswer,
  openSession,
  type SessionIndex,
  type SessionLock,
  type SessionStore,
} from "@buildanagent/harness/session";

/** Where the sessions of one user are kept, and the lock their writers take. */
export interface SessionFiles {
  readonly store: SessionStore;
  readonly index: SessionIndex;
  readonly lock: SessionLock;
  readonly userId: string;
}

/** The answers the harness refused because their tool is locked, and the way to unlock it. */
export interface Unlocker {
  /** The answers of `session` refused since the last call. */
  takeRefused(session: string): LockedAnswer[];
  /** Unlocks a case in `session`, as the person at the terminal. The session must not be running a turn. */
  unlock(session: string, caseId: string): Promise<void>;
}

/** The lockout of one host. */
export interface Lockout extends Unlocker {
  /** The approvals a dispatcher answers through. They note each refused answer for `takeRefused()`. */
  readonly approvals: Approvals;
}

/** The lockout of `harness`, whose one owner is the user the sessions belong to. */
export function terminalLockout(harness: Harness, { store, index, lock, userId }: SessionFiles): Lockout {
  const approvals = createApprovals(harness, { lockoutOwners: [userId] });
  const refused = new Map<string, LockedAnswer[]>();
  return {
    approvals: {
      ...approvals,
      async resolve(session, resolutions, options) {
        const result = await approvals.resolve(session, resolutions, options);
        const { sessionId } = session.key;
        if (result.locked.length > 0) refused.set(sessionId, [...(refused.get(sessionId) ?? []), ...result.locked]);
        return result;
      },
    },
    takeRefused(session) {
      const taken = refused.get(session) ?? [];
      refused.delete(session);
      return taken;
    },
    async unlock(session, caseId) {
      const opened = await openSession({ store, index, lock, key: { userId, sessionId: session } });
      try {
        await approvals.unlockDenialLockout(opened, { caseId, by: userId });
      } finally {
        await opened.close();
      }
    },
  };
}
