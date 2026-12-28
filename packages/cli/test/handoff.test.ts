// A handoff at the terminal: the CLI shows the site, what is in the way and the address to open, takes `finished` or
// `cancelled` or their first letters, and says which site waits when nobody answers.
import assert from "node:assert/strict";
import type { CliOptions } from "@buildanagent/cli";
import { defineTool, type HandoffCheck, type ToolResult } from "@buildanagent/sdk";
import { afterEach, test } from "vitest";
import { groupRequests } from "../src/ask.js";
import type { PersonRequest } from "../src/watch.js";
import { callTool, cli, jsonLines, reply, scripted, stateDir, terminal } from "./cli-helpers.js";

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

test("two handoffs of the same call are asked about one by one", async () => {
  const term = terminal(["Buy both", "f", "c"]);
  const two = { content: [callTool("c1", "checkout", {}), callTool("c2", "checkout", {})] };
  const { model, adapter } = scripted([two, reply("One paid.")]);
  await cli(term, fresh(), ["chat"], { model, ...checkout() });
  adapter.assertComplete();
  assert.equal(term.stderr.join("").split(QUESTION).length - 1, 2);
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
