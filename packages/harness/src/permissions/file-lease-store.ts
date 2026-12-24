/**
 * `fileLeaseStore()`: a `LeaseStore` in a folder on the local disk, shared by every process that names the folder.
 *
 * It keeps no counter to read and rewrite, so it needs no lock that a crashed process could leave behind. Each counted
 * operation is its own empty file, `<lease>/<day>/<number>`, made with the exclusive-create flag: the file system lets
 * one process alone create each number, and the numbers stop at the limit. A revocation is a file as well.
 */
import type { Stats } from "node:fs";
import { mkdir, open, readdir, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import process from "node:process";
import { encodeName } from "../session/store.js";
import { PermissionConfigError } from "./errors.js";
import type { LeaseReservation, LeaseStore } from "./types.js";

/** The options of `fileLeaseStore()`. */
export interface FileLeaseStoreOptions {
  /** The folder's absolute path. It is created, for this user alone, when it is missing. */
  readonly dir: string;
}

const REVOKED = "revoked";
const OPERATION = /^[1-9]\d*$/;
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

/** Creates an empty file and says whether this call made it. `false` means that it was already there. */
async function createOnce(folder: string, name: string): Promise<boolean> {
  try {
    await (await open(join(folder, name), "wx", 0o600)).close();
  } catch (error) {
    if (hasCode(error, "EEXIST")) return false;
    throw error;
  }
  await syncFolder(folder);
  return true;
}

class FileLeaseStore implements LeaseStore {
  readonly #dir: string;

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

  async reserveOperation(leaseId: string, day: string, limit: number): Promise<LeaseReservation> {
    const folder = join(await this.#leaseFolder(leaseId), encodeName(day));
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const taken = (await readdir(folder)).filter((name) => OPERATION.test(name)).length;
    // Another process may take a number between the count and the create, and this one then tries the next.
    for (let number = taken + 1; number <= limit; number += 1) {
      if (await createOnce(folder, String(number))) return "reserved";
    }
    return "used_up";
  }

  async revokeLease(leaseId: string): Promise<void> {
    const folder = await this.#leaseFolder(leaseId);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await createOnce(folder, REVOKED);
  }

  async isRevoked(leaseId: string): Promise<boolean> {
    return (await statOf(join(await this.#leaseFolder(leaseId), REVOKED))) !== undefined;
  }
}

/**
 * A `LeaseStore` in the folder `dir`, for processes on one machine. Counts and revocations survive a restart, and a
 * revocation reaches every process that shares the folder from its next call. Keep the folder outside every sandbox and
 * every path the agent's tools can write, because deleting it forgets the counts and the revocations.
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
