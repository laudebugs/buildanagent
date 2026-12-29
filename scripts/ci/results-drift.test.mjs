// Offline tests for results-drift.mjs; run with `node --test scripts/ci/*.test.mjs`. Each test builds a small git
// repository in a temporary directory, commits a harness's results, changes them as a run would, and runs the script
// there.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./results-drift.mjs", import.meta.url));
let repo;

afterEach(() => rmSync(repo, { recursive: true, force: true }));

function write(file, text) {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), text);
}

const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });

const transcript = (answer) =>
  `${JSON.stringify(
    {
      format: 1,
      example: "01-call",
      file: "verify/demo/examples/01-call.ts",
      harness: "verify/demo",
      pin: "demo@1.0.0",
      events: [
        { kind: "request", line: 2, model: "model-1", repeated: 0, messages: [], tools: [] },
        {
          kind: "response",
          line: 2,
          model: "model-1",
          message: { role: "assistant", parts: [{ type: "text", text: answer }] },
          finish: "stop",
        },
      ],
    },
    null,
    2,
  )}\n`;

/** A repository with one harness whose example, run results and transcript are committed. */
function committedHarness() {
  repo = mkdtempSync(join(tmpdir(), "drift-"));
  git("init", "--quiet");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  write("verify/demo/examples/01-call.ts", "// an example\n");
  write("verify/demo/results/run-examples.json", JSON.stringify([{ file: "01-call.ts", outcome: "ran", ms: 10 }]));
  write("verify/demo/results/transcripts/01-call.json", transcript("Hello."));
  git("add", ".");
  git("commit", "--quiet", "-m", "results");
}

const drift = () => spawnSync(process.execPath, [script], { cwd: repo, encoding: "utf8" });

test("passes when a run rewrites the same transcript and changes only a timing", () => {
  committedHarness();
  write("verify/demo/results/transcripts/01-call.json", transcript("Hello."));
  write("verify/demo/results/run-examples.json", JSON.stringify([{ file: "01-call.ts", outcome: "ran", ms: 99 }]));
  const run = drift();
  assert.equal(run.status, 0, run.stderr);
});

test("fails when the example's model exchange changed but the committed transcript did not", () => {
  committedHarness();
  write("verify/demo/results/transcripts/01-call.json", transcript("Hello there."));
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /verify\/demo\/results\/transcripts\/01-call\.json: \/events\/1\/message\/parts\/0\/text/);
});

test("fails when a transcript's bytes change though its JSON does not", () => {
  committedHarness();
  write("verify/demo/results/transcripts/01-call.json", JSON.stringify(JSON.parse(transcript("Hello."))));
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /same JSON, different bytes/);
});

test("fails on a transcript the run wrote that is not committed", () => {
  committedHarness();
  write("verify/demo/examples/02-loop.ts", "// another example\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "example");
  write("verify/demo/results/transcripts/02-loop.json", transcript("Loop."));
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /02-loop\.json \(untracked\)/);
});

test("fails on a committed transcript the run deleted", () => {
  committedHarness();
  rmSync(join(repo, "verify/demo/results/transcripts/01-call.json"));
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /01-call\.json \(deleted\)/);
});

test("fails on a committed transcript whose example no longer exists", () => {
  committedHarness();
  git("rm", "--quiet", "verify/demo/examples/01-call.ts");
  git("commit", "--quiet", "-m", "remove the example");
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /01-call\.json \(no example verify\/demo\/examples\/01-call\.ts\)/);
});

/** A repository with one of our own packages, whose example and transcript are committed and no run results. */
function committedPackage() {
  committedHarness();
  write("packages/sdk/examples/01-call.ts", "// an example\n");
  write("packages/sdk/results/transcripts/01-call.json", transcript("Hello."));
  git("add", ".");
  git("commit", "--quiet", "-m", "package transcript");
}

test("fails when one of our own packages' transcripts changed", () => {
  committedPackage();
  write("packages/sdk/results/transcripts/01-call.json", transcript("Hello there."));
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /packages\/sdk\/results\/transcripts\/01-call\.json: \/events\/1\/message\/parts\/0\/text/);
});

test("fails on a transcript one of our packages wrote that is not committed", () => {
  committedPackage();
  write("packages/sdk/results/transcripts/02-loop.json", transcript("Loop."));
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /packages\/sdk\/results\/transcripts\/02-loop\.json \(untracked\)/);
});

test("fails on a package transcript whose example no longer exists", () => {
  committedPackage();
  git("rm", "--quiet", "packages/sdk/examples/01-call.ts");
  git("commit", "--quiet", "-m", "remove the example");
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /01-call\.json \(no example packages\/sdk\/examples\/01-call\.ts\)/);
});

/** A release tracker shaped like the ones ahead-of-release.mjs writes, for the demo harness that `committedHarness()` commits. */
const tracker = ({
  latest = "1.0.0",
  main = "a".repeat(40),
  exports = ["One"],
  exportsKey = "exportsOnMainNotIn250",
} = {}) =>
  `${JSON.stringify(
    { checkedAt: "2026-11-27T00:00:00.000Z", latest: { demo: latest }, main, [exportsKey]: exports },
    null,
    2,
  )}\n`;

function committedTracker() {
  committedHarness();
  write("verify/demo/results/latest-releases.json", tracker());
  git("add", ".");
  git("commit", "--quiet", "-m", "tracker");
}

test("passes when only the upstream main branch moved in a release tracker", () => {
  committedTracker();
  write("verify/demo/results/latest-releases.json", tracker({ main: "b".repeat(40), exports: ["One", "Two"] }));
  const run = drift();
  assert.equal(run.status, 0, run.stderr);
});

test("reports a new release in a release tracker and passes", () => {
  committedTracker();
  write("verify/demo/results/latest-releases.json", tracker({ latest: "1.0.1" }));
  const run = drift();
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /latest-releases\.json: \/latest\/demo: "1\.0\.0" -> "1\.0\.1"/);
});

// The export list's key names the pinned release, so a pin bump renames it; that alone is not drift.
test("passes when a pin bump renames the release tracker's export key", () => {
  committedTracker();
  write("verify/demo/results/latest-releases.json", tracker({ exportsKey: "exportsOnMainNotIn260", exports: ["Two"] }));
  const run = drift();
  assert.equal(run.status, 0, run.stderr);
});

/** Commits `value` as the result file `name` of a harness, by default the demo harness, whose docs mirror is committed. */
function committedResult(name, value, harness = "demo") {
  committedHarness();
  writeResult(name, value, harness);
  git("add", ".");
  git("commit", "--quiet", "-m", name);
}

const writeResult = (name, value, harness = "demo") =>
  write(`verify/${harness}/results/${name}`, JSON.stringify(value, null, 2));

const apiError = { line: 3, code: 2339, kind: "api", message: "Property 'x' does not exist on type 'Options'." };
const block = (id, fields = {}) => ({ id, page: "guide.md", line: 10, errors: [], status: "pass", ...fields });
const mismatch = { status: "api-mismatch", errors: [apiError] };

test("fails when a doc block that passed no longer does", () => {
  committedResult("typecheck-docs.json", [block("guide__01"), block("guide__02")]);
  writeResult("typecheck-docs.json", [block("guide__01"), block("guide__02", { status: "fragment" })]);
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /typecheck-docs\.json: guide__02: pass -> fragment/);
});

test("fails when a failing doc block fails for another reason", () => {
  committedResult("typecheck-docs.json", [block("guide__01", mismatch)]);
  const renamed = { ...apiError, message: "Property 'y' does not exist on type 'Options'." };
  writeResult("typecheck-docs.json", [block("guide__01", { ...mismatch, errors: [renamed] })]);
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /guide__01: api-mismatch: .*'x'.* -> api-mismatch: .*'y'/);
});

test("fails when a doc block is no longer checked", () => {
  committedResult("typecheck-docs.json", [block("guide__01"), block("guide__02")]);
  writeResult("typecheck-docs.json", [block("guide__01")]);
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /guide__02: pass -> \(no longer checked\)/);
});

test("reports a doc block that got better and passes", () => {
  committedResult("typecheck-docs.json", [block("guide__01", mismatch), block("guide__02", mismatch)]);
  writeResult("typecheck-docs.json", [
    block("guide__01"),
    block("guide__02", { ...mismatch, status: "ahead-of-release", aheadOf: ["x"] }),
  ]);
  const run = drift();
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /guide__01: api-mismatch: .* -> pass/);
  assert.match(run.stdout, /guide__02: api-mismatch: .* -> ahead-of-release/);
});

test("fails when a doc block that ran now stops with an error, and passes when it is the other way round", () => {
  const ran = [{ id: "guide__01", outcome: "ran", exit: 0, modelCalls: 1 }];
  const failed = [{ id: "guide__01", outcome: "error", exit: 1, modelCalls: 0 }];
  committedResult("run-docs.json", ran);
  writeResult("run-docs.json", failed);
  const worse = drift();
  assert.equal(worse.status, 1);
  assert.match(worse.stderr, /run-docs\.json: guide__01: ran -> error/);
  git("commit", "--quiet", "-am", "the error");
  writeResult("run-docs.json", ran);
  assert.equal(drift().status, 0);
});

test("passes when a doc block runs for the first time, and fails when it stops with an error", () => {
  const first = { id: "guide__01", outcome: "ran", exit: 0 };
  committedResult("run-docs.json", [first]);
  writeResult("run-docs.json", [first, { id: "guide__02", outcome: "ran", exit: 0 }]);
  assert.equal(drift().status, 0);
  writeResult("run-docs.json", [first, { id: "guide__02", outcome: "error", exit: 1 }]);
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /guide__02: not in the committed run: error/);
});

test("fails when a mismatch cause covers another doc block, and passes when it covers fewer", () => {
  const causes = (files, errors) => ({ "call-shape": { errors, files, example: "guide.md:12 no such call" } });
  committedResult("mismatch-causes.json", causes(["guide__01", "guide__02"], 2));
  writeResult("mismatch-causes.json", causes(["guide__01"], 1));
  assert.equal(drift().status, 0);
  writeResult("mismatch-causes.json", causes(["guide__01", "guide__03"], 2));
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /mismatch-causes\.json: call-shape: new guide__03/);
});

// The Claude docs are fetched on every run, so their blocks move, come and go while nothing of ours changes.
const LIVE = "claude-agent-sdk";

test("passes when blocks of the live docs move, are added or are removed", () => {
  committedResult("typecheck-docs.json", [block("guide__01"), block("guide__02", mismatch), block("guide__03")], LIVE);
  // A new first block shifts every number and line after it, and the page's last block is gone.
  writeResult(
    "typecheck-docs.json",
    [block("guide__01", { status: "fragment" }), block("guide__02"), block("guide__03", { ...mismatch, line: 60 })],
    LIVE,
  );
  const run = drift();
  assert.equal(run.status, 0, run.stderr);
});

test("fails when a page of the live docs has a problem it didn't have", () => {
  committedResult(
    "typecheck-docs.json",
    [block("guide__01"), block("other__01", { page: "other.md", ...mismatch })],
    LIVE,
  );
  writeResult(
    "typecheck-docs.json",
    [block("guide__01", mismatch), block("other__01", { page: "other.md", ...mismatch })],
    LIVE,
  );
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /typecheck-docs\.json: guide\.md: new api-mismatch: .*'x' does not exist/);
});

test("fails when a second block on a live page has the same problem", () => {
  committedResult("typecheck-docs.json", [block("guide__01"), block("guide__02", mismatch)], LIVE);
  writeResult("typecheck-docs.json", [block("guide__01", mismatch), block("guide__02", mismatch)], LIVE);
  assert.equal(drift().status, 1);
});

test("fails when more blocks of a live page stop with an error", () => {
  const run = (id, outcome) => ({ id, page: "guide.md", outcome, exit: outcome === "ran" ? 0 : 1 });
  committedResult("run-docs.json", [run("guide__01", "ran"), run("guide__02", "error")], LIVE);
  writeResult("run-docs.json", [run("guide__01", "error"), run("guide__02", "error")], LIVE);
  const result = drift();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /run-docs\.json: guide\.md: new error/);
});

test("fails when the live docs yield no block at all", () => {
  committedResult("typecheck-docs.json", [block("guide__01")], LIVE);
  writeResult("typecheck-docs.json", [], LIVE);
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /typecheck-docs\.json: no doc block was checked/);
});

/** A fact-check of the live docs against the pinned package, shaped as factcheck-api.mjs writes it. */
const factcheck = (options = {}) => ({
  package: "sdk@1.0.0",
  checks: { options: { documented: 2, actual: 3, undocumented: ["c"], notInPackage: [], ...options } },
});

test("fails when the live docs name an option the pinned package lacks", () => {
  committedResult("factcheck-api.json", factcheck(), LIVE);
  writeResult("factcheck-api.json", factcheck({ documented: 3, notInPackage: ["z"] }), LIVE);
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /factcheck-api\.json: options: notInPackage: new z/);
});

test("fails when the package itself exports another number of options", () => {
  committedResult("factcheck-api.json", factcheck(), LIVE);
  writeResult("factcheck-api.json", factcheck({ actual: 2 }), LIVE);
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /factcheck-api\.json: options: actual: 3 -> 2/);
});

test("passes when the live docs now document an option they left out", () => {
  committedResult("factcheck-api.json", factcheck(), LIVE);
  writeResult("factcheck-api.json", factcheck({ documented: 3, undocumented: [] }), LIVE);
  const run = drift();
  assert.equal(run.status, 0, run.stderr);
});
