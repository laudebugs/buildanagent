/**
 * How the runner starts Node from an Electron app. Unlike the tests in `electron/`, this one runs no Electron: a
 * stand-in for its `process` says what an app would, and the programs that an app passes on as text run in this Node.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join } from "node:path";
import process from "node:process";
import type { Readable, Writable } from "node:stream";
import { text } from "node:stream/consumers";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, test } from "vitest";
import { HarnessError } from "../../src/errors.js";
import { type CheckHost, findPrograms, programsFromText } from "../../src/permissions/check-programs.js";

const ELECTRON = { execPath: process.execPath, versions: { electron: "45.8.2" } };

/** An Electron app whose inner module answers like this when asked about the `RunAsNode` fuse. */
const appWithFuse = (isRunAsNodeEnabled: () => unknown): CheckHost => ({
  ...ELECTRON,
  _linkedBinding: (name) => {
    assert.equal(name, "electron_common_features");
    return { isRunAsNodeEnabled };
  },
});

const isFuseRefusal = (error: unknown) =>
  error instanceof HarnessError && error.code === "invalid_permission_config" && /RunAsNode fuse/.test(error.message);

/** One of the harness's programs as an app would read it: JavaScript, as in the built package. */
const builtProgram = (name: string) =>
  stripTypeScriptTypes(readFileSync(new URL(`../../src/permissions/${name}.ts`, import.meta.url), "utf8"));

const IN_ELECTRON = programsFromText(ELECTRON, {
  guard: builtProgram("check-guard"),
  entry: builtProgram("check-entry"),
  watcher: builtProgram("check-watcher"),
});
const CHECK_FOLDER = fileURLToPath(new URL("./fixtures/checks/electron/", import.meta.url));

/**
 * Starts the guard and the entry program from their texts, in a Node that says it is Electron. Give `input` only to a
 * program that reads it: on Linux, a process that ends with unread input resets the pipe.
 */
async function reportFromText(args: readonly string[], input = ""): Promise<string> {
  const versions = '{ ...process.versions, electron: "45.8.2" }';
  const standIn = `data:text/javascript,Object.defineProperty(process, "versions", { value: ${versions} })`;
  const flags = ["--permission", `--allow-fs-read=${CHECK_FOLDER}`, `--import=${standIn}`];
  const child = spawn(process.execPath, [...flags, ...IN_ELECTRON.checkArgs, ...args], {
    cwd: CHECK_FOLDER,
    env: IN_ELECTRON.env,
    stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
  });
  const [, , stderr, inputPipe, report] = child.stdio as unknown as [null, null, Readable, Writable, Readable];
  const closed = once(child, "close");
  stderr.resume();
  inputPipe.end(input);
  const reported = await text(report);
  assert.deepEqual(await closed, [0, null]);
  return reported;
}

describe("in an Electron app", () => {
  test("a new process gets the variable that makes it run as Node", async () => {
    const { env } = await findPrograms(appWithFuse(() => true));
    assert.deepEqual(env, { ELECTRON_RUN_AS_NODE: "1" });
  });

  test.each<[string, CheckHost]>([
    ["whose fuse is off", appWithFuse(() => false)],
    ["whose inner module fails", appWithFuse(() => assert.fail("no such binding"))],
    ["without that inner module", ELECTRON],
  ])("an app %s is refused, because a second copy of it could start", async (_name, host) => {
    await assert.rejects(findPrograms(host), isFuseRefusal);
  });

  test("the programs hold the wall when they start from text", async () => {
    assert.equal(await reportFromText(["--self-test", ...IN_ELECTRON.unreadableFiles]), "self_test\n");
  });

  test("a check can't open the archives of apps, and its environment doesn't show how it started", async () => {
    const report = await reportFromText([pathToFileURL(join(CHECK_FOLDER, "check.mjs")).href], "{}");
    const [kind, answer = ""] = report.split("\n");
    assert.equal(kind, "answer");
    assert.deepEqual(JSON.parse(JSON.parse(answer).reason), {
      noAsar: true,
      afterTurningItBack: "TypeError",
      startsAsNode: false,
    });
  });

  test("the watcher starts from text, and kills its process once the app's pipe closes", async () => {
    const { watcherArgs, watcherFolder } = IN_ELECTRON;
    assert.equal(watcherFolder, dirname(process.execPath));
    const watched = spawn(process.execPath, ["--eval", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    const watchedExit = once(watched, "exit");
    const watcher = spawn(process.execPath, ["--permission", ...watcherArgs, String(watched.pid)], {
      stdio: ["pipe", "ignore", "ignore"],
    });
    const watcherExit = once(watcher, "exit");
    watcher.stdin.end();
    assert.deepEqual(await watchedExit, [null, "SIGKILL"]);
    assert.deepEqual(await watcherExit, [0, null]);
  });
});

test("under Node the programs start from their files, with nothing in the environment", async () => {
  const { checkArgs, env } = await findPrograms({ execPath: process.execPath, versions: {} });
  assert.ok(checkArgs.some((argument) => argument.startsWith("--allow-fs-read=")));
  assert.deepEqual(env, {});
});
