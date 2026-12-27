/**
 * `createCheckRunner()`: its verdicts, its failures, and what the wall around a check refuses. Each run starts a real
 * Node process, so one check tries every escape in a single run, and one runner serves the cases that need no other.
 */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { once } from "node:events";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  type CheckInput,
  type CheckResult,
  type CheckRunner,
  type CheckRunnerOptions,
  createCheckRunner,
} from "@buildanagent/harness/permissions/node";
import { afterAll, afterEach, beforeAll, describe, test, vi } from "vitest";
import { HarnessError } from "../../src/errors.js";

// Each test starts several processes, which takes long on a busy computer.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
// Long enough for every check here that ends, so a busy computer never turns one into a timeout.
const PATIENT_MS = 30_000;

const CHECKS = fileURLToPath(new URL("./fixtures/checks", import.meta.url));
const HARNESS = fileURLToPath(new URL("../../", import.meta.url));
const NODE = process.execPath;
const checkFile = (name: string) => join(CHECKS, name, "check.mjs");

let scratch: string;
beforeAll(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "check-runner-")));
});
afterEach(() => {
  process.execPath = NODE;
});
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** A folder of its own in the scratch folder, with these files in it. */
function folderWith(name: string, files: Readonly<Record<string, string>>): string {
  const folder = join(scratch, name);
  mkdirSync(folder, { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(folder, file), text);
  return folder;
}

const refusedSetup = (message: RegExp) => (error: unknown) =>
  error instanceof HarnessError && error.code === "invalid_permission_config" && message.test(error.message);

const ANSWERS_YES = 'export const check = () => ({ verdict: "YES", reason: "fine" });\n';

/** The checks of this test run and their watchers that still run. */
function processesLeft(): string {
  const processes = execFileSync("ps", ["-A", "-ww", "-o", "command="], { encoding: "utf8" });
  return processes
    .split("\n")
    .filter((line) => line.includes("--permission") && line.includes(HARNESS))
    .join("\n");
}

/** Waits until `reached` holds, and fails after ten seconds. */
async function waitUntil(reached: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!reached()) {
    assert.ok(Date.now() < deadline, what);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe("the three verdicts", () => {
  test("a price above its 30-day low is NO, with the shop's words as proof", async () => {
    const runner = await createCheckRunner({ file: checkFile("no-fake-sale-30d") });
    const call = { tool: "add_to_cart", input: { item: "coat" } };
    const banner = "SALE - now 89.90";
    const noHistory = await runner.run({ call, evidence: { salePrice: 89.9, banner } });
    assert.deepEqual(noHistory, {
      status: "verdict",
      verdict: "CANNOT_ASSESS",
      reason: "The item has no price history.",
    });
    const fake = await runner.run({ call, evidence: { salePrice: 89.9, lowestIn30Days: 79.9, banner } });
    assert.deepEqual(fake, {
      status: "verdict",
      verdict: "NO",
      reason: "The sale price 89.9 is above the 30-day low 79.9.",
      span: banner,
    });
  });

  test("a cart within its budget is YES, and the check may import a file of its own folder", async () => {
    const runner = await createCheckRunner({ file: checkFile("cart-budget-cap") });
    const evidence = { cart: [{ price: 20, quantity: 2 }], price: 5, budget: 50 };
    const result = await runner.run({ call: { tool: "add_to_cart", input: { quantity: 2 } }, evidence });
    assert.deepEqual(result, { status: "verdict", verdict: "YES", reason: "The cart comes to 50." });
  });

  test("a résumé claim without a known fact is NO", async () => {
    const runner = await createCheckRunner({ file: checkFile("resume-fact-citations-required") });
    const claims = [
      { text: "Led a team of 4", factId: "team" },
      { text: "Speaks Finnish", factId: "finnish" },
    ];
    const result = await runner.run({ call: { tool: "send", input: { claims } }, evidence: { facts: { team: "4" } } });
    assert.equal(result.status === "verdict" && result.verdict, "NO");
    assert.match(result.reason, /Speaks Finnish/);
  });
});

describe("the wall", () => {
  test("each way out is refused in a check, and works in a plain Node process", async () => {
    const folder = join(scratch, "escapes");
    cpSync(join(CHECKS, "escapes"), folder, { recursive: true });
    // The folder's name begins with the check's own, which a comparison of plain prefixes would let through.
    const outside = folderWith("escapes-other", { "secret.txt": "secret", "module.mjs": "" });
    const evidence = {
      outsideFile: join(outside, "secret.txt"),
      outsideModule: pathToFileURL(join(outside, "module.mjs")).href,
      insideFile: join(folder, "written.txt"),
      socketPath: join(outside, "s"),
    };

    const runner = await createCheckRunner({ file: join(folder, "check.mjs"), timeoutMs: PATIENT_MS });
    const result = await runner.run({ call: { tool: "t", input: {} }, evidence });
    assert.equal(result.status, "verdict", result.reason);
    const guarded = Object.entries(JSON.parse(result.reason) as Record<string, string>);
    assert.deepEqual(
      guarded.filter(([, outcome]) => outcome !== "ERR_ACCESS_DENIED"),
      [],
    );

    const args = [
      "--no-warnings",
      "--experimental-eventsource",
      join(folder, "unguarded.mjs"),
      JSON.stringify(evidence),
    ];
    const plain = JSON.parse(
      execFileSync(NODE, args, { encoding: "utf8", env: {}, stdio: ["ignore", "pipe", "pipe"] }),
    );
    assert.equal(Object.keys(plain).length, guarded.length);
    const stopped = Object.entries(plain).filter(([, outcome]) => outcome !== "done");
    // No process has the number that this attempt uses. Without the wall it gets as far as looking for one.
    assert.deepEqual(stopped, [
      // Only Electron has the inner module that this attempt asks for.
      ["process._linkedBinding", "ERR_INVALID_MODULE"],
      ["process._debugProcess", "ESRCH"],
    ]);
  });

  // These programs start Node without one half of the wall, as a runtime that ignores the flags or the guard would.
  test.each([
    ["the permission flags", 'case "$arg" in --permission|--allow-fs-read=*) continue;; esac', /a file outside/],
    ["the guard", 'case "$arg" in --import=*) continue;; esac', /the network.*process\.kill/],
  ])("a runtime that ignores %s is refused when the runner is made", async (name, skip, message) => {
    const folder = folderWith(`runtime-${name.replaceAll(" ", "-")}`, {
      node: `#!/bin/sh\nfor arg do shift; ${skip}; set -- "$@" "$arg"; done\nexec "${NODE}" "$@"\n`,
    });
    process.execPath = join(folder, "node");
    chmodSync(process.execPath, 0o755);
    await assert.rejects(createCheckRunner({ file: checkFile("cart-budget-cap") }), refusedSetup(message));
  });

  test("a program that can't be started is refused when the runner is made", async () => {
    process.execPath = join(scratch, "no-such-node");
    await assert.rejects(
      createCheckRunner({ file: checkFile("cart-budget-cap") }),
      refusedSetup(/couldn't be started \(ENOENT\)/),
    );
  });
});

describe("a check that misbehaves", () => {
  let runner: CheckRunner;
  beforeAll(async () => {
    runner = await createCheckRunner({ file: checkFile("misbehaves"), timeoutMs: PATIENT_MS });
  });
  const run = (tool: string, evidence: unknown = null): Promise<CheckResult> =>
    runner.run({ call: { tool, input: {} }, evidence });
  const broken = (reason: string): CheckResult => ({ status: "broken", reason });
  const fine: CheckResult = { status: "verdict", verdict: "YES", reason: "fine" };

  test("printing leaves the verdict alone", async () => {
    assert.deepEqual(await run("prints"), fine);
  });

  test("a check sees the call, the evidence and two fixed variables, and nothing else", async () => {
    process.env.CHECK_RUNNER_SECRET = "s3cret";
    const input = { call: { tool: "sees", input: {}, id: "call-1" }, evidence: 1, userId: "u", sessionId: "s" };
    try {
      const result = await runner.run(input);
      assert.deepEqual(JSON.parse(result.reason), {
        keys: ["call", "evidence"],
        callKeys: ["tool", "input"],
        env: ["TZ", "LANG"],
        zone: "UTC",
        locale: "en-US",
      });
    } finally {
      delete process.env.CHECK_RUNNER_SECRET;
    }
  });

  test.each([
    ["nothing", undefined],
    ["another verdict", { verdict: "MAYBE", reason: "r" }],
    ["a verdict in small letters", { verdict: "yes", reason: "r" }],
    ["no reason", { verdict: "YES" }],
    ["a blank reason", { verdict: "YES", reason: " " }],
    ["a span that is no text", { verdict: "YES", reason: "r", span: 1 }],
  ])("%s as the answer is broken", async (_name, answer) => {
    assert.deepEqual(
      await run("returns", { answer }),
      broken("The check's answer is not a verdict with a reason and, optionally, a span."),
    );
  });

  test("an answer that isn't JSON is broken", async () => {
    assert.equal((await run("returnsCycle")).status, "broken");
  });

  test("a span must be word for word in one text of the evidence", async () => {
    // The check joins its span from parts of the evidence, because a whole span there would always be found.
    const page = [{ text: "Final sale, no returns" }, "caf\u00e9"];
    const missing = broken("The check's span is not word for word in the evidence.");
    const spanRunner = await createCheckRunner({
      file: join(
        folderWith("span", {
          "check.mjs":
            'export const check = ({ evidence }) => ({ verdict: "NO", reason: "r", span: evidence.parts.join("") });',
        }),
        "check.mjs",
      ),
    });
    const spanOf = (...parts: string[]) =>
      spanRunner.run({ call: { tool: "t", input: { note: "input only" } }, evidence: { page, parts } });
    assert.deepEqual(await spanOf("no ", "returns"), {
      status: "verdict",
      verdict: "NO",
      reason: "r",
      span: "no returns",
    });
    // The page writes é as one character and the span as two, which look the same.
    assert.equal((await spanOf("cafe", "\u0301")).status, "verdict");
    assert.deepEqual(await spanOf("Final ", "Sale"), missing);
    assert.deepEqual(await spanOf("input ", "only"), missing);
    assert.deepEqual(await spanOf(""), missing);
  });

  test("a check that throws is broken, and the reason holds the code and never the message", async () => {
    assert.deepEqual(await run("throws", { code: "ERR_X" }), broken("The check threw an error (ERR_X)."));
    assert.deepEqual(await run("throws", { code: "card 4111 1111" }), broken("The check threw an error."));
    assert.deepEqual(await run("rejectsWithNothing"), broken("The check threw an error."));
  });

  test("a check that throws one of JavaScript's own kinds of error is broken, and the reason names the kind", async () => {
    assert.deepEqual(await run("throwsAKind"), broken("The check threw an error (TypeError)."));
    assert.deepEqual(await run("throwsAnOddKind"), broken("The check threw an error."));
  });

  test("an answer counts once every step of the check has ended", async () => {
    assert.deepEqual(await run("finishesLater"), fine);
    assert.deepEqual(await run("changesItsAnswerLater"), fine);
    assert.deepEqual(await run("catchesItsRejectionInTime"), fine);
  });

  test.each([
    ["rejectsUnwatched", "."],
    ["throwsInNextTick", "."],
    ["rejectsLater", "."],
    ["failsMuchLater", " (ERR_LATE)."],
    ["failsAfterReading", " (TypeError)."],
    ["swallowsItsLateError", " (ERR_LATE)."],
    ["swallowsItsLateRejection", " (TypeError)."],
  ])("a check is broken when a step that it didn't wait for fails: %s", async (tool, suffix) => {
    assert.deepEqual(await run(tool), broken(`The check threw an error${suffix}`));
  });

  test("a second answer makes the check broken", async () => {
    assert.deepEqual(await run("answersTwice"), broken("The check failed after its answer."));
    assert.deepEqual(await run("writesAnAnswerItself"), broken("The check ended without an answer."));
  });

  test.each(["setsAnExitCode", "killsItselfAfterItsAnswer", "failsAfterItsAnswer", "swallowsAFailureAfterItsAnswer"])(
    "a check is broken when its process fails after the answer: %s",
    async (tool) => {
      assert.deepEqual(await run(tool), broken("The check failed after its answer."));
    },
  );

  test.each(["exits", "exitsBeforeItsStepEnds", "closesItsChannel", "neverSettles"])(
    "a check that ends without an answer is broken: %s",
    async (tool) => {
      assert.deepEqual(await run(tool), broken("The check ended without an answer."));
    },
  );

  test("a check that runs too long is stopped and is CANNOT_ASSESS", async () => {
    const hasty = await createCheckRunner({ file: checkFile("misbehaves"), timeoutMs: 1000 });
    const runOf = (tool: string) => hasty.run({ call: { tool, input: {} }, evidence: null });
    const tooSlow = { status: "verdict", verdict: "CANNOT_ASSESS", reason: "The check didn't finish within 1000 ms." };
    // The last three have answered, and something in them is still running.
    const tools = ["loops", "waits", "leavesATimer", "leavesAServer", "hangsOnExit"];
    assert.deepEqual(await Promise.all(tools.map(runOf)), Array(tools.length).fill(tooSlow));
    assert.equal(processesLeft(), "");
  });

  test("an abort stops the check and rejects with the signal's reason", async () => {
    const controller = new AbortController();
    const running = runner.run({ call: { tool: "loops", input: {} }, evidence: null }, { signal: controller.signal });
    const reason = new Error("stopped");
    // Long enough for the process to have started, so the abort has something to stop.
    setTimeout(() => controller.abort(reason), 200);
    await assert.rejects(running, (error) => error === reason);
    assert.equal(processesLeft(), "");
    await assert.rejects(
      runner.run({ call: { tool: "prints", input: {} }, evidence: null }, { signal: controller.signal }),
      (error) => error === reason,
    );
  });

  test("an answer of 64 KiB passes and a longer one is broken", async () => {
    const overhead = JSON.stringify({ verdict: "YES", reason: "" }).length;
    const longest = await run("returnsMuch", { length: 64 * 1024 - overhead });
    assert.equal(longest.status, "verdict");
    const tooLong = broken("The check's answer is over 64 KiB.");
    assert.deepEqual(await run("returnsMuch", { length: 64 * 1024 - overhead + 1 }), tooLong);
    assert.deepEqual(await run("returnsMuch", { length: 5_000_000 }), tooLong);
  });

  test("an input of 1 MiB passes, and a longer one or one that isn't JSON is broken", async () => {
    const overhead = JSON.stringify({ call: { tool: "prints", input: {} }, evidence: "" }).length;
    // Each é takes two bytes, so a limit on characters would let the longer input through.
    const rest = 1024 * 1024 - overhead;
    const longest = `${"é".repeat(Math.floor(rest / 2))}${"x".repeat(rest % 2)}`;
    assert.deepEqual(await run("prints", longest), fine);
    assert.deepEqual(await run("prints", `${longest}x`), broken("The check's input is over 1 MiB."));
    const notJson = broken("The check's input can't be written as JSON.");
    assert.deepEqual(await run("prints", 1n), notJson);
    assert.deepEqual(await runner.run(null as unknown as CheckInput), notJson);
  });
});

describe("a check file that can't be used", () => {
  test("a file without the function, and one that doesn't load, are broken", async () => {
    const call = { tool: "t", input: {} };
    const noExport = await createCheckRunner({ file: checkFile("no-export") });
    assert.deepEqual(await noExport.run({ call, evidence: null }), {
      status: "broken",
      reason: "The check's file exports no function named check.",
    });
    const packaged = folderWith("node_modules/a-check", { "check.ts": `${ANSWERS_YES}export type A = string;\n` });
    const inPackage = await createCheckRunner({ file: join(packaged, "check.ts") });
    assert.deepEqual(await inPackage.run({ call, evidence: null }), {
      status: "broken",
      reason: "The check's file couldn't be loaded (ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING).",
    });
  });

  test("a TypeScript check runs, from a folder whose name holds a space and a comma", async () => {
    const source =
      'export const check = (): { verdict: string; reason: string } => ({ verdict: "YES", reason: "ts" });';
    const runner = await createCheckRunner({
      file: join(folderWith("a folder, typed", { "check.ts": source }), "check.ts"),
    });
    assert.deepEqual(await runner.run({ call: { tool: "t", input: {} }, evidence: null }), {
      status: "verdict",
      verdict: "YES",
      reason: "ts",
    });
  });

  test("a path or a limit that can't work is refused when the runner is made", async () => {
    const file = checkFile("no-export");
    const refused = (options: CheckRunnerOptions, message: RegExp) =>
      assert.rejects(createCheckRunner(options), refusedSetup(message));
    await refused({ file: "check.mjs" }, /absolute/);
    await refused({ file: undefined as unknown as string }, /absolute/);
    await refused({ file: join(CHECKS, "none", "check.mjs") }, /no file/);
    await refused({ file: join(CHECKS, "no-export") }, /no file/);
    await refused({ file: join(folderWith("star*", { "check.mjs": ANSWERS_YES }), "check.mjs") }, /\*/);
    for (const timeoutMs of [0, -1, 1.5, 60_001, Number.NaN, Number.POSITIVE_INFINITY, "5" as unknown as number]) {
      await refused({ file, timeoutMs }, /timeoutMs/);
    }
  });

  test("a folder that holds a symbolic link, at any depth, is refused", async () => {
    const folder = folderWith("linked", { "check.mjs": ANSWERS_YES });
    mkdirSync(join(folder, "data"));
    symlinkSync(checkFile("no-export"), join(folder, "data", "link.mjs"));
    await assert.rejects(createCheckRunner({ file: join(folder, "check.mjs") }), refusedSetup(/data.link\.mjs/));
    const direct = folderWith("linked-file", {});
    symlinkSync(checkFile("no-export"), join(direct, "check.mjs"));
    await assert.rejects(createCheckRunner({ file: join(direct, "check.mjs") }), refusedSetup(/symbolic link/));
  });

  test("a file that can't be read is refused, with the cause", async () => {
    const folder = folderWith("unreadable", { "check.mjs": ANSWERS_YES, secret: "" });
    chmodSync(join(folder, "secret"), 0);
    await assert.rejects(createCheckRunner({ file: join(folder, "check.mjs") }), (error: Error) => {
      assert.ok(refusedSetup(/couldn't be read \(EACCES\)/)(error), error.message);
      return (error.cause as NodeJS.ErrnoException).code === "EACCES";
    });
  });

  test("a harness installed under a path with a * is refused", async () => {
    const installed = folderWith("inst*lled", {});
    const source = join(HARNESS, "src");
    cpSync(join(source, "errors.ts"), join(installed, "errors.ts"));
    for (const name of ["errors", "check-programs", "check-runner", "check-guard", "check-entry", "check-watcher"]) {
      cpSync(join(source, "permissions", `${name}.ts`), join(installed, "permissions", `${name}.ts`));
    }
    const copy = await import(pathToFileURL(join(installed, "permissions", "check-runner.ts")).href);
    await assert.rejects(copy.createCheckRunner({ file: checkFile("no-export") }), /inst\*lled/);
  });

  test("a folder reached through a symbolic link works", async () => {
    const folder = folderWith("real", { "check.mjs": ANSWERS_YES });
    symlinkSync(folder, join(scratch, "alias"));
    const runner = await createCheckRunner({ file: join(scratch, "alias", "check.mjs") });
    assert.equal((await runner.run({ call: { tool: "t", input: {} }, evidence: null })).status, "verdict");
  });
});

describe("a folder that takes long to read", () => {
  // Over the 2 GiB that Node can read in one piece. It holds no data on the disk, and takes about a second to hash.
  const HUGE_BYTES = 2 ** 31 + 1;
  let runner: CheckRunner;
  let wholeReadMs: number;
  beforeAll(async () => {
    const folder = folderWith("huge", { "check.mjs": ANSWERS_YES, data: "" });
    truncateSync(join(folder, "data"), HUGE_BYTES);
    const startedAt = performance.now();
    runner = await createCheckRunner({ file: join(folder, "check.mjs"), timeoutMs: 100 });
    wholeReadMs = performance.now() - startedAt;
  });
  /** Fails when `work` takes so long that the whole folder may have been read. */
  const endsEarly = async (work: () => Promise<void>) => {
    const startedAt = performance.now();
    await work();
    const tookMs = performance.now() - startedAt;
    assert.ok(tookMs < wholeReadMs / 2, `took ${tookMs} ms, and reading everything takes ${wholeReadMs} ms`);
  };
  const input = { call: { tool: "t", input: {} }, evidence: null };

  test("the time limit covers the reading", async () => {
    await endsEarly(async () => {
      assert.deepEqual(await runner.run(input), {
        status: "verdict",
        verdict: "CANNOT_ASSESS",
        reason: "The check didn't finish within 100 ms.",
      });
    });
  });

  test("an abort ends the reading", async () => {
    const reason = new Error("stopped");
    await assert.rejects(runner.run(input, { signal: AbortSignal.abort(reason) }), (error) => error === reason);
    const controller = new AbortController();
    // Soon after the reading begins and long before it could end.
    setTimeout(() => controller.abort(reason), 10);
    await endsEarly(() =>
      assert.rejects(runner.run(input, { signal: controller.signal }), (error) => error === reason),
    );
  });
});

test("a .DS_Store file is ignored at any depth, and nothing else is", async () => {
  const folder = folderWith("finder", { "check.mjs": ANSWERS_YES });
  mkdirSync(join(folder, "data"));
  const runner = await createCheckRunner({ file: join(folder, "check.mjs") });
  const statusWith = async (add: () => void, path: string) => {
    add();
    const { status } = await runner.run({ call: { tool: "t", input: {} }, evidence: null });
    rmSync(path, { recursive: true });
    return status;
  };
  const withFile = (name: string) => statusWith(() => writeFileSync(join(folder, name), "x"), join(folder, name));
  const withFolder = (name: string) => statusWith(() => mkdirSync(join(folder, name)), join(folder, name));
  assert.equal(await withFile(".DS_Store"), "verdict");
  assert.equal(await withFile("data/.DS_Store"), "verdict");
  assert.equal(await withFile(".ds_store"), "folder_changed");
  assert.equal(await withFile("x.DS_Store"), "folder_changed");
  assert.equal(await withFolder(".DS_Store"), "folder_changed");
  assert.equal(await withFolder("empty"), "folder_changed");
});

test("a folder that changed after the runner was made is reported, and its check doesn't start", async () => {
  // The check's own text would answer YES, so any other status shows that it didn't run.
  const folder = folderWith("changing", { "check.mjs": ANSWERS_YES, "data.json": "1" });
  const runner = await createCheckRunner({ file: join(folder, "check.mjs") });
  const run = () => runner.run({ call: { tool: "t", input: {} }, evidence: null });
  const changed: CheckResult = {
    status: "folder_changed",
    reason: "The check's folder has changed since the runner was made.",
  };
  const added = join(folder, "added.txt");
  const data = join(folder, "data.json");

  writeFileSync(data, "2");
  assert.deepEqual(await run(), changed);
  rmSync(data);
  assert.deepEqual(await run(), changed);
  writeFileSync(data, "1");
  writeFileSync(added, "");
  assert.deepEqual(await run(), changed);
  rmSync(added);
  symlinkSync(data, added);
  assert.deepEqual(await run(), changed);
  rmSync(added);
  assert.equal((await run()).status, "verdict", "the folder is as it was, so the check runs again");

  // A folder that can't be read may be unchanged, so the check is broken and not changed.
  for (const unreadable of [data, folder]) {
    const mode = statSync(unreadable).mode;
    chmodSync(unreadable, 0);
    try {
      assert.deepEqual(await run(), {
        status: "broken",
        reason: "The check's folder couldn't be read (EACCES).",
      });
    } finally {
      chmodSync(unreadable, mode);
    }
  }
  rmSync(folder, { recursive: true });
  assert.deepEqual(await run(), changed);
});

/** The arguments that run one of this folder's apps from the package's source. */
const appArgs = (name: string, ...args: string[]) => [
  "--conditions=source",
  "--import",
  new URL("./source-condition.mjs", import.meta.url).href,
  "--import",
  "tsx",
  fileURLToPath(new URL(`./${name}`, import.meta.url)),
  ...args,
];

test("an endless check ends soon after its app, however the app ends", async () => {
  const endings = ["exit", "crash", "SIGKILL", "SIGTERM", "SIGINT"] as const;
  const apps = endings.map((ending) => {
    const args = appArgs("check-runner-app.ts", checkFile("misbehaves"), ending);
    return { ending, app: spawn(NODE, args, { cwd: HARNESS, stdio: ["pipe", "pipe", "ignore"] }) };
  });
  try {
    await Promise.all(apps.map(({ app }) => once(app.stdout, "data")));
    // Without this wait, a check that never started would pass for one that was stopped.
    const checksOf = () =>
      processesLeft()
        .split("\n")
        .filter((line) => line.endsWith("misbehaves/check.mjs"));
    await waitUntil(() => checksOf().length === endings.length, "every app has its check running");

    for (const { ending, app } of apps) {
      if (ending === "exit" || ending === "crash") app.stdin.end();
      else app.kill(ending);
    }
    await waitUntil(() => processesLeft() === "", "no check and no watcher is left");
  } finally {
    // Ends the apps when the test fails, and does nothing to one that has ended.
    for (const { app } of apps) app.kill("SIGKILL");
  }
});

test("an app that runs out of file descriptors gets a result and never a raw error", () => {
  const args = appArgs("check-runner-files-app.ts", checkFile("misbehaves"));
  const limited = ["-c", 'ulimit -n 128; exec "$0" "$@"', NODE, ...args];
  const endings = JSON.parse(execFileSync("/bin/sh", limited, { cwd: HARNESS, encoding: "utf8" })) as string[];
  assert.deepEqual(endings, [
    "PermissionConfigError because of EMFILE",
    "The check couldn't be started (EMFILE).",
    "The check's folder couldn't be read (EMFILE).",
    "fine",
  ]);
  assert.equal(processesLeft(), "");
});

describe("a pipe to a process that fails", () => {
  const RESET = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
  const CHECK = "--unhandled-rejections=strict";
  const WATCHER = "check-watcher";

  /** Runs a check, and breaks one pipe of the check or its watcher as soon as `moment` comes. */
  async function runWithBrokenPipe(program: string, pipe: number, moment: "spawn" | "close"): Promise<CheckResult> {
    const runner = await createCheckRunner({ file: checkFile("misbehaves"), timeoutMs: PATIENT_MS });
    let broken = 0;
    const breakPipe = (message: unknown) => {
      const { process: child } = message as { readonly process: ChildProcess };
      child.once(moment, () => {
        if (!child.spawnargs.some((argument) => argument.includes(program))) return;
        broken += 1;
        // Linux gives this error when a process ends with unread data in a pipe. macOS never does.
        child.stdio[pipe]?.emit("error", RESET);
      });
    };
    // Node announces each new process here before the runner gets it.
    subscribe("child_process", breakPipe);
    try {
      return await runner.run({ call: { tool: "finishesLater", input: {} }, evidence: null });
    } finally {
      unsubscribe("child_process", breakPipe);
      assert.equal(broken, 1);
    }
  }

  test.each([
    ["the check's standard error", CHECK, 2],
    ["the check's input", CHECK, 3],
    ["the check's report", CHECK, 4],
    ["the watcher's standard input", WATCHER, 0],
  ])("never throws into the app: %s", async (_name, program, pipe) => {
    assert.equal((await runWithBrokenPipe(program, pipe, "spawn")).reason, "fine");
    assert.equal((await runWithBrokenPipe(program, pipe, "close")).reason, "fine");
  });
});

test("the portable permissions entry imports none of the runner's files", () => {
  const permissions = fileURLToPath(new URL("../../src/permissions", import.meta.url));
  const reached = new Set([join(permissions, "index.ts")]);
  // A set also visits what is added while it is being walked.
  for (const file of reached) {
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(/from "(\.[^"]+)\.js"/g)) {
      reached.add(join(dirname(file), `${specifier}.ts`));
    }
  }
  const names = [...reached].filter((file) => dirname(file) === permissions).map((file) => basename(file));
  assert.ok(names.includes("pipeline.ts"));
  assert.deepEqual(
    names.filter((name) => name.startsWith("check-")),
    [],
  );
});
