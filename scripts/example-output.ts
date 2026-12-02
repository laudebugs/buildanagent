// The output files that the docs show beside an example's code. A docs page names one with `output="…"` on the
// example's fence (apps/docs/src/plugins/example-code.ts), and the package's own example test produces the text and
// calls checkExampleOutput(). The test fails while the committed file differs, so a page never shows output that the
// example no longer produces. After a deliberate change, rewrite the files and commit them:
//
//   REWRITE_OUTPUT=1 pnpm --filter @buildanagent/<package> exec vitest run <the example test>
//
// The file must read the same on every machine and in every run, so the check refuses text that holds a machine's
// path, a time, a duration or a random id. A test that meets one replaces it with a placeholder, such as `<id>`, first.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * What makes an output differ between machines or runs, and how the failure names it. Each pattern is narrow enough
 * that the example's own fixed values pass: the sandbox example's policy names `/opt/tool-cache`, so only the `/opt`
 * folders a machine installs tools in count, and a cache lifetime such as `"5m"` is no duration.
 */
const UNSTABLE: readonly (readonly [RegExp, string])[] = [
  [/\/(?:Users|home|root|tmp|private|var\/folders|run\/user|opt\/(?:homebrew|hostedtoolcache))\//, "a machine's path"],
  [/(?<![\w\\])[A-Za-z]:\\/, "a Windows path"],
  [/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, "a timestamp"],
  // Unix time in seconds or milliseconds, from 2017 to 2033, standing alone.
  [/(?<![\d.,])1[5-9]\d{8}(?:\d{3})?(?![\d.,])/, "a Unix time"],
  [/"\w*(?:[Tt]ime|[Dd]uration|[Ee]lapsed|[Ll]atency|At|Ms)"\s*:\s*-?\d/, "a time value"],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i, "a UUID"],
  [/\b\d+(?:\.\d+)? ?(?:ms|s|secs?|seconds?|mins?|minutes?)\b/, "a duration"],
];

/** How `text` would differ on another machine or in another run, such as "a UUID", or `undefined` when it would not. */
export function unstableValue(text: string): string | undefined {
  return UNSTABLE.find(([pattern]) => pattern.test(text))?.[1];
}

/**
 * Compares `text` with the committed output file `file`, a path or a `file:` URL, and fails when they differ. With
 * `REWRITE_OUTPUT=1` in the environment, it writes `text` to the file first. `text` gains a final newline if it lacks one.
 */
export function checkExampleOutput(file: string | URL, text: string): void {
  const path = typeof file === "string" ? file : fileURLToPath(file);
  const output = text.endsWith("\n") ? text : `${text}\n`;
  const what = unstableValue(output);
  assert.equal(what, undefined, `${path} would show ${what}; replace it with a placeholder in the test`);
  if (process.env.REWRITE_OUTPUT === "1") {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, output);
  }
  let committed: string;
  try {
    committed = readFileSync(path, "utf8");
  } catch (error) {
    // Only a missing file has a fix the message can name; any other read error is reported as it is.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    assert.fail(`${path} does not exist: run the test with REWRITE_OUTPUT=1 and commit the file`);
  }
  assert.equal(
    committed,
    output,
    `the example's output changed: run the test with REWRITE_OUTPUT=1 and commit ${path}`,
  );
}
