/**
 * The Electron apps of `check-runner.electron.ts`: one that runs from a folder, and packaged ones, whose code is in an
 * `app.asar` archive inside their own copy of Electron. They use the built harness, as a real app does.
 */
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { constants, cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { packAsar } from "./asar.js";

/** What starts an app: a program and the arguments that come before the test's own. */
export interface ElectronApp {
  readonly program: string;
  readonly args: readonly string[];
}

const PACKAGES = fileURLToPath(new URL("../../../../", import.meta.url));
const APP_SOURCE = fileURLToPath(new URL("./app", import.meta.url));
// What the harness's `permissions/node` entry loads.
const APP_PACKAGES = ["harness", "protocol"];

const isMac = process.platform === "darwin";
const CONTENTS = join("Electron.app", "Contents");
const PROGRAM = isMac ? join(CONTENTS, "MacOS", "Electron") : "electron";
const RESOURCES = isMac ? join(CONTENTS, "Resources") : "resources";
// The file that holds Electron's own code, and with it the fuses.
const FUSED_FILE = isMac
  ? join(CONTENTS, "Frameworks", "Electron Framework.framework", "Versions", "A", "Electron Framework")
  : PROGRAM;

/**
 * The folder of the downloaded Electron. It throws when there is none, so a job without Electron fails. Importing the
 * `electron` package instead would download it in the middle of a test.
 */
function electronFolder(): string {
  const folder = join(dirname(createRequire(import.meta.url).resolve("electron/package.json")), "dist");
  if (!existsSync(join(folder, PROGRAM))) {
    throw new Error(`Electron isn't at ${folder}; run \`pnpm test:electron\` at the root, which downloads it`);
  }
  return folder;
}

/** Puts the app's code and the built packages that it needs in `folder`. */
function writeAppCode(folder: string): void {
  cpSync(APP_SOURCE, folder, { recursive: true });
  for (const name of APP_PACKAGES) {
    const target = join(folder, "node_modules", "@buildanagent", name);
    for (const part of ["package.json", "dist"]) {
      cpSync(join(PACKAGES, name, part), join(target, part), { recursive: true });
    }
  }
}

/** An app that runs from a folder, as during development. */
export function unpackedApp(scratch: string, name = "unpacked"): ElectronApp {
  const folder = join(scratch, name);
  writeAppCode(folder);
  return { program: join(electronFolder(), PROGRAM), args: [folder] };
}

/** An app that runs from a folder, whose harness has a watcher that ends with the app and kills nothing. */
export function appWithIdleWatcher(scratch: string): ElectronApp {
  const app = unpackedApp(scratch, "idle-watcher");
  const watcher = join(scratch, "idle-watcher", "node_modules/@buildanagent/harness/dist/permissions/check-watcher.js");
  if (!existsSync(watcher)) throw new Error(`The built watcher isn't at ${watcher}`);
  writeFileSync(watcher, 'import process from "node:process";\nprocess.stdin.resume();\n');
  return app;
}

/** Switches the `RunAsNode` fuse off in a copy of Electron. */
function blowRunAsNodeFuse(folder: string): void {
  // Electron's program holds this text, then a byte for the version of the format, one for the number of fuses, and
  // one for each fuse: "1" when it is on and "0" when it is off. `RunAsNode` is the first.
  const marker = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX";
  const file = join(folder, FUSED_FILE);
  const bytes = readFileSync(file);
  const start = bytes.indexOf(marker);
  const runAsNodeAt = start + marker.length + 2;
  if (start === -1 || bytes.indexOf(marker, runAsNodeAt) !== -1 || bytes[runAsNodeAt] !== Buffer.from("1")[0]) {
    throw new Error("Electron's RunAsNode fuse is not where this test looks for it, or is off already");
  }
  bytes.write("0", runAsNodeAt);
  writeFileSync(file, bytes);
  // macOS starts no program whose signature doesn't match its bytes. "-" signs without an identity.
  if (isMac)
    execFileSync("codesign", ["--force", "--deep", "--sign", "-", join(folder, "Electron.app")], { stdio: "pipe" });
}

/** An app as its users get it, with a copy of Electron of its own. */
export function packagedApp(scratch: string, { runAsNodeFuse }: { runAsNodeFuse: "on" | "off" }): ElectronApp {
  const folder = join(scratch, `packaged-${runAsNodeFuse}`);
  const code = join(scratch, `packaged-${runAsNodeFuse}-code`);
  writeAppCode(code);
  // Electron is about 260 MB, so where the file system can, the copy shares its data until a file changes. On macOS
  // Electron's frameworks hold relative links, which must keep leading into the copy.
  const mode = constants.COPYFILE_FICLONE;
  cpSync(electronFolder(), folder, { recursive: true, verbatimSymlinks: true, mode });
  packAsar(code, join(folder, RESOURCES, "app.asar"));
  if (runAsNodeFuse === "off") blowRunAsNodeFuse(folder);
  return { program: join(folder, PROGRAM), args: [] };
}
