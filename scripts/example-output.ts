// The output files that the docs show beside an example's code. A docs page names one with `output="…"` on the
// example's fence (apps/docs/src/plugins/example-code.ts), and the package's own example test produces the text and
// calls checkExampleOutput(). The test fails while the committed file differs, so a page never shows output that the
// example no longer produces. After a deliberate change, rewrite the files and commit them:
//
//   REWRITE_OUTPUT=1 pnpm --filter @buildanagent/<package> exec vitest run <the example test>
//
// The file must read the same on every machine and in every run, so the check refuses text that holds a machine's
// path, a timestamp or a random id. A test that meets one replaces it with a placeholder, such as `<id>`, first.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

/** What makes an output differ between machines or runs, and how the failure names it. */
const UNSTABLE: readonly (readonly [RegExp, string])[] = [
  [/\/(?:Users|home|tmp|private|var\/folders)\//, "a machine's path"],
  [/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, "a timestamp"],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i, "a UUID"],
  [/\b\d+(?:\.\d+)? ?ms\b/, "a duration"],
];

/**
 * Compares `text` with the committed output file `file`, a path or a `file:` URL, and fails when they differ. With
 * `REWRITE_OUTPUT=1` in the environment, it writes `text` to the file first. `text` gains a final newline if it lacks one.
 */
export function checkExampleOutput(file: string | URL, text: string): void {
  const path = typeof file === "string" ? file : fileURLToPath(file);
  const output = text.endsWith("\n") ? text : `${text}\n`;
  for (const [pattern, what] of UNSTABLE) {
    assert.doesNotMatch(output, pattern, `${path} would show ${what}; replace it with a placeholder in the test`);
  }
  if (process.env.REWRITE_OUTPUT === "1") {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, output);
  }
  let committed: string;
  try {
    committed = readFileSync(path, "utf8");
  } catch {
    assert.fail(`${path} does not exist: run the test with REWRITE_OUTPUT=1 and commit the file`);
  }
  assert.equal(
    committed,
    output,
    `the example's output changed: run the test with REWRITE_OUTPUT=1 and commit ${path}`,
  );
}
