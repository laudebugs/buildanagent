// The test that every package with book examples shares. It runs each numbered file in the package's examples/ as its
// own Node process, offline. It records the model exchange and the checks as a transcript in results/transcripts/,
// which a chapter's replay shows. scripts/ci/results-drift.mjs fails when a run writes a transcript that differs from
// the committed one, so commit a changed transcript with the change that caused it. A package's
// test/book-examples.test.ts only calls defineBookExamples(); the packages differ in the directory and the prefix of
// the temporary directories.
//
// Each process gets an allowlisted environment, so no inherited credential reaches it, and the package's
// examples/lib/check.ts installs the gateway's offline setup before anything else runs.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { checkExampleOutput } from "../example-output.js";
// @ts-expect-error: package-docs.mjs is plain JavaScript and ships no types.
import { entryPoints } from "../package-docs.mjs";
// @ts-expect-error: the transcript writer is plain JavaScript and ships no types.
import { transcriptRun } from "./write.mjs";

const TSX = import.meta.resolve("tsx");
const SOURCE_CONDITION = fileURLToPath(new URL("./source-condition.mjs", import.meta.url));
const PACKAGES_DIR = fileURLToPath(new URL("../../packages/", import.meta.url));
/** How long one example may run before it is killed, shorter than the test's own 60-second limit. */
const EXAMPLE_TIMEOUT_MS = 45_000;

/**
 * A tsconfig whose `paths` send each `@buildanagent/*` export to the file its `source` condition names. Bun has no
 * `module.registerHooks` for source-condition.mjs to call, and its runtime `onResolve` plugins never see a bare
 * package specifier. Bun's `--conditions=source` flag would reach third-party packages too, and pi-schema 1.7.0 declares
 * `source` for files its tarball omits. Bun does apply `paths` to bare specifiers, and only to the ones listed, so this
 * gives the same resolution as the Node hook for our own packages alone.
 */
function sourcePathsTsconfig(): string {
  const paths: Record<string, string[]> = {};
  for (const dir of readdirSync(PACKAGES_DIR)) {
    const packageDir = join(PACKAGES_DIR, dir);
    let points: { specifier: string; source: string }[];
    try {
      points = entryPoints(packageDir);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // readdirSync lists entries that aren't packages (.DS_Store), and a package may declare no `source` condition,
      // which makes entryPoints throw a TypeError. A malformed package.json (SyntaxError) still fails loudly.
      if (code === "ENOENT" || code === "ENOTDIR" || error instanceof TypeError) continue;
      throw error;
    }
    for (const { specifier, source } of points) paths[specifier] = [join(packageDir, source)];
  }
  return JSON.stringify({ compilerOptions: { paths } });
}

/** The flags that make an example resolve our workspace packages through their `source` condition, on either runtime. */
function sourceConditionArgs(home: string): string[] {
  if (process.versions.bun === undefined) return ["--import", SOURCE_CONDITION];
  const tsconfig = join(home, "tsconfig.json");
  writeFileSync(tsconfig, sourcePathsTsconfig());
  return [`--tsconfig-override=${tsconfig}`];
}

/** What differs between packages. */
export interface BookExamplesOptions {
  /** The package's directory, which holds `examples/` and receives `results/transcripts/`. */
  readonly packageDir: string;
  /** Names the package's temporary directories, such as `sdk`. */
  readonly tempPrefix: string;
  /**
   * The examples whose printed lines a docs page shows, by file name without `.ts`. Each one's output is committed in
   * `examples/output/<name>.txt` and compared on every run (scripts/example-output.ts).
   */
  readonly outputs?: readonly string[];
}

/** The book's examples: the numbered files, such as `01-one-call.ts`. The other files are imported modules. */
function listBookExamples(examplesDir: string): string[] {
  return readdirSync(examplesDir)
    .filter((file) => /^\d{2}-[a-z0-9-]+\.ts$/.test(file))
    .sort();
}

/** Runs one example in a fresh temporary directory and returns its exit code and output. */
async function runExample(
  options: BookExamplesOptions,
  examplesDir: string,
  file: string,
): Promise<{ exit: number | null; out: string }> {
  const cwd = mkdtempSync(join(tmpdir(), `${options.tempPrefix}-book-`));
  const home = mkdtempSync(join(tmpdir(), `${options.tempPrefix}-book-home-`));
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: home,
    TMPDIR: tmpdir(),
    LANG: "C.UTF-8",
    NODE_NO_WARNINGS: "1",
  };
  const args = ["--import", TSX];
  const transcript = transcriptRun(args, env);
  try {
    args.push(...sourceConditionArgs(home), join(examplesDir, file));
    const result = await new Promise<{ exit: number | null; out: string }>((done) => {
      const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      child.stdout.on("data", (chunk) => {
        out += chunk;
      });
      child.stderr.on("data", (chunk) => {
        out += chunk;
      });
      // An example that hangs is killed before the test's own time limit, so the cleanup below still runs.
      const timer = setTimeout(() => {
        out += `\nkilled after ${EXAMPLE_TIMEOUT_MS} ms`;
        child.kill("SIGKILL");
      }, EXAMPLE_TIMEOUT_MS);
      child.on("close", (exit) => {
        clearTimeout(timer);
        done({ exit, out });
      });
    });
    transcript.write({ harnessDir: options.packageDir, exampleFile: join(examplesDir, file), cwd, ...result });
    return result;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}

/** Registers the package's book-example tests: one that examples exist, and one per example that it runs and passes. */
export function defineBookExamples(options: BookExamplesOptions): void {
  const examplesDir = join(options.packageDir, "examples");
  const examples = listBookExamples(examplesDir);

  test("the book's examples exist", () => {
    assert.ok(examples.length > 0, "no numbered example in examples/");
    for (const name of options.outputs ?? []) assert.ok(examples.includes(`${name}.ts`), `no book example ${name}.ts`);
  });

  for (const file of examples) {
    // A process starts tsx and loads the packages from src/, which takes a few seconds under the parallel pnpm test.
    test(`the book example ${file} runs offline and its checks pass`, { timeout: 60_000 }, async () => {
      const { exit, out } = await runExample(options, examplesDir, file);
      assert.equal(exit, 0, out);
      assert.match(out, /^ok - /m, "the example ran no check");
      const name = file.replace(/\.ts$/, "");
      if (options.outputs?.includes(name)) checkExampleOutput(join(examplesDir, "output", `${name}.txt`), out);
    });
  }
}
