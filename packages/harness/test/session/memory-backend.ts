// The memory backend of the session tests, kept apart from session-helpers.ts because that file registers an
// `afterAll` hook, and a process that the server tests spawn loads this one outside Vitest.
import {
  memoryIndex,
  memoryLock,
  memoryStore,
  type SessionIndex,
  type SessionLock,
  type SessionStore,
} from "@buildanagent/harness/session";

export interface Backend {
  readonly name: string;
  readonly store: SessionStore;
  readonly index: SessionIndex;
  readonly lock: SessionLock;
  /** The folder the files are in, for a test that reads them, or `undefined` for memory. */
  readonly dir: string | undefined;
}

export function memoryBackend(): Backend {
  return { name: "memory", store: memoryStore(), index: memoryIndex(), lock: memoryLock(), dir: undefined };
}
