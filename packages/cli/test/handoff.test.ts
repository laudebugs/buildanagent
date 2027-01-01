// A handoff at the terminal: the CLI shows the site, what is in the way and the address to open, takes `finished` or
// `cancelled` or their first letters, and says which site waits when nobody answers.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CliOptions } from "@buildanagent/cli";
import type { SessionEntry } from "@buildanagent/protocol";
import {
  clarificationTool,
  defineTool,
  type HandoffCheck,
  type HandoffEndListener,
  type ToolResult,
} from "@buildanagent/sdk";
import { afterEach, describe, test } from "vitest";
import { groupRequests } from "../src/ask.js";
import { callsNotRun } from "../src/not-run.js";
import type { PersonRequest } from "../src/watch.js";
import { callTool, cli, jsonLines, recordingTool, reply, scripted, stateDir, terminal } from "./cli-helpers.js";

let cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  cleanups = [];
});
const fresh = () => {
  const state = stateDir();
  cleanups.push(state.cleanup);
  return state.dir;
};

const LOGIN = { site: "https://bank.example", obstacle: "login", partition: "auth" } as const;

/** The options of a CLI whose `checkout` tool stops at `handoff`. */
function checkout(handoff: { externalUrl?: string } = {}): Omit<CliOptions, "io"> {
  const definition = defineTool({
    name: "checkout",
    description: "Pays for the cart.",
    inputSchema: { type: "object", properties: {} },
    execute: async (): Promise<ToolResult> => ({
      content: [{ type: "text", text: "waiting for the person" }],
      pause: { kind: "handoff", handoff: { ...LOGIN, ...handoff } },
    }),
  });
  return {
    tools: [{ name: "checkout", source: "builtin", definition: definition as never }],
    rules: { allow: [{ tool: "checkout" }] },
  };
}

const steps = (...answers: string[]) =>
  scripted([{ content: [callTool("c1", "checkout", {})] }, ...answers.map((answer) => reply(answer))]);

const QUESTION = "Finished or cancelled? [finished/cancelled, or f/c] ";
const WAITS = "checkout waits for you at https://bank.example: login\n";

/** The session id that a command printed when it started. */
const sessionOf = (stderr: string): string => /^session (\S+)/m.exec(stderr)?.[1] as string;

test.each([
  ["finished", /but nobody confirmed it/],
  ["f", /but nobody confirmed it/],
  ["cancelled", /The person cancelled the step/],
  ["C", /The person cancelled the step/],
])("chat shows the site and the step, and takes %s as the report", async (word, read) => {
  const term = terminal(["Buy it", "", "y", "finish", word]);
  const { model, adapter } = steps("All right.");
  const options = checkout({ externalUrl: "https://id.example/sign-in" });
  assert.equal(await cli(term, fresh(), ["chat"], { model, ...options }), 0);
  const shown =
    "checkout needs you to take over at https://bank.example: login\n    Open: https://id.example/sign-in\n";
  const stderr = term.stderr.join("");
  assert.ok(stderr.includes(shown + QUESTION.repeat(4)), stderr);
  assert.ok(!stderr.includes(QUESTION.repeat(5)), "an answer that fits is not asked again");
  assert.ok(!stderr.includes("waits for you"));
  assert.match(JSON.stringify(adapter.calls[1]?.context.messages.at(-1)), read);
});

test("a handoff with no address to open shows none, and never shows the browser's partition", async () => {
  const term = terminal(["Buy it", "c"]);
  await cli(term, fresh(), ["chat"], { model: steps("All right.").model, ...checkout() });
  const stderr = term.stderr.join("");
  assert.ok(stderr.includes(`take over at https://bank.example: login\n${QUESTION}`), stderr);
  assert.doesNotMatch(stderr, /Open:|partition|\bauth\b/);
});

test("run asks nothing: it says which site waits and exits with 3, and resume asks later", async () => {
  const dir = fresh();
  const term = terminal(["finished"]);
  assert.equal(await cli(term, dir, ["run", "Buy it"], { model: steps().model, ...checkout() }), 3);
  const stderr = term.stderr.join("");
  assert.ok(!stderr.includes("Finished or cancelled?"));
  assert.match(stderr, new RegExp(`${WAITS}\\[awaiting_handoff\\].*answer with: buildanagent resume `));
  const later = terminal(["finished"]);
  const { model, adapter } = scripted([reply("Paid.")]);
  assert.equal(await cli(later, dir, ["resume", sessionOf(stderr)], { model, ...checkout() }), 0);
  adapter.assertComplete();
  assert.match(later.stdout.join(""), /Paid\./);
});

test("chat and resume say which site waits when input ends before a report", async () => {
  const dir = fresh();
  const term = terminal(["Buy it"]);
  assert.equal(await cli(term, dir, ["chat"], { model: steps().model, ...checkout() }), 0);
  const stderr = term.stderr.join("");
  assert.match(stderr, new RegExp(`${WAITS}\\[awaiting_handoff\\]`));
  const later = terminal([]);
  await cli(later, dir, ["resume", sessionOf(stderr)], { model: scripted([]).model, ...checkout() });
  assert.match(later.stderr.join(""), new RegExp(`${WAITS}\\[awaiting_handoff\\]`));
});

test("run --json prints only JSON lines for a handoff, and an event holds the site", async () => {
  const term = terminal();
  assert.equal(await cli(term, fresh(), ["run", "--json", "Buy it"], { model: steps().model, ...checkout() }), 3);
  assert.ok(!term.stderr.join("").includes("waits for you"));
  assert.ok(jsonLines(term).every((line) => typeof line.type === "string"));
  assert.ok(JSON.stringify(jsonLines(term)).includes('"site":"https://bank.example"'));
});

test("an app's checkHandoff says what happened after finished", async () => {
  const asked: unknown[] = [];
  const checkHandoff: HandoffCheck = async ({ handoff }) => {
    asked.push(handoff);
    return "confirmed";
  };
  const term = terminal(["Buy it", "f"]);
  const { model, adapter } = steps("Paid.");
  await cli(term, fresh(), ["chat"], { model, ...checkout(), checkHandoff });
  assert.deepEqual(asked, [LOGIN]);
  assert.match(JSON.stringify(adapter.calls[1]?.context.messages.at(-1)), /and the app confirmed it/);
});

test("an app's onHandoffEnd hears that the person cancelled", async () => {
  const endings: string[] = [];
  const onHandoffEnd: HandoffEndListener = ({ ending }) => void endings.push(ending);
  const { model } = steps("Stopped.");
  await cli(terminal(["Buy it", "c"]), fresh(), ["chat"], { model, ...checkout(), onHandoffEnd });
  assert.deepEqual(endings, ["cancelled"]);
});

test("two handoffs of the same call are asked about one by one", async () => {
  const term = terminal(["Buy both", "f", "c"]);
  const { model, adapter } = scripted([bothCheckouts, reply("One paid.")]);
  await cli(term, fresh(), ["chat"], { model, ...checkout() });
  adapter.assertComplete();
  assert.equal(term.stderr.join("").split(QUESTION).length - 1, 2);
});

const LOST = "Your answer was not used.";

/** One step that calls `checkout` twice, so that two handoffs wait. */
const bothCheckouts = { content: [callTool("c1", "checkout", {}), callTool("c2", "checkout", {})] };

/** The waits that a command named after its last question, in order. */
const waitsIn = (stderr: string): string[] => stderr.split("\n").filter((line) => line.includes(" waits for you"));

test("input that ends after the first of two handoffs names both, and says that the report was not used", async () => {
  const dir = fresh();
  const term = terminal(["Buy both", "f"]);
  const { model, adapter } = scripted([bothCheckouts]);
  assert.equal(await cli(term, dir, ["chat"], { model, ...checkout() }), 0);
  const stderr = term.stderr.join("");
  const wait = WAITS.trim();
  assert.deepEqual(waitsIn(stderr).sort(), [wait, `${wait}. ${LOST}`]);
  adapter.assertComplete();
  const later = terminal(["f", "f"]);
  const resumed = scripted([reply("Both paid.")]);
  await cli(later, dir, ["resume", sessionOf(stderr)], { model: resumed.model, ...checkout() });
  resumed.adapter.assertComplete();
  assert.equal(later.stderr.join("").split(QUESTION).length - 1, 2, "both steps are asked about again");
});

test("input that ends after an approval names it with the handoff, and the approved call never runs", async () => {
  const ran: unknown[] = [];
  const { tools = [], rules } = checkout();
  const options = { tools: [...tools, recordingTool("refund", ran)], rules: { ...rules, ask: [{ tool: "refund" }] } };
  const step = { content: [callTool("c1", "refund", { id: "o1" }), callTool("c2", "checkout", {})] };
  const term = terminal(["Refund and buy", "y"]);
  assert.equal(await cli(term, fresh(), ["chat"], { model: scripted([step]).model, ...options }), 0);
  const stderr = term.stderr.join("");
  assert.deepEqual(waitsIn(stderr), [`refund waits for your approval. ${LOST}`, WAITS.trim()]);
  assert.match(stderr, /\[awaiting_approval\].*answer with: buildanagent resume /);
  assert.deepEqual(ran, []);
});

test("input that ends after a question names it, and says that the answer was not used", async () => {
  const { tools = [], rules } = checkout();
  const ask = { name: "ask_user", source: "builtin" as const, definition: clarificationTool() as never };
  const step = { content: [callTool("c1", "ask_user", { question: "Which card?" }), callTool("c2", "checkout", {})] };
  const term = terminal(["Buy it", "The blue one"]);
  const options = { tools: [...tools, ask], rules: { allow: [...(rules?.allow ?? []), { tool: "ask_user" }] } };
  await cli(term, fresh(), ["chat"], { model: scripted([step]).model, ...options });
  assert.deepEqual(waitsIn(term.stderr.join("")), [`ask_user waits for your answer. ${LOST}`, WAITS.trim()]);
});

/** How many entries of `type` the session logs in `dir` hold. */
const entriesIn = (dir: string, type: SessionEntry["type"]): number =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".jsonl"))
    .reduce((count, name) => count + readFileSync(join(dir, name), "utf8").split(`"type":"${type}"`).length - 1, 0);

test("a report that was already written when input ends is not called unused", async () => {
  const dir = fresh();
  const term = terminal(["Buy both", "f"]);
  const isWritten = () => entriesIn(dir, "approval_resolved") > 0;
  const io = {
    ...term.io,
    async readLine() {
      const line = await term.io.readLine();
      // Input ends only once the first report is in the log.
      while (line === undefined && !isWritten()) await new Promise((resolve) => setTimeout(resolve, 5));
      return line;
    },
  };
  await cli({ ...term, io }, dir, ["chat"], { model: scripted([bothCheckouts]).model, ...checkout() });
  assert.deepEqual(waitsIn(term.stderr.join("")), [WAITS.trim()]);
});

test("an approval that waits for a handoff is called approved when input ends", async () => {
  const dir = fresh();
  const ran: unknown[] = [];
  const { tools = [] } = checkout();
  const oneAtATime = tools.map((tool) => ({
    ...tool,
    definition: { ...tool.definition, executionMode: "sequential" as const },
  }));
  const options = {
    tools: [...oneAtATime, recordingTool("refund", ran)],
    rules: { ask: [{ tool: "checkout" }, { tool: "refund" }] },
  };
  const step = { content: [callTool("c1", "checkout", {}), callTool("c2", "refund", { id: "o1" })] };
  const term = terminal(["Buy and refund", "y", "y"]);
  const io = {
    ...term.io,
    async readLine() {
      const line = await term.io.readLine();
      // Input ends only once both approvals are in the log and the resume that took them has paused.
      const isPaused = () =>
        entriesIn(dir, "approval_resolved") === 2 && entriesIn(dir, "turn_end") === entriesIn(dir, "turn_start");
      while (line === undefined && !isPaused()) await new Promise((resolve) => setTimeout(resolve, 5));
      return line;
    },
  };
  await cli({ ...term, io }, dir, ["chat"], { model: scripted([step]).model, ...options });
  const stderr = term.stderr.join("");
  assert.ok(!stderr.includes(LOST), stderr);
  assert.ok(
    stderr.includes(`${WAITS}refund is approved. It runs once the question or step before it is done.\n`),
    stderr,
  );
  assert.deepEqual(ran, []);
});

/** A `refund` whose calls run one after the other. Its first call lasts until the run is cancelled. */
function slowRefund(ran: string[]) {
  let started = () => {};
  const isRunning = new Promise<void>((resolve) => {
    started = resolve;
  });
  const definition = defineTool({
    name: "refund",
    description: "Refunds an order.",
    inputSchema: { type: "object", properties: {} },
    executionMode: "sequential",
    async execute(_input, { callId, signal }): Promise<ToolResult> {
      ran.push(callId);
      started();
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener("abort", () => resolve(), { once: true });
      });
      return { content: [{ type: "text", text: "refunded" }] };
    },
  });
  return { tool: { name: "refund", source: "builtin" as const, definition: definition as never }, isRunning };
}

test("an approved call that the stop cancels before it runs gets a line, and one that ran gets none", async () => {
  const ran: string[] = [];
  const { tool, isRunning } = slowRefund(ran);
  const { tools = [], rules } = checkout();
  const options = { tools: [...tools, tool], rules: { ...rules, ask: [{ tool: "refund" }] } };
  const step = {
    content: [callTool("c1", "refund", {}), callTool("c2", "refund", {}), callTool("c3", "checkout", {})],
  };
  const term = terminal(["Refund both and buy", "y"]);
  const io = {
    ...term.io,
    async readLine() {
      const line = await term.io.readLine();
      if (line === undefined) await isRunning;
      return line;
    },
  };
  await cli({ ...term, io }, fresh(), ["chat"], { model: scripted([step]).model, ...options });
  assert.deepEqual(ran, ["c1"], "one answer approved both calls, and the stop came while the first ran");
  const stderr = term.stderr.join("");
  assert.equal(stderr.split("refund was not run. Your answer was not used.\n").length - 1, 1, stderr);
  assert.deepEqual(waitsIn(stderr), [WAITS.trim()]);
});

describe("callsNotRun()", () => {
  const entry = (fields: object) => fields as SessionEntry;
  const call = entry({ type: "message_block", role: "assistant", block: { type: "tool_call", callId: "c1" } });
  const asked = (kind = "approval") =>
    entry({ type: "approval_requested", request: { id: `r-${kind}`, kind, callId: "c1" } });
  const result = (details?: object) => entry({ type: "tool_result", callId: "c1", tool: "refund", details });
  const cancelled = result({ failure: { kind: "not_run", reason: "run_aborted" } });
  const found = (path: SessionEntry[], hasAnswered = true) => callsNotRun(path, () => hasAnswered).length;

  test("finds a cancelled call that the person approved", () => {
    assert.equal(found([call, asked(), cancelled]), 1);
  });

  test.each<[string, SessionEntry[], boolean?]>([
    ["a call that ran", [call, asked(), result()]],
    ["a call whose tool threw", [call, asked(), result({ failure: { kind: "execution_error" } })]],
    ["a call that ran and asked before it was approved again", [call, asked("handoff"), asked(), cancelled]],
    ["a call that somebody else approved", [call, asked(), cancelled], false],
    ["a call of an earlier step", [call, asked(), cancelled, call]],
    ["a cancelled call that needed no answer", [call, cancelled]],
  ])("leaves out %s", (_, path, hasAnswered) => {
    assert.equal(found(path, hasAnswered), 0);
  });
});

test("a stored session shows where a person was needed, and the report", async () => {
  const dir = fresh();
  const term = terminal(["Buy it", "c"]);
  await cli(term, dir, ["chat"], { model: steps("All right.").model, ...checkout() });
  const replay = terminal();
  await cli(replay, dir, ["sessions", "replay", sessionOf(term.stderr.join(""))]);
  assert.match(
    replay.stdout.join(""),
    /\? checkout waited for a person at https:\/\/bank\.example: login\n\[turn ended: awaiting_handoff after 1 step\]\n {2}cancelled/,
  );
});

test("a waiting approval of the same call never takes a handoff into its group", () => {
  const params = (id: string, kind: string) => ({ request: { id, kind, tool: "checkout", inputHash: "h" } });
  const requests = [
    { method: "approval/request", params: params("a1", "approval") },
    { method: "handoff/request", params: params("h1", "handoff") },
  ] as unknown as PersonRequest[];
  const inputs = new Map([
    ["a1", {}],
    ["h1", {}],
  ]);
  assert.equal(groupRequests(requests, inputs).length, 2);
});
