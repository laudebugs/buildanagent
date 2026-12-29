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

/** `count` blocks of the live docs on one page, made by `make(id)`. */
const many = (count, make) => Array.from({ length: count }, (_, i) => make(`guide__${i + 1}`));

// The Claude docs are fetched on every run, so their blocks move, come and go while nothing of ours changes.
const LIVE = "claude-agent-sdk";

test("passes when blocks of the live docs move, are added or are removed", () => {
  // Enough other blocks that the few which change stay under the share that may go.
  const rest = many(30, (id) => block(`rest_${id}`, { page: "rest.md" }));
  committedResult(
    "typecheck-docs.json",
    [block("guide__01"), block("guide__02", mismatch), block("guide__03"), block("guide__04"), ...rest],
    LIVE,
  );
  // A new first block shifts every number and line after it, and the page's last block is gone.
  writeResult(
    "typecheck-docs.json",
    [
      block("guide__01", { status: "fragment" }),
      block("guide__02"),
      block("guide__03", { ...mismatch, line: 60 }),
      ...rest,
    ],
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

const liveRun = (id, page, outcome, toolResults = 0) => ({ id, page, outcome, modelRequests: 1, toolResults });

test("fails when a page of the live docs is gone or has no code block left", () => {
  const guide = many(30, (id) => block(id));
  committedResult("typecheck-docs.json", [...guide, block("small__01", { page: "small.md" })], LIVE);
  writeResult("typecheck-docs.json", guide, LIVE);
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /typecheck-docs\.json: small\.md: no doc block left \(1 before\)/);
});

test("fails when the live docs lose more than a tenth of their blocks, and passes at a tenth", () => {
  committedResult(
    "typecheck-docs.json",
    many(20, (id) => block(id)),
    LIVE,
  );
  writeResult(
    "typecheck-docs.json",
    many(18, (id) => block(id)),
    LIVE,
  );
  assert.equal(drift().status, 0);
  writeResult(
    "typecheck-docs.json",
    many(17, (id) => block(id)),
    LIVE,
  );
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /doc blocks: 20 -> 17, more than 10% fewer/);
});

test("fails when more than a tenth of the live blocks that passed are now only fragments", () => {
  committedResult(
    "typecheck-docs.json",
    many(20, (id) => block(id)),
    LIVE,
  );
  const fragments = many(20, (id) => block(id, id <= "guide__12" ? { status: "fragment" } : {}));
  writeResult("typecheck-docs.json", fragments, LIVE);
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /pass: 20 -> \d+, more than 10% fewer/);
});

test("fails when a live block that called the model now ends without a call", () => {
  committedResult(
    "run-docs.json",
    many(30, (id) => liveRun(id, "guide.md", "ran")),
    LIVE,
  );
  const quiet = many(30, (id) => liveRun(id, "guide.md", id === "guide__1" ? "exited-no-model-call" : "ran"));
  writeResult("run-docs.json", quiet, LIVE);
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /guide\.md: 1 block no longer calls the model/);
});

test("fails when the live blocks no longer use a tool", () => {
  committedResult("run-docs.json", [liveRun("guide__01", "guide.md", "ran", 3)], LIVE);
  writeResult("run-docs.json", [liveRun("guide__01", "guide.md", "ran", 0)], LIVE);
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /used a tool: 1 -> 0/);
});

test("passes and prints the counts of each result when a live page gains a block", () => {
  committedResult("typecheck-docs.json", [block("guide__01")], LIVE);
  writeResult("typecheck-docs.json", [block("guide__01"), block("guide__02", { status: "fragment" })], LIVE);
  const run = drift();
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /doc blocks: 1 -> 2/);
  assert.match(run.stdout, /pass: 1 -> 1/);
  assert.match(run.stdout, /fragment: 0 -> 1/);
});

/** A block as Cloudflare's harness reports it: the Workers' answers with the block's outcome. */
const worker = ({ status = 200, mcpInitialized = true, fetchStatus = 200, chatStatus, failures, ...fields } = {}) => ({
  id: "guide__01",
  outcome: "ran",
  modelCalls: 1,
  report: [{ name: "MyAgent", status, chatStatus, mcp: true, mcpInitialized }],
  defaultFetch: { status: fetchStatus },
  ...(failures ? { failures } : {}),
  ...fields,
});

test("fails when a Worker of a doc block answers with an error it didn't give", () => {
  for (const [change, message] of [
    [{ status: 404 }, /guide__01: MyAgent status: 200 -> 404/],
    [{ mcpInitialized: false }, /guide__01: MyAgent mcpInitialized: true -> false/],
    [{ fetchStatus: 404 }, /guide__01: default fetch status: 200 -> 404/],
    [{ failures: ["MyAgent: no binding"] }, /guide__01: ran -> ran: MyAgent: no binding/],
    [{ error: "it broke" }, /guide__01: ran -> ran: it broke/],
  ]) {
    committedResult("run-docs.json", [worker()]);
    writeResult("run-docs.json", [worker(change)]);
    const run = drift();
    assert.equal(run.status, 1, JSON.stringify(change));
    assert.match(run.stderr, message);
    rmSync(repo, { recursive: true, force: true });
  }
});

test("fails when a doc block fails with another text, and passes when one of its failures is gone", () => {
  const outcome = "needs-binding";
  committedResult("run-docs.json", [worker({ outcome, failures: ["A: one", "B: two"] })]);
  writeResult("run-docs.json", [worker({ outcome, failures: ["A: one"] })]);
  assert.equal(drift().status, 0);
  writeResult("run-docs.json", [worker({ outcome, failures: ["A: one", "B: three"] })]);
  assert.equal(drift().status, 1);
});

test("fails when a Worker no longer completes the chat", () => {
  committedResult("run-docs.json", [worker({ chatStatus: "completed" })]);
  writeResult("run-docs.json", [worker({ chatStatus: "error" })]);
  const run = drift();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /MyAgent chatStatus: completed -> error/);
});

test("fails when a doc block no longer calls a tool, and passes when it calls others", () => {
  const ran = { id: "guide__01", outcome: "ran", toolCalls: ["read", "write"] };
  committedResult("run-docs.json", [ran]);
  writeResult("run-docs.json", [{ ...ran, toolCalls: ["read"] }]);
  assert.equal(drift().status, 0);
  for (const toolCalls of [[], undefined]) {
    writeResult("run-docs.json", [{ ...ran, toolCalls }]);
    const run = drift();
    assert.equal(run.status, 1);
    assert.match(run.stderr, /guide__01: tool calls: read, write -> none/);
  }
});

test("passes when a Worker that answered with an error now works", () => {
  committedResult("run-docs.json", [worker({ status: 500, mcpInitialized: false })]);
  writeResult("run-docs.json", [worker()]);
  const run = drift();
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /MyAgent status: 500 -> 200/);
});

test("prints every other change of a doc block's result and passes", () => {
  const ran = { id: "guide__01", outcome: "ran", toolCalls: ["read", "write"], leftOpen: false };
  committedResult("run-docs.json", [ran]);
  writeResult("run-docs.json", [{ ...ran, toolCalls: ["read"], leftOpen: true }]);
  const run = drift();
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /guide__01\/toolCalls\/1: "write" -> \(absent\)/);
  assert.match(run.stdout, /guide__01\/leftOpen: false -> true/);
});

test("passes when upstream's main branch drops a name again, in the block and in the list of causes", () => {
  const ahead = { ...mismatch, status: "ahead-of-release", aheadOf: ["x"] };
  committedResult("typecheck-docs.json", [block("guide__01", ahead)]);
  writeResult("mismatch-causes.json", {});
  git("add", ".");
  git("commit", "--quiet", "-m", "causes");
  writeResult("typecheck-docs.json", [block("guide__01", mismatch)]);
  writeResult("mismatch-causes.json", { other: { errors: 1, files: ["guide__01"], example: "guide.md:12" } });
  const run = drift();
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /guide__01: ahead-of-release: .* -> api-mismatch/);
});

test("passes when a doc block has fewer of the same errors", () => {
  const second = { ...apiError, message: "Property 'y' does not exist on type 'Options'." };
  committedResult("typecheck-docs.json", [block("guide__01", { ...mismatch, errors: [apiError, second] })]);
  writeResult("typecheck-docs.json", [block("guide__01", mismatch)]);
  const run = drift();
  assert.equal(run.status, 0, run.stderr);
});

test("fails when a release tracker lost a package", () => {
  for (const latest of [{}, undefined]) {
    committedTracker();
    write("verify/demo/results/latest-releases.json", JSON.stringify({ latest, main: "a".repeat(40) }));
    const run = drift();
    assert.equal(run.status, 1);
    assert.match(run.stderr, /latest-releases\.json: demo: no release found \(1\.0\.0 before\)/);
    rmSync(repo, { recursive: true, force: true });
  }
});

/** Runs the check as the weekly update job does, which names the versions it raised. */
const driftAfter = (bumps) =>
  spawnSync(process.execPath, [script], { cwd: repo, encoding: "utf8", env: { ...process.env, BUMPS: bumps } });

test("takes the versions of a planned update as expected, in a fact-check and a transcript", () => {
  committedHarness();
  writeResult("factcheck-api.json", { package: "demo@1.0.0", checks: { options: { actual: 3 } } });
  git("add", ".");
  git("commit", "--quiet", "-m", "fact-check");
  writeResult("factcheck-api.json", { package: "demo@1.1.0", checks: { options: { actual: 3 } } });
  const bumped = transcript("Hello.").replace("demo@1.0.0", "demo@1.1.0");
  write("verify/demo/results/transcripts/01-call.json", bumped);
  assert.equal(drift().status, 1, "without the plan, another version is a difference");
  assert.equal(driftAfter("demo@1.2.0").status, 1, "a version the plan didn't name");
  const run = driftAfter("other@2.0.0 demo@1.1.0");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /as planned: demo@1\.0\.0 -> demo@1\.1\.0 in 2 result file\(s\)/);

  write("verify/demo/results/transcripts/01-call.json", bumped.replace("Hello.", "Bye."));
  const worse = driftAfter("demo@1.1.0");
  assert.equal(worse.status, 1);
  assert.match(worse.stderr, /\/events\/1\/message\/parts\/0\/text/);
  assert.doesNotMatch(worse.stderr, /\/pin/, "only the unexpected difference is listed as worse");
});

test("fails when a pin moves to a planned version of another package", () => {
  committedHarness();
  write("verify/demo/results/transcripts/01-call.json", transcript("Hello.").replace("demo@1.0.0", "other@2.0.0"));
  const run = driftAfter("other@2.0.0");
  assert.equal(run.status, 1);
  assert.match(run.stderr, /\/pin: "demo@1\.0\.0" -> "other@2\.0\.0"/);
});
