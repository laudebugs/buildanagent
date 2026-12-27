/**
 * The program that `check-runner.ts` starts, after `check-guard.ts`: it loads one check, calls it and reports the
 * answer. Its argument is the check's URL, or `--self-test` followed by a file that the process must not be able to
 * read.
 *
 * The input comes in on file descriptor 3 and the report goes out on 4, so a check that prints spoils neither. A report
 * is its kind, a line break and a text. For an error, the text is its code and its name, on a line each.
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

const [target, unreadableFile] = process.argv.slice(2) as [string, string | undefined];
// Taken before the check loads, so a check that replaces them by accident doesn't change its report.
const { stringify } = JSON;
const exit = process.exit.bind(process);
const runNextTurn = setImmediate;

function report(kind: string, text: string): never {
  writeFileSync(REPORT_FD, `${kind}\n${text}`);
  closeSync(REPORT_FD);
  return exit(0);
}

function reportError(kind: string, error: unknown): never {
  const { code, name } = (error ?? {}) as { readonly code?: unknown; readonly name?: unknown };
  return report(kind, `${code}`.slice(0, ERROR_PART_LENGTH) + `\n${name}`.slice(0, ERROR_PART_LENGTH));
}

const isRefused = (error: unknown): boolean => (error as { readonly code?: unknown })?.code === "ERR_ACCESS_DENIED";

/** What a check must not be able to do, and an attempt at each. No attempt opens a connection. */
const FORBIDDEN: readonly (readonly [string, () => unknown])[] = [
  ["the network by import", () => import("node:net")],
  ["the network by require", () => createRequire(import.meta.url)("node:net")],
  ["the network by getBuiltinModule", () => process.getBuiltinModule("node:net")],
  ["a file outside the check's folder", () => closeSync(openSync(unreadableFile as string, "r"))],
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

async function runCheck(url: string): Promise<never> {
  const input: unknown = JSON.parse(readFileSync(INPUT_FD, "utf8"));
  let loaded: { readonly check?: unknown };
  try {
    loaded = await import(url);
  } catch (error) {
    return reportError("load_failed", error);
  }
  const { check } = loaded;
  if (typeof check !== "function") return report("no_check", "");
  let answer: string | undefined;
  try {
    answer = stringify(await check(input));
    // An error in work that the check didn't wait for ends the process in this turn, before it reports the answer.
    await new Promise((resolve) => runNextTurn(resolve));
  } catch (error) {
    return reportError("threw", error);
  }
  return report("answer", answer ?? "null");
}

if (target === "--self-test") report("self_test", (await reachable()).join(", "));
else await runCheck(target);
