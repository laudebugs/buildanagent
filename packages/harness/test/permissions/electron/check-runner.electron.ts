/**
 * `createCheckRunner()` in a real Electron app. `pnpm test:electron` at the root runs this file, and `pnpm test` leaves
 * it out, because it needs the Electron program, a large download, and the built packages.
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
import { attemptsThatDidNot, type Escapes, setUpEscapes } from "../escapes.js";
import { type ElectronApp, packagedApp, unpackedApp } from "./apps.js";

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

/** What an app says, one message for each step. */
interface AppMessage {
  readonly isRunning?: true;
  readonly result?: { readonly status: string; readonly verdict?: string; readonly reason: string };
  readonly refusal?: { readonly code: string; readonly message: string };
  /** How many processes the app had started by the end. */
  readonly startedProcesses?: number;
}

const { ELECTRON_RUN_AS_NODE: _, ...ENVIRONMENT } = process.env;

const started: ChildProcess[] = [];
afterEach(() => {
  // Ends the app of a test that failed, and does nothing to one that has ended.
  for (const app of started.splice(0)) app.kill("SIGKILL");
});

/** A check, and what it judges. */
interface CheckRun {
  readonly file: string;
  readonly tool?: string;
  readonly evidence?: unknown;
}

// Linux has no display in CI, and the app opens no window.
const DISPLAY_ARGS = process.platform === "linux" ? ["--ozone-platform=headless"] : [];

/** Starts an app that runs one check. */
function startApp({ program, args }: ElectronApp, { file, tool = "t", evidence = null }: CheckRun) {
  const task = {
    options: { file, timeoutMs: PATIENT_MS },
    input: { call: { tool, input: {} }, evidence },
  };
  const app = spawn(program, [...args, ...DISPLAY_ARGS, `--user-data-dir=${join(scratch, "user-data")}`], {
    env: { ...ENVIRONMENT, CHECK_TASK: JSON.stringify(task) },
    stdio: ["ignore", "pipe", "inherit"],
  });
  started.push(app);
  return app;
}

/** Runs one check in an app, and gives the app's last message once it has ended. */
async function lastMessageOf(app: ElectronApp, check: CheckRun): Promise<AppMessage> {
  const running = startApp(app, check);
  const [output, [exitCode]] = await Promise.all([text(running.stdout as Readable), once(running, "exit")]);
  assert.equal(exitCode, 0, output);
  return JSON.parse(output.trim().split("\n").at(-1) as string) as AppMessage;
}

/** How many checks and watchers of an app still run. */
function restrictedProcessesOf({ program }: ElectronApp): number {
  const processes = execFileSync("ps", ["-A", "-ww", "-o", "command="], { encoding: "utf8", maxBuffer: 2 ** 26 });
  return processes.split(`${program} --permission`).length - 1;
}

/** Waits until this many checks and watchers of an app run, and fails after ten seconds. */
async function waitForRestricted(app: ElectronApp, count: number): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (restrictedProcessesOf(app) !== count) {
    assert.ok(Date.now() < deadline, `${restrictedProcessesOf(app)} checks and watchers run, not ${count}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe.each([
  ["an app that runs from a folder", () => unpacked],
  ["a packaged app", () => packaged],
])("in %s", (_name, appOf) => {
  test("a check that the main process starts gives its verdict, and sees no trace of Electron's variable", async () => {
    const { result, startedProcesses } = await lastMessageOf(appOf(), { file: checkFile("electron") });
    assert.ok(result?.verdict === "YES", JSON.stringify(result));
    assert.deepEqual(JSON.parse(result.reason), {
      noAsar: true,
      afterTurningItBack: "TypeError",
      startsAsNode: false,
    });
    assert.equal(startedProcesses, 4, "a check and a watcher each for the self-test and the run");
  });

  test("each way out is refused in a check", async () => {
    const { result } = await lastMessageOf(appOf(), escapes);
    assert.ok(result?.status === "verdict", JSON.stringify(result));
    assert.deepEqual(attemptsThatDidNot("ERR_ACCESS_DENIED", result.reason), []);
  });

  test("an endless check ends soon after its app is killed", async () => {
    const app = appOf();
    const running = startApp(app, { file: checkFile("misbehaves"), tool: "loops" });
    // The runner's self-test starts two processes as well. They are gone when the app says that the run has begun.
    await once(running.stdout as Readable, "data");
    await waitForRestricted(app, 2);
    running.kill("SIGKILL");
    await waitForRestricted(app, 0);
  });
});

/** Starts an app's program the way the runner does, as Node. */
const startAsNode = ({ program }: ElectronApp, args: readonly string[]) =>
  execFileSync(program, args, {
    cwd: scratch,
    env: { ...ENVIRONMENT, ELECTRON_RUN_AS_NODE: "1" },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });

test("each way out works in Electron without the wall", () => {
  assert.deepEqual(attemptsThatDidNot("done", startAsNode(unpacked, escapes.unguardedArgs)), [
    // No process has the number that this attempt uses. Without the wall it gets as far as looking for one.
    ["process._debugProcess", "ESRCH"],
  ]);
});

describe("in an app with its RunAsNode fuse off", () => {
  test("the runner is refused with a clear error, and no second copy of the app starts", async () => {
    const { refusal, startedProcesses } = await lastMessageOf(withFuseOff, escapes);
    assert.equal(refusal?.code, "invalid_permission_config");
    assert.match(refusal.message, /this Electron app has its RunAsNode fuse off/);
    assert.equal(startedProcesses, 0);
  });

  test("its program can't start as Node, and opens a second copy instead", () => {
    startAsNode(withFuseOff, DISPLAY_ARGS);
    assert.equal(existsSync(join(scratch, "second-copy.txt")), true);
  });
});
