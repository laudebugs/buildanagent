/**
 * `fileLeaseStore()`: a `LeaseStore` in a folder on the local disk, shared by every process that names the folder.
 *
 * It keeps no counter to read and rewrite, so it needs no lock that a crashed process could leave behind. A lease's
 * counts are a log of small files, `<lease>/<end>/<number>`, where `<end>` is the time the lease ends in milliseconds.
 * Each file says that a decision counts a call, or takes that back. A process reads the log to its end and then tries
 * to add the next number. The file system lets one process alone create it, so a process that succeeds had read every
 * earlier file, and one that fails reads on.
 *
 * A revocation is the file `<lease>/revoked`. Deleting an expired lease's log first leaves `<lease>/<end>.ended`, which
 * every process looks for after it reads the log, so none takes a deleted log for one that is empty.
 */
import type { Dirent, Stats } from "node:fs";
import { link, mkdir, open, readdir, readFile, rm, rmdir, stat } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import process from "node:process";
import { encodeName } from "../session/store.js";
import { PermissionConfigError } from "./errors.js";
import { type LogRecord, OperationLog, recordOf } from "./operation-log.js";
import type { LeaseOperation, LeaseReservation, LeaseStore } from "./types.js";

/** The options of `fileLeaseStore()`. */
export interface FileLeaseStoreOptions {
  /** The folder's absolute path. It is created, for this user alone, when it is missing. */
  readonly dir: string;
}

const REVOKED = "revoked";
const ENDED = ".ended";
const RECORD_NAME = /^[1-9]\d*$/;
const DRAFT_NAME = /^[1-9]\d*\.[0-9a-f-]{36}\.draft$/;
const END_NAME = /^\d+$/;
const WRITABLE_BY_OTHERS = 0o022;

const hasCode = (error: unknown, code: string): boolean => (error as NodeJS.ErrnoException)?.code === code;

/** The status of what is at `path`, or `undefined` when nothing is. Any other failure rejects. */
const statOf = (path: string): Promise<Stats | undefined> =>
  stat(path).catch((error: unknown) => (hasCode(error, "ENOENT") ? undefined : Promise.reject(error)));

/** Asks the disk to keep a folder's new entries through a power cut. Windows can't open a folder to do so. */
async function syncFolder(path: string): Promise<void> {
  if (process.platform === "win32") return;
  const folder = await open(path, "r");
  try {
    await folder.sync();
  } finally {
    await folder.close();
  }
}

/**
 * Makes a folder and those above it that are missing. Each new folder is an entry of its parent, so the parent is
 * synced too, or a power cut could lose the folder with everything in it.
 */
async function makeFolder(folder: string): Promise<void> {
  const first = await mkdir(folder, { recursive: true, mode: 0o700 });
  if (first === undefined) return;
  let made = folder;
  while (made.length > first.length) {
    await syncFolder(dirname(made));
    made = dirname(made);
  }
  await syncFolder(dirname(first));
}

/**
 * Creates a file, unless one of that name is already there. The text is written to a file of its own first and then
 * linked to the name, so no process ever reads a file that is only partly written.
 */
async function createOnce(folder: string, name: string, text: string): Promise<void> {
  const draft = join(folder, `${name}.${globalThis.crypto.randomUUID()}.draft`);
  try {
    const file = await open(draft, "wx", 0o600);
    try {
      await file.writeFile(text);
      await file.sync();
    } finally {
      await file.close();
    }
    await link(draft, join(folder, name));
  } catch (error) {
    if (hasCode(error, "EEXIST")) return;
    throw error;
  } finally {
    await rm(draft, { force: true });
  }
  await syncFolder(folder);
}

/**
 * Adds a record to the log as the file `recordNumber`. Whether this call added it or another process took that number,
 * the next read of the log says where the operation stands.
 */
const append = (folder: string, recordNumber: number, record: LogRecord): Promise<void> =>
  createOnce(folder, String(recordNumber), JSON.stringify(record));

/** Reads a file, or `undefined` when there is none. Any other failure rejects. */
const textOf = (path: string): Promise<string | undefined> =>
  readFile(path, "utf8").catch((error: unknown) => (hasCode(error, "ENOENT") ? undefined : Promise.reject(error)));

/** What a folder holds. One that isn't there holds nothing. */
const listOf = (path: string): Promise<Dirent[]> =>
  readdir(path, { withFileTypes: true }).catch((error: unknown) =>
    hasCode(error, "ENOENT") ? [] : Promise.reject(error),
  );

function parseRecord(text: string): LogRecord | undefined {
  try {
    const { kind, day, callKey, decisionId } = JSON.parse(text) as Record<string, unknown>;
    if (kind !== "hold" && kind !== "undo") return undefined;
    if (typeof day !== "string" || typeof callKey !== "string" || typeof decisionId !== "string") return undefined;
    return { kind, day, callKey, decisionId };
  } catch {
    return undefined;
  }
}

/** Reads one record, or `undefined` when the log ends before it. A file that isn't one rejects. */
async function readRecord(path: string): Promise<LogRecord | undefined> {
  const text = await textOf(path);
  if (text === undefined) return undefined;
  const record = parseRecord(text);
  if (record !== undefined) return record;
  throw new PermissionConfigError(`the lease record ${path} is damaged, so the lease's count is unknown`);
}

/** Whether the store made this file in a log: a record, or the draft of one that a crash left behind. */
async function isOurs(folder: string, file: Dirent): Promise<boolean> {
  if (!file.isFile()) return false;
  if (DRAFT_NAME.test(file.name)) return true;
  return RECORD_NAME.test(file.name) && parseRecord((await textOf(join(folder, file.name))) ?? "") !== undefined;
}

/**
 * Marks the log as ended, then deletes its files. A file that isn't the store's stays, and so does its folder. A folder
 * with no file of the store's and no mark may be someone else's, so it is left alone.
 */
async function deleteLog(leaseFolder: string, end: string): Promise<void> {
  const folder = join(leaseFolder, end);
  const ours: string[] = [];
  for (const file of await listOf(folder)) {
    if (await isOurs(folder, file)) ours.push(file.name);
  }
  // An empty folder with a mark is what a crash leaves when it cuts a deletion short.
  if (ours.length === 0 && (await statOf(`${folder}${ENDED}`)) === undefined) return;
  await createOnce(leaseFolder, `${end}${ENDED}`, "");
  for (const name of ours) await rm(join(folder, name), { force: true });
  if ((await listOf(folder)).length === 0) await rmdir(folder).catch(() => undefined);
}

class FileLeaseStore implements LeaseStore {
  readonly #dir: string;
  /** What was read of each lease's log. An entry never changes, so only the entries after it are read again. */
  readonly #logs = new Map<string, OperationLog>();

  constructor(dir: string) {
    this.#dir = dir;
  }

  /**
   * Refuses a folder that another user owns or may write to, because that user could delete a revocation. Root can
   * change any folder, so one that root owns is accepted.
   */
  async #checkFolder(): Promise<void> {
    const info = await statOf(this.#dir);
    // Windows reports a mode with no group or other bits to read, so only POSIX systems check it.
    if (info === undefined || process.platform === "win32") return;
    if (info.uid !== 0 && info.uid !== process.geteuid?.()) {
      throw new PermissionConfigError(
        `the lease folder ${this.#dir} belongs to another user; use a folder of your own`,
      );
    }
    if ((info.mode & WRITABLE_BY_OTHERS) !== 0) {
      throw new PermissionConfigError(`the lease folder ${this.#dir} is writable by others; run chmod 700 on it`);
    }
  }

  /** The lease's own folder. The name is encoded, so no id leaves the store or meets another id's folder. */
  async #leaseFolder(leaseId: string): Promise<string> {
    await this.#checkFolder();
    return join(this.#dir, encodeName(leaseId));
  }

  /** The folder of the log that counts the operation. */
  async #logFolder({ leaseId, expiresAt }: LeaseOperation): Promise<string> {
    const end = Date.parse(expiresAt);
    if (!(end >= 0)) throw new PermissionConfigError(`a lease can't end at ${JSON.stringify(expiresAt)}`);
    return join(await this.#leaseFolder(leaseId), String(end));
  }

  /** The log, read to its end, or `undefined` once it was deleted. */
  async #readLog(folder: string): Promise<OperationLog | undefined> {
    const log = this.#logs.get(folder) ?? new OperationLog();
    this.#logs.set(folder, log);
    for (;;) {
      const alreadyRead = log.length;
      const record = await readRecord(join(folder, String(alreadyRead + 1)));
      if (record === undefined) break;
      // Another call of this store may have read the same record in the meantime.
      if (log.length === alreadyRead) log.add(record);
    }
    // Looked for after the read, because a log that is being deleted looks shorter than it was.
    if ((await statOf(`${folder}${ENDED}`)) === undefined) return log;
    this.#logs.delete(folder);
    return undefined;
  }

  async reserveOperation(operation: LeaseOperation): Promise<LeaseReservation> {
    const folder = await this.#logFolder(operation);
    // Looked at first, so a deleted log doesn't get its folder back.
    if ((await this.#readLog(folder)) === undefined) return "used_up";
    await makeFolder(folder);
    for (;;) {
      const log = await this.#readLog(folder);
      const standing = log?.standing(operation);
      if (log === undefined || standing === "used_up") return "used_up";
      if (standing === "held") return "reserved";
      // Nothing is awaited since the log was judged, so the next number is still the one right after the judged
      // records.
      await append(folder, log.length + 1, recordOf("hold", operation));
    }
  }

  async undoReservation(operation: LeaseOperation): Promise<void> {
    const folder = await this.#logFolder(operation);
    for (;;) {
      const log = await this.#readLog(folder);
      if (log?.standing(operation) !== "held") return;
      await append(folder, log.length + 1, recordOf("undo", operation));
    }
  }

  async hasRoom(operation: LeaseOperation): Promise<boolean> {
    const log = await this.#readLog(await this.#logFolder(operation));
    return log !== undefined && log.standing(operation) !== "used_up";
  }

  async deleteExpired(now: Date): Promise<void> {
    await this.#checkFolder();
    const deletions: Promise<void>[] = [];
    for (const lease of (await listOf(this.#dir)).filter((entry) => entry.isDirectory())) {
      const leaseFolder = join(this.#dir, lease.name);
      for (const entry of await listOf(leaseFolder)) {
        const hasEnded = END_NAME.test(entry.name) && Number(entry.name) <= now.getTime();
        if (entry.isDirectory() && hasEnded) deletions.push(deleteLog(leaseFolder, entry.name));
      }
    }
    // One log that can't be deleted doesn't keep the others, and the next cleanup tries it again.
    const failed = (await Promise.allSettled(deletions)).find((result) => result.status === "rejected");
    if (failed !== undefined) throw failed.reason;
  }

  async revokeLease(leaseId: string): Promise<void> {
    const folder = await this.#leaseFolder(leaseId);
    await makeFolder(folder);
    await createOnce(folder, REVOKED, "");
  }

  async isRevoked(leaseId: string): Promise<boolean> {
    return (await statOf(join(await this.#leaseFolder(leaseId), REVOKED))) !== undefined;
  }
}

/**
 * A `LeaseStore` in the folder `dir`, for processes on one machine. Counts and revocations survive a restart, and a
 * revocation reaches every process that shares the folder at its next check, including the one right before a call that
 * the lease already allowed. Keep the folder outside every sandbox and every path the agent's tools can write, because
 * deleting it forgets the counts and the revocations. Once a lease has expired, `deleteExpired()` deletes its counts and
 * leaves one empty file in their place.
 *
 * It needs a local disk: an exclusive create is not reliable on a network file system. Throws a
 * `PermissionConfigError`, code `invalid_permission_config`, for a `dir` that is not an absolute path. Every call
 * rejects with one for a folder that belongs to another user, root excepted, or that other users can write to. A count
 * rejects with one too when a record of its log is damaged.
 */
export function fileLeaseStore(options: FileLeaseStoreOptions): LeaseStore {
  if (typeof options.dir !== "string" || !isAbsolute(options.dir)) {
    throw new PermissionConfigError("fileLeaseStore() needs an absolute path, so every process shares one folder");
  }
  return new FileLeaseStore(options.dir);
}
