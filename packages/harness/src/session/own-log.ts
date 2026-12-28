/**
 * A session's whole log: every branch of every file that is its own. `Session.path()` gives one branch, and a receipt
 * can be missing for a turn on another one, or on a file that a revert left behind.
 */
import type { SessionEntry } from "@buildanagent/protocol";
import { HarnessError } from "../errors.js";
import { PURGE_ROOT_FILE } from "./purge.js";
import { type Session, storageOf } from "./session.js";

/** Every entry a session wrote, and the entries it continues from another session. */
export interface OwnLog {
  /** The session's own entries, the oldest file first, in the order they were written. */
  readonly own: readonly SessionEntry[];
  /** For a fork, the path in the other session's files that it continues. Otherwise empty. */
  readonly inherited: readonly SessionEntry[];
  /**
   * The entries from `firstId` to `lastId`, which may be on any branch. Throws when the one doesn't lead to the other.
   */
  between(firstId: string, lastId: string): SessionEntry[];
}

/** The file a log's first entry continues. A helper's header names its parent too, but doesn't continue it. */
function continuedBy(entries: readonly SessionEntry[]): { session: string; entryId: string } | undefined {
  const header = entries[0];
  return header?.type === "session_header" && header.spawn === undefined ? header.parent : undefined;
}

// A file that a revert left behind gets no more entries, so each session reads it once.
const olderFiles = new WeakMap<Session, Map<string, readonly SessionEntry[]>>();

async function olderFile(session: Session, file: string): Promise<readonly SessionEntry[]> {
  const known = olderFiles.get(session) ?? new Map<string, readonly SessionEntry[]>();
  olderFiles.set(session, known);
  const held = known.get(file);
  if (held !== undefined) return held;
  const entries: SessionEntry[] = [];
  const key = { userId: session.key.userId, sessionId: file };
  for await (const entry of storageOf(session).options.store.load(key)) entries.push(entry);
  known.set(file, entries);
  return entries;
}

function entriesBetween(byId: ReadonlyMap<string, SessionEntry>, firstId: string, lastId: string): SessionEntry[] {
  const path: SessionEntry[] = [];
  for (let at: string | null = lastId; ; ) {
    const entry: SessionEntry | undefined = at === null ? undefined : byId.get(at);
    // A path longer than the log has a cycle.
    if (entry === undefined || path.length > byId.size) {
      throw new HarnessError("session_corrupt", `the path from the entry ${firstId} to ${lastId} breaks at ${at}`);
    }
    path.push(entry);
    if (entry.id === firstId) return path.reverse();
    at = entry.parentId;
  }
}

/** Reads a session's own log. */
export async function ownLogOf(session: Session): Promise<OwnLog> {
  const { entries, ancestry } = storageOf(session);
  const files = [entries];
  let file = session.file();
  let continued = continuedBy(entries);
  // A session's own files end at its first one, which has the session's id, or at the copy a purge made of it.
  while (continued !== undefined && file !== session.key.sessionId && !file.startsWith(PURGE_ROOT_FILE)) {
    file = continued.session;
    const older = await olderFile(session, file);
    files.unshift(older);
    continued = continuedBy(older);
  }
  const inherited = continued === undefined ? [] : await ancestry(continued.session, continued.entryId);
  const own = files.flat();
  const byId = new Map([...inherited, ...own].map((entry) => [entry.id, entry]));
  return { own, inherited, between: (firstId, lastId) => entriesBetween(byId, firstId, lastId) };
}
