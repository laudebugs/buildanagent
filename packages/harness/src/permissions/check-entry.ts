/**
 * The program that `check-runner.ts` starts, after `check-guard.ts`: it loads one check, calls it and reports the
 * answer. Its arguments are the time limit in milliseconds and either the check's URL, or `--self-test` and a file that
 * the process must not be able to read.
 *
 * The input comes in on file descriptor 3 and the report goes out on 4, so a check that prints spoils neither. A report
 * is its kind, a line break and a text. Node runs this file as it is, so it uses nothing but Node's modules, and only
 * TypeScript that Node can strip.
 */
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import process from "node:process";

const INPUT_FD = 3;
const REPORT_FD = 4;
// The runner stops a slow check itself. This later limit ends a waiting check whose app was killed and can't do so.
const ORPHAN_GRACE_MS = 1000;

const [timeoutMs, target, unreadableFile] = process.argv.slice(2) as [string, string, string | undefined];
// Taken before the check loads, so a check that replaces them by accident doesn't change its report.
const { stringify } = JSON;
const exit = process.exit.bind(process);

function report(kind: string, text: string): never {
  writeFileSync(REPORT_FD, `${kind}\n${text}`);
  closeSync(REPORT_FD);
  return exit(0);
}

function reportError(kind: string, error: unknown): never {
  const code = (error as { readonly code?: unknown } | null | undefined)?.code;
  return report(kind, typeof code === "string" ? code : "");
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
  } catch (error) {
    return reportError("threw", error);
  }
  return report("answer", answer ?? "null");
}

setTimeout(exit, Number(timeoutMs) + ORPHAN_GRACE_MS).unref();
if (target === "--self-test") report("self_test", (await reachable()).join(", "));
else await runCheck(target);
