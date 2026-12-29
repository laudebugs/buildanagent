// Offline checks for the Claude harness's fetch-docs.mjs, which runs here against a stand-in fetch and without its waits
// between tries. Run with `node --test scripts/ci/*.test.mjs`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const script = fileURLToPath(new URL("../../verify/claude-agent-sdk/scripts/fetch-docs.mjs", import.meta.url));
const dirs = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const INDEX = "https://code.claude.com/docs/llms.txt";
const page = (name) => `https://code.claude.com/docs/en/agent-sdk/${name}.md`;

/**
 * Runs the script with `answers`, which lists what each URL answers to each try in turn: an HTTP status, or "throws"
 * for a failed connection. The last answer repeats. Returns the exit status, the tries per URL and the output folder.
 */
function fetchDocs(answers) {
  const dir = mkdtempSync(join(tmpdir(), "fetch-docs-"));
  dirs.push(dir);
  const log = join(dir, "tries.json");
  const setup = join(dir, "setup.mjs");
  writeFileSync(
    setup,
    `import { writeFileSync } from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    import timers from "node:timers/promises";
    const answers = ${JSON.stringify(answers)};
    const tries = {};
    globalThis.fetch = async (url) => {
      tries[url] = (tries[url] ?? 0) + 1;
      writeFileSync(${JSON.stringify(log)}, JSON.stringify(tries));
      const answer = answers[url][Math.min(tries[url], answers[url].length) - 1];
      if (answer === "throws") throw new TypeError("fetch failed");
      const pages = Object.keys(answers).filter((other) => other !== ${JSON.stringify(INDEX)});
      const text = url === ${JSON.stringify(INDEX)} ? pages.join("\\n") : "# Page";
      return new Response(text, { status: answer });
    };
    timers.setTimeout = async () => {};
    syncBuiltinESMExports();`,
  );
  const out = join(dir, "out");
  const run = spawnSync(process.execPath, ["--import", pathToFileURL(setup).href, script, out], { encoding: "utf8" });
  return { status: run.status, stderr: run.stderr, tries: JSON.parse(readFileSync(log, "utf8")), out };
}

test("tries the index and each page again after an error or a failed connection", () => {
  const { status, stderr, tries, out } = fetchDocs({
    [INDEX]: [503, 200],
    [page("hooks")]: [500, "throws", 200],
    [page("skills")]: [200],
  });
  assert.equal(status, 0, stderr);
  assert.deepEqual(tries, { [INDEX]: 2, [page("hooks")]: 3, [page("skills")]: 1 });
  assert.match(readFileSync(join(out, "hooks.md"), "utf8"), /# Page$/);
});

test("gives a page up after three tries, fetches the others and fails", () => {
  const { status, stderr, tries, out } = fetchDocs({
    [INDEX]: [200],
    [page("hooks")]: ["throws"],
    [page("skills")]: [200],
  });
  assert.equal(status, 1);
  assert.match(stderr, /FAIL .*hooks\.md: fetch failed/);
  assert.equal(tries[page("hooks")], 3);
  assert.equal(existsSync(join(out, "hooks.md")), false);
  assert.ok(existsSync(join(out, "skills.md")));
});

test("fails when the index doesn't arrive in three tries", () => {
  const { status, tries } = fetchDocs({ [INDEX]: [404], [page("hooks")]: [200] });
  assert.equal(status, 1);
  assert.deepEqual(tries, { [INDEX]: 3 });
});
