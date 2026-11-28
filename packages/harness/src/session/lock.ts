/**
 * The session lock's interface, one writer per session, and `memoryLock()`, which holds its locks in memory. The
 * file-backed implementation is in `./file-lock.ts`.
 */
import { checkKey, type SessionKey } from "./store.js";

/** What `acquire()` returns to the writer that got the lock. */
export interface LockHandle {
  /** A random value that names this hold, so a release or a renewal only ever touches its own lock. */
  readonly token: string;
  /**
   * Whether this writer still holds the lock. It turns `false` when a renewal finds the lock gone or holding another writer's
   * token, for example after the lease lapsed and someone took over. A writer that sees `false` must stop writing.
   */
  held(): boolean;
  /** Gives the lock up and stops renewing it. It is safe to call again, and it never frees another writer's lock. */
  release(): Promise<void>;
}

/** Keeps two writers from extending one session's log at once. Readers never lock. */
export interface SessionLock {
  /** The lock for this session, or `"would_block"` at once when another writer holds it. It never waits. */
  acquire(key: SessionKey): Promise<LockHandle | "would_block">;
}

const slot = (key: SessionKey): string => JSON.stringify([key.userId, key.sessionId]);

/**
 * A lock that holds its locks in this process's memory, for tests and for a process that keeps its sessions in
 * `memoryStore()`. It runs anywhere, workerd included. A hold never expires, so a writer that never releases keeps the
 * session until the process ends. Each call returns a separate lock, so give every session that shares a store the same
 * one. Each hold has its own token, and a release frees the session only while that token still holds it.
 */
export function memoryLock(): SessionLock {
  const holders = new Map<string, string>();
  return {
    async acquire(key) {
      checkKey(key);
      const name = slot(key);
      if (holders.has(name)) return "would_block";
      const token = globalThis.crypto.randomUUID();
      holders.set(name, token);
      return {
        token,
        held: () => holders.get(name) === token,
        async release() {
          if (holders.get(name) === token) holders.delete(name);
        },
      };
    },
  };
}
