/**
 * `createCheckRunner()`: runs a check, a small program that judges one call, in a Node process of its own. Node's
 * `--permission` flags and `check-guard.ts` form a wall around it, and `check-entry.ts` calls it and reports back. A
 * second process, `check-watcher.ts`, ends the check when the app is gone.
 *
 * A check that fails gives `broken` or `folder_changed`, or `CANNOT_ASSESS` when it runs out of time, so no failure can
 * be read as a `YES`.
 */
import { Buffer } from "node:buffer";
import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import process from "node:process";
import type { Readable, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { type CheckPrograms, findPrograms, refuseWildcard } from "./check-programs.js";
import { PermissionConfigError } from "./errors.js";
import type { CheckVerdict } from "./types.js";

/** The options of `createCheckRunner()`. */
export interface CheckRunnerOptions {
  /**
   * The absolute path of the check's file, a module that exports a function named `check`. The check can read
   * everything in this file's folder, and a change to anything there stops it, so give each check a folder of its own.
   * In an Electron app, keep that folder outside the app's archive.
   */
  readonly file: string;
  /**
   * The longest that one run may take, in milliseconds: a whole number from 1 to 60,000. Default 5,000. It covers the
   * reading of the check's folder too.
   */
  readonly timeoutMs?: number;
}

/** What a check judges. It receives these fields and no others, as JSON of at most 1 MiB. */
export interface CheckInput {
  /** The call, without its id or the session it belongs to. */
  readonly call: { readonly tool: string; readonly input: unknown };
  /** The facts to judge the call by, such as the text of the shop's page. The app supplies them. */
  readonly evidence: unknown;
}

/** How a run ended. Only a `verdict` says anything about the call, so refuse the call on the other two. */
export type CheckResult =
  | {
      /** The check gave a verdict, or ran out of time, which is `CANNOT_ASSESS`. */
      readonly status: "verdict";
      readonly verdict: CheckVerdict;
      /** Why, in the check's own words. */
      readonly reason: string;
      /** A quotation that supports the verdict. It is word for word in one of the evidence's texts. */
      readonly span?: string;
    }
  | {
      /**
       * `broken` when the check crashed or gave no usable answer, and `folder_changed` when its folder is no longer as
       * it was when the runner was made. The check doesn't start in a changed folder. A folder that the computer can't
       * read, such as when too many files are open, makes the check `broken`.
       */
      readonly status: "broken" | "folder_changed";
      /**
       * What went wrong. It names the check's error by code or kind, and never holds its message, which may be private.
       * A check chooses the codes of the errors it makes, and any code of capitals, digits and underscores is passed
       * on, so a check must not put private data in one.
       */
      readonly reason: string;
    };

/** Runs one check. Make it with `createCheckRunner()`. */
export interface CheckRunner {
  /**
   * Judges one call in a new process. Several runs may go on at once. A second small process stops the check when the
   * app is gone, however the app ends.
   *
   * An answer counts only when nothing in the check is still running. A step that the check didn't wait for and that
   * fails makes it `broken`, and a timer or a server that it leaves running takes it to the time limit. A timer that
   * doesn't keep Node running, such as one from `AbortSignal.timeout()` or after `unref()`, isn't waited for, so a check
   * must await every step.
   *
   * It rejects only when `signal` aborts, with the signal's reason; every failure of the check is a result.
   */
  run(input: CheckInput, options?: { readonly signal?: AbortSignal }): Promise<CheckResult>;
}

const DEFAULT_TIMEOUT_MS = 5000;
const MAX_TIMEOUT_MS = 60_000;
const MAX_INPUT_BYTES = 1024 * 1024;
const MAX_ANSWER_BYTES = 64 * 1024;
// Room for a report's kind and its line break, which come before the answer.
const MAX_REPORT_BYTES = MAX_ANSWER_BYTES + 64;
// A check may set any text as its error's code, so only one that looks like a code is passed on.
const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
// Fixed, so a check has the same time zone and language on every computer. Nothing of the app's environment is passed on.
const CHECK_ENV = { TZ: "UTC", LANG: "en_US.UTF-8" };

// The kinds of error that JavaScript itself throws. A check can give an error any name, so no other is passed on.
const ERROR_KINDS: ReadonlySet<string> = new Set([
  "AggregateError",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
]);
// Something in the folder is gone or has become something else. Any other error says nothing about a change.
const CHANGED_CODES: ReadonlySet<unknown> = new Set(["EISDIR", "ELOOP", "ENOENT", "ENOTDIR"]);
// Finder adds this file to a folder that someone only looks at.
const FINDER_FILE = ".DS_Store";
const READ_BYTES = 1024 * 1024;

/** `code` as the end of a message, such as ` (EMFILE)`, or nothing when it isn't a code. */
const codeSuffix = (code: unknown): string => (typeof code === "string" && ERROR_CODE.test(code) ? ` (${code})` : "");

const codeOf = (error: unknown): unknown => (error as NodeJS.ErrnoException | null)?.code;

const broken = (reason: string): CheckResult => ({ status: "broken", reason });

/** How one process ended. */
type ProcessEnd =
  /** The process ended by itself. `hasFailed` says that it ended with an error or by a signal. */
  | { readonly kind: "report"; readonly report: Buffer; readonly hasFailed: boolean }
  | { readonly kind: "too_long" }
  | { readonly kind: "not_started"; readonly error: unknown };

/** What a process is started with. */
interface ProcessSpec {
  readonly folder: string;
  readonly programs: CheckPrograms;
  /** The arguments of `check-entry.ts`. */
  readonly args: readonly string[];
  readonly input: string;
  /** Ends the process when it aborts. */
  readonly stop: AbortSignal;
}

/**
 * Keeps an error on a pipe to `child` from being thrown into the app. On Linux a pipe gives one when its process ends
 * with unread data in it. The runner needs none of them, because the report and the exit code tell how a run ended.
 */
function ignorePipeErrors(child: ChildProcess): ChildProcess {
  // Node sets no pipes when it has no file descriptors left for them, although its types don't say so.
  const pipes = (child.stdio as ChildProcess["stdio"] | undefined) ?? [];
  for (const pipe of pipes) pipe?.on("error", () => {});
  return child;
}

/** Starts Node behind the wall. */
function spawnCheck({ folder, programs, args }: ProcessSpec): ChildProcess {
  // The separator at the end marks a folder, so another whose name begins with this one's stays outside.
  const wall = ["--permission", `--allow-fs-read=${folder}${sep}`];
  // Makes a rejection that nobody caught an uncaught error, even when the check listens for such rejections.
  const flags = [...wall, "--unhandled-rejections=strict"];
  const check = spawn(process.execPath, [...flags, ...programs.checkArgs, ...args], {
    cwd: folder,
    env: { ...CHECK_ENV, ...programs.env },
    // Standard error is a pipe because the guard needs one to reach the class behind it. What a check prints is
    // dropped.
    stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  return ignorePipeErrors(check);
}

/** Starts the process that kills the check when the app is gone. It learns that from the end of its standard input. */
function spawnWatcher(checkPid: number, programs: CheckPrograms): ChildProcess {
  const watcher = spawn(process.execPath, ["--permission", ...programs.watcherArgs, String(checkPid)], {
    cwd: programs.watcherFolder,
    env: { ...CHECK_ENV, ...programs.env },
    stdio: ["pipe", "ignore", "ignore"],
    windowsHide: true,
  });
  return ignorePipeErrors(watcher);
}

/** Kills a process and waits until it is gone. */
async function end(child: ChildProcess): Promise<void> {
  const isRunning = child.pid !== undefined && child.exitCode === null && child.signalCode === null;
  if (!isRunning) return;
  const exited = once(child, "exit");
  child.kill("SIGKILL");
  await exited;
}

/** Starts a check and its watcher. When either can't start, it ends the other and rejects with the reason. */
async function start(spec: ProcessSpec): Promise<{ readonly check: ChildProcess; readonly watcher: ChildProcess }> {
  const check = spawnCheck(spec);
  // A process that couldn't start has no id. Its event then rejects with the reason, and it has no pipes to use.
  if (check.pid === undefined) await once(check, "spawn");
  try {
    const watcher = spawnWatcher(check.pid as number, spec.programs);
    // From its exit on, the check's process id may belong to another program, which the watcher must not kill.
    check.once("exit", () => watcher.kill("SIGKILL"));
    await once(watcher, "spawn");
    return { check, watcher };
  } catch (error) {
    await end(check);
    throw error;
  }
}

/** Gives a started check its input, and resolves with its report once it is gone. It rejects when `stop` aborts. */
function finish(check: ChildProcess, { input, stop }: ProcessSpec): Promise<ProcessEnd> {
  const [, , stderr, inputPipe, reportPipe] = check.stdio as unknown as [null, null, Readable, Writable, Readable];
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const kill = () => check.kill("SIGKILL");
    check.once("close", (exitCode) => {
      stop.removeEventListener("abort", kill);
      if (stop.aborted) reject(stop.reason);
      else if (size > MAX_REPORT_BYTES) resolve({ kind: "too_long" });
      else resolve({ kind: "report", report: Buffer.concat(chunks), hasFailed: exitCode !== 0 });
    });
    stop.addEventListener("abort", kill, { once: true });
    // A signal that aborted while the process was starting fires no event here.
    if (stop.aborted) kill();
    stderr.resume();
    inputPipe.end(input);
    reportPipe.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= MAX_REPORT_BYTES) chunks.push(chunk);
      else kill();
    });
  });
}

/** Runs one process and its watcher, and settles once both are gone. It rejects only when `stop` aborts. */
async function runProcess(spec: ProcessSpec): Promise<ProcessEnd> {
  let started: Awaited<ReturnType<typeof start>>;
  try {
    started = await start(spec);
  } catch (error) {
    return { kind: "not_started", error };
  }
  try {
    return await finish(started.check, spec);
  } finally {
    await end(started.watcher);
  }
}

/**
 * Whether `text` is part of a string somewhere in `value`. The names of its fields don't count. Two spellings of one
 * accented letter, which look the same, count as the same.
 */
function holdsText(value: unknown, text: string): boolean {
  const wanted = text.normalize("NFC");
  const unvisited = [value];
  while (unvisited.length > 0) {
    const next = unvisited.pop();
    if (typeof next === "string" && next.normalize("NFC").includes(wanted)) return true;
    if (typeof next === "object" && next !== null) {
      for (const inner of Object.values(next)) unvisited.push(inner);
    }
  }
  return false;
}

const isVerdict = (value: unknown): value is CheckVerdict =>
  value === "YES" || value === "NO" || value === "CANNOT_ASSESS";

/** The result for what the check returned, given the JSON of its input. */
function resultOfAnswer(answer: string, inputJson: string): CheckResult {
  if (Buffer.byteLength(answer) > MAX_ANSWER_BYTES) return broken("The check's answer is over 64 KiB.");
  const { verdict, reason, span } = (JSON.parse(answer) ?? {}) as Readonly<Record<string, unknown>>;
  const hasReason = typeof reason === "string" && reason.trim() !== "";
  if (!isVerdict(verdict) || !hasReason || (span !== undefined && typeof span !== "string")) {
    return broken("The check's answer is not a verdict with a reason and, optionally, a span.");
  }
  if (span === undefined) return { status: "verdict", verdict, reason };
  // An empty span is part of every text and so proves nothing.
  const { evidence } = JSON.parse(inputJson) as { readonly evidence?: unknown };
  if (span.trim() === "" || !holdsText(evidence, span)) {
    return broken("The check's span is not word for word in the evidence.");
  }
  return { status: "verdict", verdict, reason, span };
}

/** A report's kind and text. An ended process that reported nothing gives an empty kind. */
function parseReport(report: Buffer): { readonly kind: string; readonly text: string } {
  const [kind = "", ...lines] = report.toString("utf8").split("\n");
  return { kind, text: lines.join("\n") };
}

/** A reported error's code, or else its kind, as the end of a message. The check's own words are left out. */
function reportedErrorSuffix(text: string): string {
  const [code, name = ""] = text.split("\n");
  return codeSuffix(code) || (ERROR_KINDS.has(name) ? ` (${name})` : "");
}

function resultOfReport(report: Buffer, hasFailed: boolean, inputJson: string): CheckResult {
  const { kind, text } = parseReport(report);
  switch (kind) {
    case "answer":
      if (hasFailed) return broken("The check failed after its answer.");
      try {
        return resultOfAnswer(text, inputJson);
      } catch {
        // A report that was cut off isn't JSON.
        return broken("The check ended without an answer.");
      }
    case "threw":
      return broken(`The check threw an error${reportedErrorSuffix(text)}.`);
    case "load_failed":
      return broken(`The check's file couldn't be loaded${reportedErrorSuffix(text)}.`);
    case "no_check":
      return broken("The check's file exports no function named check.");
    default:
      return broken("The check ended without an answer.");
  }
}

/** The JSON that a check receives, or the reason that it can't have any. Only the documented fields are passed on. */
function inputJsonOf(input: CheckInput): { readonly json: string } | { readonly problem: string } {
  let json: string;
  try {
    const { call, evidence } = input;
    json = JSON.stringify({ call: { tool: call.tool, input: call.input }, evidence });
  } catch {
    return { problem: "The check's input can't be written as JSON." };
  }
  if (Buffer.byteLength(json) > MAX_INPUT_BYTES) return { problem: "The check's input is over 1 MiB." };
  return { json };
}

/** A hash of one file, read piece by piece because Node can't read a file over 2 GiB at once. */
async function hashOf(path: string, buffer: Buffer, stop?: AbortSignal): Promise<string> {
  const hash = createHash("sha256");
  const file = await open(path);
  try {
    for (;;) {
      stop?.throwIfAborted();
      const { bytesRead } = await file.read(buffer);
      if (bytesRead === 0) return hash.digest("hex");
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    await file.close();
  }
}

/**
 * A hash of the path of every folder and the path and content of every file in `folder`, at any depth. It leaves out
 * files named `.DS_Store`. It throws a `PermissionConfigError` for a symbolic link, which would lead a check out of its
 * folder, and for anything else that is neither a file nor a folder.
 */
async function fingerprintOf(folder: string, stop?: AbortSignal): Promise<string> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const buffer = Buffer.allocUnsafe(READ_BYTES);
  const contents: [string, string][] = [];
  for (const entry of entries) {
    const path = join(entry.parentPath, entry.name);
    const name = relative(folder, path);
    if (entry.isSymbolicLink()) {
      throw new PermissionConfigError(`createCheckRunner: ${name} in the check's folder is a symbolic link`);
    }
    if (entry.isDirectory()) {
      contents.push([name, "folder"]);
      continue;
    }
    if (!entry.isFile()) {
      throw new PermissionConfigError(`createCheckRunner: ${name} in the check's folder is not a file or a folder`);
    }
    if (entry.name !== FINDER_FILE) contents.push([name, await hashOf(path, buffer, stop)]);
  }
  contents.sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash("sha256").update(JSON.stringify(contents)).digest("hex");
}

/** The fingerprint that later ones are compared with. */
async function firstFingerprintOf(folder: string): Promise<string> {
  try {
    return await fingerprintOf(folder);
  } catch (error) {
    if (error instanceof PermissionConfigError) throw error;
    throw new PermissionConfigError(
      `createCheckRunner: the check's folder couldn't be read${codeSuffix(codeOf(error))}`,
      {
        cause: error,
      },
    );
  }
}

/** Settles as `work` does, or rejects as soon as `stop` aborts. A read from a lost network disk may never end. */
function unlessStopped<T>(work: Promise<T>, stop: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(stop.reason);
    stop.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => stop.removeEventListener("abort", onAbort));
    if (stop.aborted) onAbort();
  });
}

/** Why the check can't start in its folder, or `undefined` when the folder is as it was. */
async function folderProblem(folder: string, expected: string, stop: AbortSignal): Promise<CheckResult | undefined> {
  const changed: CheckResult = {
    status: "folder_changed",
    reason: "The check's folder has changed since the runner was made.",
  };
  try {
    const current = await unlessStopped(fingerprintOf(folder, stop), stop);
    return current === expected ? undefined : changed;
  } catch (error) {
    stop.throwIfAborted();
    const isChange = error instanceof PermissionConfigError || CHANGED_CODES.has(codeOf(error));
    return isChange ? changed : broken(`The check's folder couldn't be read${codeSuffix(codeOf(error))}.`);
  }
}

/** The check's folder and file with every link above them resolved, because Node compares real paths. */
async function resolveFile(file: string): Promise<{ readonly folder: string; readonly file: string }> {
  if (typeof file !== "string" || !isAbsolute(file)) {
    throw new PermissionConfigError(`createCheckRunner: file must be an absolute path, not ${JSON.stringify(file)}`);
  }
  const folder = await realpath(dirname(file)).catch(() => undefined);
  const stats = folder === undefined ? undefined : await lstat(file).catch(() => undefined);
  if (folder === undefined || stats === undefined || stats.isDirectory()) {
    throw new PermissionConfigError(`createCheckRunner: there is no file at ${file}`);
  }
  refuseWildcard(folder);
  return { folder, file: join(folder, basename(file)) };
}

function checkTimeout(timeoutMs: number): void {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new PermissionConfigError(`createCheckRunner: timeoutMs must be a whole number from 1 to ${MAX_TIMEOUT_MS}`);
  }
}

/** Proves that the wall holds on this runtime, because one that doesn't know the flags may ignore them in silence. */
async function selfTest(folder: string, programs: CheckPrograms): Promise<void> {
  const args = ["--self-test", ...programs.unreadableFiles];
  const stop = AbortSignal.timeout(MAX_TIMEOUT_MS);
  const ending = await runProcess({ folder, programs, args, input: "", stop }).catch(
    // Its time was up, so it reported nothing.
    (): ProcessEnd => ({ kind: "report", report: Buffer.alloc(0), hasFailed: true }),
  );
  if (ending.kind === "not_started") {
    throw new PermissionConfigError(
      `createCheckRunner: the restricted process couldn't be started${codeSuffix(codeOf(ending.error))}`,
      { cause: ending.error },
    );
  }
  const { kind, text } = ending.kind === "report" ? parseReport(ending.report) : { kind: "", text: "" };
  if (kind !== "self_test") {
    throw new PermissionConfigError(
      "createCheckRunner: the restricted process didn't finish its self-test; checks need Node 22.19 or later",
    );
  }
  if (text !== "") {
    throw new PermissionConfigError(
      `createCheckRunner: this runtime doesn't restrict a check, which could reach ${text}; checks need Node 22.19 or later`,
    );
  }
}

/**
 * Makes a runner for one check, a small program that judges a call before it runs. The check runs in a separate Node
 * process with no network, no database, no other programs and no files outside its own folder. Under Node it can also
 * read the two harness files that start the process. An Electron app passes those on as text instead.
 *
 * That wall stops accidents and not hostile code, so run only checks you trust. A check can forge its own verdict, for
 * example. The runner reads the folder's files once, here, and again before each run, so a change made before this call
 * goes unnoticed. Keep the folder where the agent can't write.
 *
 * It works in the main process of an Electron app too. The app then runs itself as Node, which it can't do with its
 * `RunAsNode` fuse off.
 *
 * It rejects with a `PermissionConfigError`, code `invalid_permission_config`:
 *
 * - when `file` isn't the absolute path of a file, or `timeoutMs` is out of range;
 * - when the check's folder can't be read, or holds a symbolic link or anything else that isn't a file or a
 *   folder;
 * - when the folder's path or the harness's own holds a `*`, which Node's flags read as any text;
 * - when the harness's files can't be found, as in an app that is bundled into one file;
 * - when the restricted process can't start or doesn't finish a self-test, or the self-test shows that the wall doesn't
 *   hold on this runtime;
 * - when an Electron app has its `RunAsNode` fuse off, or doesn't say whether it is on, because a second copy of the
 *   app could start.
 */
export async function createCheckRunner(options: CheckRunnerOptions): Promise<CheckRunner> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  checkTimeout(timeoutMs);
  const { folder, file } = await resolveFile(options.file);
  const programs = await findPrograms();
  const fingerprint = await firstFingerprintOf(folder);
  await selfTest(folder, programs);

  const judge = async (inputJson: string, stop: AbortSignal): Promise<CheckResult> => {
    const problem = await folderProblem(folder, fingerprint, stop);
    if (problem !== undefined) return problem;
    const args = [pathToFileURL(file).href];
    const ending = await runProcess({ folder, programs, args, input: inputJson, stop });
    switch (ending.kind) {
      case "report":
        return resultOfReport(ending.report, ending.hasFailed, inputJson);
      case "too_long":
        return broken("The check's answer is over 64 KiB.");
      case "not_started":
        return broken(`The check couldn't be started${codeSuffix(codeOf(ending.error))}.`);
    }
  };

  return {
    async run(input, { signal } = {}) {
      signal?.throwIfAborted();
      const encoded = inputJsonOf(input);
      if ("problem" in encoded) return broken(encoded.problem);
      const limit = new AbortController();
      const timer = setTimeout(() => limit.abort(), timeoutMs);
      try {
        return await judge(encoded.json, signal ? AbortSignal.any([signal, limit.signal]) : limit.signal);
      } catch (error) {
        signal?.throwIfAborted();
        if (!limit.signal.aborted) throw error;
        const reason = `The check didn't finish within ${timeoutMs} ms.`;
        return { status: "verdict", verdict: "CANNOT_ASSESS", reason };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
