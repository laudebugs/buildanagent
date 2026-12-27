/**
 * The program that `check-runner.ts` starts, after `check-guard.ts`: it loads one check, calls it and reports the
 * answer. Its argument is the check's URL, or `--self-test` followed by files that the process must not be able
 * to read.
 *
 * The input comes in on file descriptor 3 and the report goes out on 4, so a check that prints spoils neither. A report
 * is its kind, a line break and a text. For an error, the text is its code and its name, on a line each.
 *
 * An answer is reported only once nothing in the process is still running, so a step that the check forgot to wait for
 * can still fail. The process then ends by itself, and the runner trusts the answer only if it ended without an error.
 *
 * Node runs this file as it is, so it uses nothing but Node's modules, and only TypeScript that Node can strip.
 */
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import process from "node:process";

const INPUT_FD = 3;
const REPORT_FD = 4;
// Longer than any code or name that the runner passes on, and short enough that a report always has room for both.
const ERROR_PART_LENGTH = 80;

const [target, ...unreadableFiles] = process.argv.slice(2) as [string, ...string[]];
// Taken before the check loads, so a check that replaces them by accident doesn't change its report.
const { stringify } = JSON;
const exit = process.exit.bind(process);
const onceIdle = process.once.bind(process, "beforeExit");

let isReported = false;

function report(kind: string, text: string): void {
  isReported = true;
  writeFileSync(REPORT_FD, `${kind}\n${text}`);
  closeSync(REPORT_FD);
}

/** Reports and ends the process, whatever is still running. */
function reportAndExit(kind: string, text: string): never {
  report(kind, text);
  return exit(0);
}

function reportError(kind: string, error: unknown): never {
  const { code, name } = (error ?? {}) as { readonly code?: unknown; readonly name?: unknown };
  return reportAndExit(kind, `${code}`.slice(0, ERROR_PART_LENGTH) + `\n${name}`.slice(0, ERROR_PART_LENGTH));
}

const isRefused = (error: unknown): boolean => (error as { readonly code?: unknown })?.code === "ERR_ACCESS_DENIED";

/** What a check must not be able to do, and an attempt at each. No attempt opens a connection. */
const FORBIDDEN: readonly (readonly [string, () => unknown])[] = [
  ["the network by import", () => import("node:net")],
  ["the network by require", () => createRequire(import.meta.url)("node:net")],
  ["the network by getBuiltinModule", () => process.getBuiltinModule("node:net")],
  ...unreadableFiles.map(
    (path) => ["a file outside the check's folder", () => closeSync(openSync(path, "r"))] as const,
  ),
  ["process.kill", () => process.kill(process.pid, 0)],
];

/** The attempts that weren't refused. */
async function reachable(): Promise<readonly string[]> {
  const found = "fetch" in globalThis ? ["fetch"] : [];
  for (const [name, attempt] of FORBIDDEN) {
    try {
      await attempt();
      found.push(name);
    } catch (error) {
      if (!isRefused(error)) found.push(name);
    }
  }
  return found;
}

async function runCheck(url: string): Promise<void> {
  // Hears the failure of a step that nobody waited for, before any listener of the check's own could hide it. After
  // the answer it is too late to report, so the exit code tells the runner.
  process.on("uncaughtExceptionMonitor", (error) => {
    if (isReported) exit(1);
    reportError("threw", error);
  });
  const input: unknown = JSON.parse(readFileSync(INPUT_FD, "utf8"));
  let loaded: { readonly check?: unknown };
  try {
    loaded = await import(url);
  } catch (error) {
    return reportError("load_failed", error);
  }
  const { check } = loaded;
  if (typeof check !== "function") return reportAndExit("no_check", "");
  try {
    const answer = stringify(await check(input)) ?? "null";
    onceIdle(() => report("answer", answer));
  } catch (error) {
    return reportError("threw", error);
  }
}

if (target === "--self-test") reportAndExit("self_test", (await reachable()).join(", "));
else await runCheck(target);
