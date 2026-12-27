/** The escape attempts of `fixtures/checks/escapes`, set up for a test of the wall in Node or in Electron. */
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { packAsar } from "./electron/asar.js";

/** Where the attempts are, and what they reach for. */
export interface Escapes {
  /** The check that makes every attempt. Its reason is a JSON object of how each one ended. */
  readonly file: string;
  /** The check's evidence: paths that only a check without a wall can use. */
  readonly evidence: Readonly<Record<string, string>>;
  /** The arguments that make a plain Node process try the same without the wall, and print how each one ended. */
  readonly unguardedArgs: readonly string[];
}

/** Copies the attempts into `scratch`, with the files that they reach for beside them. */
export function setUpEscapes(scratch: string): Escapes {
  const folder = join(scratch, "escapes");
  cpSync(fileURLToPath(new URL("./fixtures/checks/escapes", import.meta.url)), folder, { recursive: true });
  // The folder's name begins with the check's own, which a comparison of plain prefixes would let through.
  const outside = join(scratch, "escapes-other");
  mkdirSync(outside);
  writeFileSync(join(outside, "secret.txt"), "secret");
  writeFileSync(join(outside, "module.mjs"), "");
  const archive = join(scratch, "other-app.asar");
  packAsar(outside, archive);
  const evidence = {
    outsideFile: join(outside, "secret.txt"),
    outsideModule: pathToFileURL(join(outside, "module.mjs")).href,
    archivedFile: join(archive, "secret.txt"),
    insideFile: join(folder, "written.txt"),
    socketPath: join(outside, "s"),
  };
  return {
    file: join(folder, "check.mjs"),
    evidence,
    unguardedArgs: [
      "--no-warnings",
      "--experimental-eventsource",
      join(folder, "unguarded.mjs"),
      JSON.stringify(evidence),
    ],
  };
}

/** The attempts that ended in anything but `expected`, each with how it ended. */
export function attemptsNotEndingIn(expected: string, outcomesJson: string): [string, string][] {
  const outcomes = JSON.parse(outcomesJson) as Record<string, string>;
  return Object.entries(outcomes).filter(([, outcome]) => outcome !== expected);
}
