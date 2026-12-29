// Offline checks for report-scheduled-run.yml, which opens or updates an issue when a scheduled run fails and closes it
// when one succeeds, and for the jobs of verify.yml and sdk-updates.yml that call it. The step runs under bash against a
// stand-in gh, so nothing touches the network. Run with `node --test scripts/ci/*.test.mjs`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const workflows = fileURLToPath(new URL("../../.github/workflows", import.meta.url));
const read = (name) => parse(readFileSync(join(workflows, name), "utf8"));
const report = read("report-scheduled-run.yml");
const [step] = report.jobs.report.steps;

const dirs = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

// Logs each call's arguments as a JSON line. It answers a list of issues from $ISSUES, through jq as gh does, and
// fails on any other call but the two that write an issue.
const FAKE_GH = `#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const args = process.argv.slice(2);
require("node:fs").appendFileSync(process.env.GH_LOG, JSON.stringify(args) + "\\n");
if (args.includes("--jq")) {
  process.stdout.write(execFileSync("jq", ["-r", args[args.indexOf("--jq") + 1]], { input: process.env.ISSUES }));
} else if (!/^(PATCH|POST) repos\\/o\\/r\\/issues(\\/\\d+)?$/.test(args.slice(2, 4).join(" "))) {
  console.error("fake gh: unexpected call " + args.join(" "));
  process.exit(5);
}
`;

const TITLE = "Scheduled run failed: verify";

/** Runs the step as the workflow `verify` would after run 7, with `issues` open. Returns gh's calls that write. */
function runReport(issues, { failed = "true", attempt = 1 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "report-scheduled-run-"));
  dirs.push(dir);
  writeFileSync(join(dir, "gh"), FAKE_GH);
  chmodSync(join(dir, "gh"), 0o755);
  const log = join(dir, "log");
  const run = spawnSync("bash", ["-e", "-c", step.run], {
    encoding: "utf8",
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      GH_LOG: log,
      ISSUES: JSON.stringify(issues),
      GH_TOKEN: "token",
      REPO: "o/r",
      WORKFLOW: "verify",
      FAILED: failed,
      ATTEMPT: String(attempt),
      RUN_URL: "https://github.com/o/r/actions/runs/7",
    },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(existsSync(log));
  const [list, ...writes] = readFileSync(log, "utf8").trim().split("\n").map(JSON.parse);
  assert.match(list.join(" "), /state=open&creator=github-actions%5Bbot%5D/, "only the bot's own open issues count");
  assert.ok(list.includes("--paginate"), "GitHub lists at most 100 issues a page, so the step reads every page");
  return writes;
}

describe("report-scheduled-run.yml", () => {
  test("opens an issue that links to the run when none is open", () => {
    const writes = runReport([{ number: 3, title: "Scheduled run failed: sdk-updates" }]);
    assert.equal(writes.length, 1);
    const call = writes[0].join(" ");
    assert.match(call, /--method POST repos\/o\/r\/issues /);
    assert.ok(call.includes(`title=${TITLE}`));
    assert.ok(call.includes("https://github.com/o/r/actions/runs/7"));
  });

  test("updates the open issue instead of opening another", () => {
    const writes = runReport([
      { number: 9, title: TITLE },
      { number: 4, title: TITLE },
    ]);
    assert.equal(writes.length, 1);
    assert.match(writes[0].join(" "), /--method PATCH repos\/o\/r\/issues\/9 .*runs\/7/s);
  });

  test("never writes to a pull request with the issue's title, which GitHub lists among the issues", () => {
    const writes = runReport([{ number: 5, title: TITLE, pull_request: { url: "u" } }]);
    assert.match(writes[0].join(" "), /--method POST/);
  });

  test("closes the open issue after a successful run, naming the run", () => {
    const writes = runReport([{ number: 9, title: TITLE }], { failed: "false" });
    assert.equal(writes.length, 1);
    assert.match(writes[0].join(" "), /--method PATCH repos\/o\/r\/issues\/9 .*state=closed.*runs\/7/s);
  });

  test("closes every issue of its own, if there are several", () => {
    const issues = [
      { number: 9, title: TITLE },
      { number: 4, title: TITLE },
    ];
    const closed = runReport(issues, { failed: "false" }).map((call) => call[3]);
    assert.deepEqual(closed, ["repos/o/r/issues/9", "repos/o/r/issues/4"]);
  });

  test("leaves everything alone after a successful run when no issue of its own is open", () => {
    const issues = [
      { number: 3, title: "Scheduled run failed: sdk-updates" },
      { number: 6, title: "Live run 2026-12-01: 2 flow differences" },
      { number: 5, title: TITLE, pull_request: { url: "u" } },
    ];
    assert.deepEqual(runReport(issues, { failed: "false" }), []);
  });

  const linkedTo = (run) => `Latest failed run, 2026-12-27: https://github.com/o/r/actions/runs/${run}\n\nLater text.`;

  test("a later attempt that succeeds closes only the issue that links to the same run", () => {
    const issues = [
      { number: 9, title: TITLE, body: linkedTo(7) },
      { number: 8, title: TITLE, body: linkedTo(71) },
      { number: 4, title: TITLE, body: linkedTo(6) },
      { number: 3, title: TITLE, body: null },
    ];
    const closed = runReport(issues, { failed: "false", attempt: 2 });
    assert.deepEqual(
      closed.map((call) => call[3]),
      ["repos/o/r/issues/9"],
    );
    assert.deepEqual(runReport(issues.slice(1), { failed: "false", attempt: 2 }), []);
  });

  test("a later attempt that fails neither opens an issue nor updates one", () => {
    assert.deepEqual(runReport([], { attempt: 2 }), []);
    assert.deepEqual(runReport([{ number: 9, title: TITLE, body: linkedTo(8) }], { attempt: 2 }), []);
  });

  test("may write issues and nothing else, and runs no code but gh's", () => {
    assert.deepEqual(report.permissions, {});
    assert.deepEqual(report.jobs.report.permissions, { issues: "write" });
    assert.equal(report.jobs.report.steps.length, 1);
    assert.equal(step.uses, undefined);
    assert.doesNotMatch(step.run, /\bnode\b|\bnpm\b|\bpnpm\b|\bnpx\b|git clone|\$\{\{/);
    assert.deepEqual(report.on, { workflow_call: { inputs: { failed: report.on.workflow_call.inputs.failed } } });
    assert.equal(report.on.workflow_call.inputs.failed.required, true);
    assert.equal(step.env.FAILED, `\${{ inputs.failed }}`);
    assert.equal(step.env.ATTEMPT, `\${{ github.run_attempt }}`);
  });
});

/**
 * Whether `name`'s report job would report a failed run, given each job's result and the plan job's `any` output. The
 * operators of a workflow expression that this condition uses read the same in JavaScript.
 */
function reportsFailure(name, results, any) {
  const expression = read(name).jobs["report-run"].with.failed.replace(/^\$\{\{(.*)\}\}$/s, "$1");
  const script = expression.replace(/needs\.([\w-]+)\./g, 'needs["$1"].');
  const needs = Object.fromEntries(Object.entries(results).map(([job, result]) => [job, { result, outputs: { any } }]));
  return new Function("needs", `return ${script};`)(needs);
}

for (const name of ["verify.yml", "sdk-updates.yml"]) {
  const { "report-run": job, ...others } = read(name).jobs;
  const allSucceeded = Object.fromEntries(Object.keys(others).map((other) => [other, "success"]));

  test(`${name} reports every scheduled run, and none that a person started`, () => {
    assert.deepEqual(job.needs, Object.keys(others));
    assert.equal(job.if, `\${{ always() && github.event_name == 'schedule' }}`);
    assert.deepEqual(job.permissions, { issues: "write" });
    assert.equal(job.uses, "./.github/workflows/report-scheduled-run.yml");
    assert.equal(job.secrets, undefined);
  });

  test(`${name} reports a success only when every job succeeded`, () => {
    assert.equal(reportsFailure(name, allSucceeded, "true"), false);
    for (const other of Object.keys(others)) {
      // A job that runs into its time limit counts as cancelled.
      for (const result of ["failure", "cancelled", "skipped"]) {
        assert.equal(reportsFailure(name, { ...allSucceeded, [other]: result }, "true"), true, `${other}: ${result}`);
      }
    }
  });
}

test("sdk-updates.yml reports a success when the plan finds no update, so the jobs after it are skipped", () => {
  const nothingToUpdate = {
    plan: "success",
    "every-harness-planned": "success",
    update: "skipped",
    "open-pr": "skipped",
  };
  assert.equal(reportsFailure("sdk-updates.yml", nothingToUpdate, "false"), false);
  const harnessLeftOut = { ...nothingToUpdate, "every-harness-planned": "failure" };
  assert.equal(reportsFailure("sdk-updates.yml", harnessLeftOut, "false"), true);
  const planFailed = { ...nothingToUpdate, plan: "failure", "every-harness-planned": "skipped" };
  assert.equal(reportsFailure("sdk-updates.yml", planFailed, undefined), true);
});

test("verify.yml checks every harness when a docs page is missing, and then fails", () => {
  const { steps } = read("verify.yml").jobs.verify;
  const indexOf = (find) => steps.findIndex(find);
  const docs = indexOf((s) => s.id === "docs");
  const verify = indexOf((s) => s.id === "verify");
  const drift = indexOf((s) => s.run === "node scripts/ci/results-drift.mjs");
  const fail = indexOf((s) => s.if === `\${{ !cancelled() && steps.docs.outcome == 'failure' }}`);
  const upload = indexOf((s) => s.uses?.startsWith("actions/upload-artifact@"));
  assert.ok(docs !== -1 && docs < verify && verify < drift && drift < fail && fail < upload);
  assert.equal(steps[docs]["continue-on-error"], true);
  assert.match(steps[docs].run, /run fetch-docs$/);
  // Without --no-bail, pnpm skips the harnesses after the first that fails, as Claude's does without its docs.
  assert.equal(steps[verify].run, "pnpm -r --no-bail --if-present verify");
  assert.equal(steps[drift].if, `\${{ !cancelled() && steps.verify.outcome != 'skipped' }}`);
  assert.match(steps[fail].run, /exit 1/);
});

test("verify.yml checks the results and the alerts in jobs that don't wait for each other", () => {
  const { verify, audit } = read("verify.yml").jobs;
  assert.equal(verify.needs, undefined);
  assert.equal(audit.needs, undefined);
  assert.ok(verify.steps.some((s) => s.run === "node scripts/ci/results-drift.mjs"));
  assert.ok(audit.steps.some((s) => s.run === "pnpm audit --audit-level high"));
});
