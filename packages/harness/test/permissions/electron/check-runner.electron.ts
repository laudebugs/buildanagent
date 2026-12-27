/**
 * `createCheckRunner()` in a real Electron app. `pnpm test:electron` at the root runs this file, and `pnpm test` leaves
 * it out, because it needs the built packages and the Electron program, which is a large download.
 */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import type { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, test, vi } from "vitest";
import { testEnv } from "../../sandbox/home.js";
import { attemptsNotEndingIn, type Escapes, setUpEscapes } from "../escapes.js";
import { appWithIdleWatcher, type ElectronApp, packagedApp, unpackedApp } from "./apps.js";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
// Long enough for every check here that ends, so a busy computer never turns one into a timeout.
const PATIENT_MS = 30_000;

const checkFile = (name: string) => fileURLToPath(new URL(`../fixtures/checks/${name}/check.mjs`, import.meta.url));

let scratch: string;
let escapes: Escapes;
let unpacked: ElectronApp;
let packaged: ElectronApp;
let withFuseOff: ElectronApp;
beforeAll(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "check-runner-electron-")));
  escapes = setUpEscapes(scratch);
  unpacked = unpackedApp(scratch);
  packaged = packagedApp(scratch, { runAsNodeFuse: "on" });
  withFuseOff = packagedApp(scratch, { runAsNodeFuse: "off" });
});
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** What an app says before it ends. */
interface AppMessage {
  readonly result?: { readonly status: string; readonly verdict?: string; readonly reason: string };
  readonly refusal?: { readonly code: string; readonly message: string };
  /** How many processes the app had started by the end. */
  readonly startedProcesses?: number;
}

const started: ChildProcess[] = [];
afterEach(() => {
  // Ends the app of a test that failed, and does nothing to one that has ended.
  for (const child of started.splice(0)) child.kill("SIGKILL");
});

/** A check, and what it judges. */
interface CheckRun {
  readonly file: string;
  readonly tool?: string;
  readonly evidence?: unknown;
}

// Linux has no display in CI, and the app opens no window.
const DISPLAY_ARGS = process.platform === "linux" ? ["--ozone-platform=headless"] : [];

/** The arguments of a start that opens the app. Its profile goes into the scratch folder, not the developer's own. */
const windowArgs = () => [...DISPLAY_ARGS, `--user-data-dir=${join(scratch, "user-data")}`];

/** Starts an app that runs one check. */
function startApp({ program, args }: ElectronApp, { file, tool = "t", evidence = null }: CheckRun) {
  const task = {
    options: { file, timeoutMs: PATIENT_MS },
    input: { call: { tool, input: {} }, evidence },
  };
  const child = spawn(program, [...args, ...windowArgs()], {
    env: testEnv([], { CHECK_TASK: JSON.stringify(task) }),
    stdio: ["ignore", "pipe", "inherit"],
  });
  started.push(child);
  return child;
}

/** Runs one check in an app, and gives what the app said once it has ended. */
async function messageOf(app: ElectronApp, check: CheckRun): Promise<AppMessage> {
  const child = startApp(app, check);
  const [output, [exitCode]] = await Promise.all([text(child.stdout as Readable), once(child, "exit")]);
  assert.equal(exitCode, 0, output);
  return JSON.parse(output) as AppMessage;
}

/** A check or a watcher that runs. */
interface RestrictedProcess {
  readonly pid: number;
  /** How long it has used a processor, in seconds. */
  readonly busySeconds: number;
}

/** The checks and watchers of an app that still run. */
function restrictedProcessesOf({ program }: ElectronApp): RestrictedProcess[] {
  const columns = ["-o", "pid=", "-o", "time=", "-o", "command="];
  const processes = execFileSync("ps", ["-A", "-ww", ...columns], { encoding: "utf8", maxBuffer: 2 ** 26 });
  return processes.split("\n").flatMap((line) => {
    // Such as "  4711   0:02.13 /path/to/electron --permission ...". Linux writes the time as "00:00:02".
    const [, pid, time, command] = /^ *(\d+) +([\d:.]+) (.*)$/.exec(line) ?? [];
    if (time === undefined || !command?.startsWith(`${program} --permission`)) return [];
    const busySeconds = time.split(":").reduce((total, part) => total * 60 + Number(part), 0);
    return [{ pid: Number(pid), busySeconds }];
  });
}

/** Waits until the checks and watchers of an app are as `isReached` wants, and fails after `limitMs`. */
async function waitForRestricted(
  app: ElectronApp,
  isReached: (processes: readonly RestrictedProcess[]) => boolean,
  limitMs: number,
): Promise<void> {
  const deadline = Date.now() + limitMs;
  for (;;) {
    const processes = restrictedProcessesOf(app);
    if (isReached(processes)) return;
    assert.ok(Date.now() < deadline, `still waiting with ${JSON.stringify(processes)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const isBusyFor = (seconds: number) => (processes: readonly RestrictedProcess[]) =>
  processes.some(({ busySeconds }) => busySeconds >= seconds);

/** Kills an app while its check is in an endless loop, and then does `afterwards`. */
async function killDuringEndlessCheck(app: ElectronApp, afterwards: () => Promise<void>): Promise<void> {
  const child = startApp(app, { file: checkFile("misbehaves"), tool: "loops" });
  try {
    // A check that hasn't read its input yet ends by itself with the app. Only the loop takes this much time.
    await waitForRestricted(app, isBusyFor(2), PATIENT_MS);
    child.kill("SIGKILL");
    await afterwards();
  } finally {
    // The app goes first, so it can't start another process.
    child.kill("SIGKILL");
    for (const { pid } of restrictedProcessesOf(app)) killIfRunning(pid);
  }
}

function killIfRunning(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

describe.each([
  ["an app that runs from a folder", () => unpacked],
  ["a packaged app", () => packaged],
])("in %s", (_name, appOf) => {
  test("a check that the main process starts gives its verdict, and sees no trace of Electron's variable", async () => {
    const { result, startedProcesses } = await messageOf(appOf(), { file: checkFile("electron") });
    assert.ok(result?.verdict === "YES", JSON.stringify(result));
    assert.deepEqual(JSON.parse(result.reason), {
      noAsar: true,
      afterTurningItBack: "TypeError",
      startsAsNode: false,
    });
    assert.equal(startedProcesses, 4, "a check and a watcher each for the self-test and the run");
  });

  test("each way out is refused in a check", async () => {
    const { result } = await messageOf(appOf(), escapes);
    assert.ok(result?.status === "verdict", JSON.stringify(result));
    assert.deepEqual(attemptsNotEndingIn("ERR_ACCESS_DENIED", result.reason), []);
  });

  test("an endless check ends soon after its app is killed", async () => {
    const app = appOf();
    await killDuringEndlessCheck(app, () => waitForRestricted(app, (processes) => processes.length === 0, 10_000));
  });
});

test("an endless check goes on after its app when the watcher does nothing", async () => {
  const app = appWithIdleWatcher(scratch);
  await killDuringEndlessCheck(app, () => waitForRestricted(app, isBusyFor(5), PATIENT_MS));
});

/** Starts an app's program the way the runner does, as Node. */
const startAsNode = ({ program }: ElectronApp, args: readonly string[]) =>
  execFileSync(program, args, {
    cwd: scratch,
    env: testEnv([], { ELECTRON_RUN_AS_NODE: "1" }),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });

test("each way out works in Electron without the wall", () => {
  assert.deepEqual(attemptsNotEndingIn("done", startAsNode(unpacked, escapes.unguardedArgs)), [
    // No process has the number that this attempt uses. Without the wall it gets as far as looking for one.
    ["process._debugProcess", "ESRCH"],
  ]);
});

describe("in an app with its RunAsNode fuse off", () => {
  test("the runner is refused with a clear error, and no second copy of the app starts", async () => {
    const { refusal, startedProcesses } = await messageOf(withFuseOff, escapes);
    assert.equal(refusal?.code, "invalid_permission_config");
    assert.match(refusal.message, /this Electron app has its RunAsNode fuse off/);
    assert.equal(startedProcesses, 0);
  });

  test("its program can't start as Node, and opens a second copy instead", () => {
    startAsNode(withFuseOff, windowArgs());
    assert.equal(existsSync(join(scratch, "second-copy.txt")), true);
  });
});
