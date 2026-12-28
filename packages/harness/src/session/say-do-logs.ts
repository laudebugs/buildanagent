/**
 * Reads the logs that `compareClaims()` compares a reply with: the session's own, and those of every helper it started,
 * directly or through another helper. Unlike `Session.path()`, a log here holds every branch, because an order placed
 * before a revert was still placed.
 */
import type { SessionEntry } from "@buildanagent/protocol";
import { HarnessError } from "../errors.js";
import type { SessionIndex } from "./pointer.js";
import { chainOf } from "./purge.js";
import type { HelperLog, SessionLog } from "./say-do-actions.js";
import type { SessionKey, SessionStore } from "./store.js";

/** The options of `readSessionLogs()`. It reads without a lock, so it works while the session runs. */
export interface ReadSessionLogsOptions {
  readonly store: SessionStore;
  readonly index: SessionIndex;
  /** The session a reply belongs to. Its helpers belong to the same user. */
  readonly key: SessionKey;
}

/** A session's log and its helpers' logs, as `compareClaims()` takes them. */
export interface SessionLogs {
  readonly session: SessionLog;
  readonly helpers: readonly HelperLog[];
}

/** The entries of the parent session that a fork continues, from the first to the one it was forked from. */
function pathTo(entryId: string, entries: readonly SessionEntry[]): SessionEntry[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const path: SessionEntry[] = [];
  for (let at: string | null = entryId; at !== null; ) {
    const entry = byId.get(at);
    if (entry === undefined || path.length > byId.size)
      throw new HarnessError("session_corrupt", `the log breaks at the entry ${at}`);
    path.push(entry);
    at = entry.parentId;
  }
  return path.reverse();
}

/** Every entry the session wrote, on any branch and in any of its files, after the entries that a fork continues. */
async function entriesOf({ store, index, key }: ReadSessionLogsOptions): Promise<SessionEntry[]> {
  const { files } = await chainOf(store, index, key);
  // The chain starts at the current file, and a file's entries come after those of the file it continues.
  const own = files.filter((file) => file.own).reverse();
  const header = own[0]?.entries[0];
  const forkedFrom = header?.type === "session_header" && header.spawn === undefined ? header.parent : undefined;
  const inherited =
    forkedFrom === undefined
      ? []
      : pathTo(
          forkedFrom.entryId,
          files.flatMap((file) => (file.own ? [] : [...file.entries])),
        );
  return [...inherited, ...own.flatMap((file) => [...file.entries])];
}

async function readHelper(options: ReadSessionLogsOptions): Promise<HelperLog> {
  const { sessionId } = options.key;
  try {
    const entries = await entriesOf(options);
    // A purged session leaves no entries, which must not read as a helper that did nothing.
    return entries.length === 0 ? { sessionId } : { sessionId, entries };
  } catch (error) {
    return { sessionId, error };
  }
}

const helpersStartedIn = (entries: readonly SessionEntry[]): string[] =>
  entries.flatMap((entry) => (entry.type === "subagent_link" ? [entry.childSession] : []));

/**
 * Reads the log of a session and of all its helpers. It throws when the session's own log can't be read. A helper's log
 * that can't be read is in the result without `entries`, so `compareClaims()` answers "can't tell" where it matters.
 */
export async function readSessionLogs(options: ReadSessionLogsOptions): Promise<SessionLogs> {
  const { userId, sessionId } = options.key;
  const session = { sessionId, entries: await entriesOf(options) };
  const helpers: HelperLog[] = [];
  // Links that point in a circle lead to a log that was read before.
  const found = new Set([sessionId]);
  const waiting = helpersStartedIn(session.entries);
  for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
    if (found.has(next)) continue;
    found.add(next);
    const helper = await readHelper({ ...options, key: { userId, sessionId: next } });
    helpers.push(helper);
    waiting.push(...helpersStartedIn(helper.entries ?? []));
  }
  return { session, helpers };
}
