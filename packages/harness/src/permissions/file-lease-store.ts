/**
 * `fileLeaseStore()`: a `LeaseStore` in a folder on the local disk, shared by every process that names the folder.
 *
 * It keeps no counter to read and rewrite, so it needs no lock that a crashed process could leave behind. A lease's
 * counted calls are a log, one file for each call, `<lease>/<number>`, that holds the day and the call's key. A process
 * reads the log to its end and then tries to add the next number. The file system lets one process alone create it, so
 * a process that succeeds had read every earlier call, and one that fails reads on. A revocation is a file as well.
 */
import type { Stats } from "node:fs";
import { link, mkdir, open, readFile, rm, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import process from "node:process";
import { encodeName } from "../session/store.js";
import { PermissionConfigError } from "./errors.js";
import { type CountedOperation, OperationLog } from "./operation-log.js";
import type { LeaseOperation, LeaseReservation, LeaseStore } from "./types.js";

/** The options of `fileLeaseStore()`. */
export interface FileLeaseStoreOptions {
  /** The folder's absolute path. It is created, for this user alone, when it is missing. */
  readonly dir: string;
}

const REVOKED = "revoked";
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

/** Reads one counted call, or `undefined` when the log ends before it. A file that isn't one rejects. */
async function readOperation(path: string): Promise<CountedOperation | undefined> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  }
  const { day, call } = JSON.parse(text) as Record<string, unknown>;
  if (typeof day !== "string" || typeof call !== "string") {
    throw new PermissionConfigError(`the lease record ${path} is damaged, so the lease's count is unknown`);
  }
  return { day, call };
}

class FileLeaseStore implements LeaseStore {
  readonly #dir: string;
  /** What was read of each lease's log. An entry never changes, so only the entries after it are read again. */
  readonly #logs = new Map<string, OperationLog>();

  constructor(dir: string) {
    this.#dir = dir;
  }

  /** Refuses a folder that other users may write to, because one of them could delete a revocation. */
  async #checkFolder(): Promise<void> {
    const info = await statOf(this.#dir);
    // Windows reports a mode with no group or other bits to read, so only POSIX systems check it.
    if (info === undefined || process.platform === "win32") return;
    if ((info.mode & WRITABLE_BY_OTHERS) !== 0) {
      throw new PermissionConfigError(`the lease folder ${this.#dir} is writable by others; run chmod 700 on it`);
    }
  }

  /** The lease's own folder. The name is encoded, so no id leaves the store or meets another id's folder. */
  async #leaseFolder(leaseId: string): Promise<string> {
    await this.#checkFolder();
    return join(this.#dir, encodeName(leaseId));
  }

  /** The lease's log, read to its end. */
  async #readLog(leaseId: string, folder: string): Promise<OperationLog> {
    const log = this.#logs.get(leaseId) ?? new OperationLog();
    this.#logs.set(leaseId, log);
    for (;;) {
      const position = log.length;
      const operation = await readOperation(join(folder, String(position + 1)));
      if (operation === undefined) return log;
      // Another call of this store may have read the same entry in the meantime.
      if (log.length === position) log.add(operation);
    }
  }

  async reserveOperation(operation: LeaseOperation): Promise<LeaseReservation> {
    const folder = await this.#leaseFolder(operation.leaseId);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    for (;;) {
      const log = await this.#readLog(operation.leaseId, folder);
      const standing = log.standing(operation);
      if (standing !== "open") return standing;
      const { day, call } = operation;
      // Whether this adds the entry or another process took its place, the next read of the log says where it stands.
      await createOnce(folder, String(log.length + 1), JSON.stringify({ day, call }));
    }
  }

  async hasRoom(operation: LeaseOperation): Promise<boolean> {
    const log = await this.#readLog(operation.leaseId, await this.#leaseFolder(operation.leaseId));
    return log.standing(operation) !== "used_up";
  }

  async revokeLease(leaseId: string): Promise<void> {
    const folder = await this.#leaseFolder(leaseId);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await createOnce(folder, REVOKED, "");
  }

  async isRevoked(leaseId: string): Promise<boolean> {
    return (await statOf(join(await this.#leaseFolder(leaseId), REVOKED))) !== undefined;
  }
}

/**
 * A `LeaseStore` in the folder `dir`, for processes on one machine. Counts and revocations survive a restart, and a
 * revocation reaches every process that shares the folder from its next call. Keep the folder outside every sandbox and
 * every path the agent's tools can write, because deleting it forgets the counts and the revocations. It keeps the key
 * of every call it counted and deletes none.
 *
 * It needs a local disk: an exclusive create is not reliable on a network file system. Throws a
 * `PermissionConfigError` for a `dir` that is not an absolute path. A folder that other users can write to makes every
 * call reject.
 */
export function fileLeaseStore(options: FileLeaseStoreOptions): LeaseStore {
  if (typeof options.dir !== "string" || !isAbsolute(options.dir)) {
    throw new PermissionConfigError("fileLeaseStore() needs an absolute path, so every process shares one folder");
  }
  return new FileLeaseStore(options.dir);
}
