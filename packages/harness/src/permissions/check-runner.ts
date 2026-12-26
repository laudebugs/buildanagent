/**
 * `createCheckRunner()`: runs a check, a small program that judges one call, in a Node process of its own. Node's
 * `--permission` flags and `check-guard.ts` form a wall around it, and `check-entry.ts` calls it and reports back.
 *
 * Every failure of a check has its own status or gives `CANNOT_ASSESS`, so none can be read as a `YES`.
 */
import { Buffer } from "node:buffer";
import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import process from "node:process";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PermissionConfigError } from "./errors.js";
import type { CheckVerdict } from "./types.js";

/** The options of `createCheckRunner()`. */
export interface CheckRunnerOptions {
  /**
   * The absolute path of the check's file, a module that exports a function named `check`. The check can read
   * everything in this file's folder, and a change to anything there stops it, so give each check a folder of its own.
   */
  readonly file: string;
  /** The longest that one run may take, in milliseconds: a whole number from 1 to 60,000. Default 5,000. */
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
       * it was when the runner was made. The check doesn't start in a changed folder.
       */
      readonly status: "broken" | "folder_changed";
      /** What went wrong. It holds the code of the check's error and never its message, which may be private. */
      readonly reason: string;
    };

/** Runs one check. Make it with `createCheckRunner()`. */
export interface CheckRunner {
  /**
   * Judges one call in a new process. Several runs may go on at once. It rejects only when `signal` aborts, with the
   * signal's reason; every failure of the check is a result.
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
// Fixed, so a check gives the same answer on every computer. Nothing of the app's environment is passed on.
const CHECK_ENV = { TZ: "UTC", LANG: "en_US.UTF-8" };

const errorCode = (error: unknown): string => {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return typeof code === "string" && ERROR_CODE.test(code) ? ` (${code})` : "";
};

const broken = (reason: string): CheckResult => ({ status: "broken", reason });

/** How one process ended. */
type ProcessEnd =
  | { readonly kind: "report"; readonly report: Buffer }
  | { readonly kind: "too_long" }
  | { readonly kind: "timeout" }
  | { readonly kind: "not_started"; readonly error: unknown };

/** What a process is started with. */
interface CheckProcess {
  readonly folder: string;
  /** The arguments of `check-entry.ts`. */
  readonly args: readonly string[];
  readonly input: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

const running = new Set<ChildProcess>();

function killAll(): void {
  for (const child of running) child.kill("SIGKILL");
}

/** Starts Node behind the wall. The process is killed when the app exits. */
async function start({ folder, args }: CheckProcess): Promise<ChildProcess> {
  // Beside this file, with its extension: `.ts` in the source and `.js` in the built package.
  const besideThis = async (name: string) =>
    await realpath(fileURLToPath(new URL(`./${name}${extname(import.meta.url)}`, import.meta.url)));
  const guard = await besideThis("check-guard");
  const entry = await besideThis("check-entry");
  // The separator at the end marks a folder, so another whose name begins with this one's stays outside.
  const flags = ["--permission", ...[`${folder}${sep}`, guard, entry].map((path) => `--allow-fs-read=${path}`)];
  const child = spawn(process.execPath, [...flags, `--import=${pathToFileURL(guard).href}`, entry, ...args], {
    cwd: folder,
    env: CHECK_ENV,
    // Standard error is a pipe because the guard needs one to reach the class behind it. What a check prints is dropped.
    stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  if (running.size === 0) process.on("exit", killAll);
  running.add(child);
  const forget = () => {
    running.delete(child);
    if (running.size === 0) process.off("exit", killAll);
  };
  child.once("close", forget);
  child.once("error", forget);
  return child;
}

/** Collects the report until it ends, or until it is longer than any valid one. */
function readReport(stream: Readable, done: (end: ProcessEnd) => void): void {
  const chunks: Buffer[] = [];
  let size = 0;
  stream.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size > MAX_REPORT_BYTES) done({ kind: "too_long" });
    else chunks.push(chunk);
  });
  stream.on("end", () => done({ kind: "report", report: Buffer.concat(chunks) }));
}

/** Runs one process until its report ends, its time is up or the signal aborts, and resolves once it is gone. */
async function runProcess(spec: CheckProcess): Promise<ProcessEnd> {
  const { signal } = spec;
  signal?.throwIfAborted();
  let child: ChildProcess;
  try {
    child = await start(spec);
  } catch (error) {
    return { kind: "not_started", error };
  }
  const [, , stderr, input, report] = child.stdio as unknown as [null, null, Readable, Writable, Readable];
  return await new Promise((resolve, reject) => {
    let end: ProcessEnd | undefined;
    const stopWith = (reached: ProcessEnd) => {
      end ??= reached;
      child.kill("SIGKILL");
    };
    const onAbort = () => child.kill("SIGKILL");
    const timer = setTimeout(() => stopWith({ kind: "timeout" }), spec.timeoutMs);
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (signal?.aborted) reject(signal.reason);
      else resolve(end ?? { kind: "report", report: Buffer.alloc(0) });
    };
    child.once("close", finish);
    child.once("error", (error) => {
      end = { kind: "not_started", error };
      finish();
    });
    signal?.addEventListener("abort", onAbort, { once: true });
    // A signal that aborted while the process was starting fires no event here.
    if (signal?.aborted) onAbort();
    stderr.resume();
    // The process can end before it has read its input. The missing report then says so.
    input.on("error", () => {});
    input.end(spec.input);
    readReport(report, stopWith);
  });
}

/** Whether `text` is part of a string somewhere in `value`. The names of its fields don't count. */
function holdsText(value: unknown, text: string): boolean {
  const left = [value];
  while (left.length > 0) {
    const next = left.pop();
    if (typeof next === "string" && next.includes(text)) return true;
    if (typeof next === "object" && next !== null) {
      for (const inner of Object.values(next)) left.push(inner);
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

function resultOfReport(report: Buffer, inputJson: string): CheckResult {
  const { kind, text } = parseReport(report);
  switch (kind) {
    case "answer":
      try {
        return resultOfAnswer(text, inputJson);
      } catch {
        // A report that was cut off isn't JSON.
        return broken("The check ended without an answer.");
      }
    case "threw":
      return broken(`The check threw an error${errorCode({ code: text })}.`);
    case "load_failed":
      return broken(`The check's file couldn't be loaded${errorCode({ code: text })}.`);
    case "no_check":
      return broken("The check's file exports no function named check.");
    default:
      return broken("The check ended without an answer.");
  }
}

/** The JSON that a check receives, or the reason that it can't have any. Only the documented fields are passed on. */
function inputJsonOf({ call, evidence }: CheckInput): { readonly json: string } | { readonly problem: string } {
  let json: string;
  try {
    json = JSON.stringify({ call: { tool: call.tool, input: call.input }, evidence });
  } catch {
    return { problem: "The check's input can't be written as JSON." };
  }
  if (Buffer.byteLength(json) > MAX_INPUT_BYTES) return { problem: "The check's input is over 1 MiB." };
  return { json };
}

/**
 * A hash of the path and content of every file in `folder`, at any depth. It throws a `PermissionConfigError` for a
 * symbolic link, which would lead a check out of its folder, and for anything else that is neither a file nor a folder.
 */
async function fingerprintOf(folder: string): Promise<string> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const files: [string, string][] = [];
  for (const entry of entries) {
    if (entry.isDirectory()) continue;
    const path = join(entry.parentPath, entry.name);
    const name = relative(folder, path);
    if (entry.isSymbolicLink()) {
      throw new PermissionConfigError(`createCheckRunner: ${name} in the check's folder is a symbolic link`);
    }
    if (!entry.isFile()) {
      throw new PermissionConfigError(`createCheckRunner: ${name} in the check's folder is not a file or a folder`);
    }
    files.push([
      name,
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex"),
    ]);
  }
  files.sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash("sha256").update(JSON.stringify(files)).digest("hex");
}

/** The check's folder and file with every link above them resolved, because Node compares real paths. */
async function resolveFile(file: string): Promise<{ readonly folder: string; readonly file: string }> {
  if (typeof file !== "string" || !isAbsolute(file)) {
    throw new PermissionConfigError(`createCheckRunner: file must be an absolute path, not ${JSON.stringify(file)}`);
  }
  const folder = await realpath(dirname(file)).catch(() => undefined);
  const found = folder === undefined ? undefined : await lstat(file).catch(() => undefined);
  if (folder === undefined || found === undefined || found.isDirectory()) {
    throw new PermissionConfigError(`createCheckRunner: there is no file at ${file}`);
  }
  if (folder.includes("*")) {
    throw new PermissionConfigError(
      `createCheckRunner: ${folder} holds a *, which Node's permission flags read as any text`,
    );
  }
  return { folder, file: join(folder, basename(file)) };
}

function checkTimeout(timeoutMs: number): void {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new PermissionConfigError(`createCheckRunner: timeoutMs must be a whole number from 1 to ${MAX_TIMEOUT_MS}`);
  }
}

/** Proves that the wall holds on this runtime, because one that doesn't know the flags may ignore them in silence. */
async function selfTest(folder: string): Promise<void> {
  // The program that runs Node always exists, and lies outside a check's folder.
  const args = [String(MAX_TIMEOUT_MS), "--self-test", process.execPath];
  const end = await runProcess({ folder, args, input: "", timeoutMs: MAX_TIMEOUT_MS });
  if (end.kind === "not_started") {
    throw new PermissionConfigError(
      `createCheckRunner: the restricted process couldn't be started${errorCode(end.error)}; if the app is bundled, keep @buildanagent/harness out of the bundle`,
    );
  }
  const { kind, text } = end.kind === "report" ? parseReport(end.report) : { kind: "", text: "" };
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
 * process with no network, no database, no other programs and no files outside its own folder.
 *
 * That wall stops accidents and not hostile code, so run only checks you trust. A check can forge its own verdict, for
 * example. The runner reads the folder's files once, here, and again before each run, so a change made before this call
 * goes unnoticed. Keep the folder where the agent can't write.
 *
 * It rejects with a `PermissionConfigError`, code `invalid_permission_config`, when `file` isn't the absolute path of a
 * file, when its folder holds a symbolic link, when `timeoutMs` is out of range, and when a self-test shows that the
 * wall doesn't hold on this runtime.
 */
export async function createCheckRunner(options: CheckRunnerOptions): Promise<CheckRunner> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  checkTimeout(timeoutMs);
  const { folder, file } = await resolveFile(options.file);
  const fingerprint = await fingerprintOf(folder);
  await selfTest(folder);

  return {
    async run(input, { signal } = {}) {
      signal?.throwIfAborted();
      const checked = inputJsonOf(input);
      if ("problem" in checked) return broken(checked.problem);
      const current = await fingerprintOf(folder).catch(() => undefined);
      if (current !== fingerprint) {
        return { status: "folder_changed", reason: "The check's folder has changed since the runner was made." };
      }
      const args = [String(timeoutMs), pathToFileURL(file).href];
      const end = await runProcess({ folder, args, input: checked.json, timeoutMs, ...(signal && { signal }) });
      switch (end.kind) {
        case "report":
          return resultOfReport(end.report, checked.json);
        case "too_long":
          return broken("The check's answer is over 64 KiB.");
        case "timeout":
          return {
            status: "verdict",
            verdict: "CANNOT_ASSESS",
            reason: `The check didn't finish within ${timeoutMs} ms.`,
          };
        case "not_started":
          return broken(`The check couldn't be started${errorCode(end.error)}.`);
      }
    },
  };
}
