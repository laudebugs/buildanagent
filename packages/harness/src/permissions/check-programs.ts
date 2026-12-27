/**
 * How `check-runner.ts` starts Node with the harness's own programs: the guard and the entry program of a check, and
 * the watcher.
 *
 * Under Node they start from their files. In an Electron app the program that runs is the app itself, which acts as
 * Node only when its environment says so. The harness's files may then lie in the app's archive, which a restricted
 * process can't read, so there each program is passed on as text.
 */
import { Buffer } from "node:buffer";
import { readFile, realpath } from "node:fs/promises";
import { dirname, extname } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PermissionConfigError } from "./errors.js";

/** The parts of `process` that say what a new process would run. */
export interface CheckHost {
  readonly execPath: string;
  readonly versions: { readonly electron?: string };
  /** Electron's own way to its inner modules. */
  readonly _linkedBinding?: (name: string) => unknown;
}

/** What starts the harness's programs. */
export interface CheckPrograms {
  /** Arguments that load the guard and then the entry program. The entry program's own arguments follow them. */
  readonly checkArgs: readonly string[];
  /** Arguments that load the watcher. Its own argument follows them. */
  readonly watcherArgs: readonly string[];
  /** A folder that the watcher can start in. */
  readonly watcherFolder: string;
  /** What the environment needs, so that the new process runs as Node. */
  readonly env: Readonly<Record<string, string>>;
  /** Files that a check must not be able to read. They exist, and lie outside a check's folder. */
  readonly unreadableFiles: readonly string[];
}

/** The harness's programs, as file paths or as source text. */
interface ProgramSet {
  readonly guard: string;
  readonly entry: string;
  readonly watcher: string;
}

/** Throws for a path that would let a check read more than the path says. */
export function refuseWildcard(path: string): void {
  if (path.includes("*")) {
    throw new PermissionConfigError(
      `createCheckRunner: ${path} holds a *, which Node's permission flags read as any text`,
    );
  }
}

/** Uses `take` on a program beside this file, with this file's extension: `.ts` in the source and `.js` when built. */
async function fromBesideThis(name: string, take: (path: string) => Promise<string>): Promise<string> {
  const path = fileURLToPath(new URL(`./${name}${extname(import.meta.url)}`, import.meta.url));
  try {
    return await take(path);
  } catch (cause) {
    throw new PermissionConfigError(
      `createCheckRunner: ${path} can't be found; if the app is bundled, keep @buildanagent/harness out of the bundle`,
      { cause },
    );
  }
}

async function programSet(take: (path: string) => Promise<string>): Promise<ProgramSet> {
  return {
    guard: await fromBesideThis("check-guard", take),
    entry: await fromBesideThis("check-entry", take),
    watcher: await fromBesideThis("check-watcher", take),
  };
}

function programsFromFiles(host: CheckHost, files: ProgramSet): CheckPrograms {
  const { guard, entry, watcher } = files;
  for (const path of [guard, entry, watcher]) refuseWildcard(path);
  const readable = [guard, entry].map((path) => `--allow-fs-read=${path}`);
  return {
    checkArgs: [...readable, `--import=${pathToFileURL(guard).href}`, entry],
    watcherArgs: [`--allow-fs-read=${watcher}`, watcher],
    watcherFolder: dirname(watcher),
    env: {},
    unreadableFiles: [host.execPath],
  };
}

/** Starts each program from its source text, which must be JavaScript. */
export function programsFromText(host: CheckHost, { guard, entry, watcher }: ProgramSet): CheckPrograms {
  // The name takes the place of the file that would stand before a program's own arguments.
  const argsOf = (name: string, text: string) => ["--input-type=module", "--eval", text, name];
  const guardUrl = `data:text/javascript;base64,${Buffer.from(guard).toString("base64")}`;
  return {
    checkArgs: [`--import=${guardUrl}`, ...argsOf("check-entry", entry)],
    watcherArgs: argsOf("check-watcher", watcher),
    watcherFolder: dirname(host.execPath),
    env: { ELECTRON_RUN_AS_NODE: "1" },
    // In a packaged app this file lies in the app's archive, so the self-test also covers Electron's way into those.
    unreadableFiles: [host.execPath, fileURLToPath(import.meta.url)],
  };
}

/**
 * Throws unless this Electron app is known to start as Node. An app can switch that off with Electron's `RunAsNode`
 * fuse, and a start would then open the app a second time.
 */
function requireRunAsNode(host: CheckHost): void {
  let isEnabled: unknown;
  try {
    const features = host._linkedBinding?.("electron_common_features") as
      | { readonly isRunAsNodeEnabled?: () => unknown }
      | undefined;
    isEnabled = features?.isRunAsNodeEnabled?.();
  } catch {
    // An Electron without this inner module doesn't tell, so the answer stays unknown.
  }
  if (isEnabled !== true) {
    throw new PermissionConfigError(
      "createCheckRunner: this Electron app has its RunAsNode fuse off, or doesn't say; a check needs it on, because " +
        "without it a second copy of the app would start",
    );
  }
}

/** Finds the harness's programs and how to start them from `host`. */
export async function findPrograms(host: CheckHost = process as CheckHost): Promise<CheckPrograms> {
  if (host.versions.electron === undefined) return programsFromFiles(host, await programSet((path) => realpath(path)));
  requireRunAsNode(host);
  return programsFromText(host, await programSet((path) => readFile(path, "utf8")));
}
