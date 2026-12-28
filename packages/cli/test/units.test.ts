// The pure parts: the command line, chained commands, the meter's 80% warnings, line splitting and model specs.
import assert from "node:assert/strict";
import { linesOf } from "@buildanagent/cli";
import type { SessionEntry } from "@buildanagent/protocol";
import { describe, test } from "vitest";
import { parseArgs } from "../src/args.js";
import { groupRequests, inputLines } from "../src/ask.js";
import { chainedCommands } from "../src/command-lines.js";
import { Meter, readingText, warningText } from "../src/meter.js";
import { modelFromSpec } from "../src/model.js";
import { otlpTracer } from "../src/otlp.js";

describe("parseArgs", () => {
  test("flags go anywhere, take a value after a space or an equals sign, and -- ends them", () => {
    const { positionals, flags } = parseArgs(["run", "--json", "--model=anthropic:m", "--budget", "2", "--", "--x"]);
    assert.deepEqual(positionals, ["run", "--x"]);
    assert.equal(flags.json, true);
    assert.equal(flags.model, "anthropic:m");
    assert.equal(flags.budgetUsd, 2);
  });

  test("--allow-unlock is a switch, off unless given, and takes no value", () => {
    assert.equal(parseArgs(["rpc"]).flags.allowUnlock, false);
    assert.equal(parseArgs(["rpc", "--allow-unlock"]).flags.allowUnlock, true);
    assert.throws(() => parseArgs(["rpc", "--allow-unlock=ada"]), /unknown flag/);
  });

  test("an unknown flag, a missing value and a budget that is not positive are usage errors", () => {
    assert.throws(() => parseArgs(["--nope"]), /unknown flag "--nope"/);
    assert.throws(() => parseArgs(["--model"]), /--model needs a value/);
    assert.throws(() => parseArgs(["--budget", "0"]), /--budget takes a positive number/);
  });

  test("a value flag followed by another flag or -- is missing its value, unless the value is given with =", () => {
    assert.throws(() => parseArgs(["run", "--model", "--json", "hi"]), /--model needs a value, got "--json"/);
    assert.throws(() => parseArgs(["--state-dir", "--", "x"]), /--state-dir needs a value, got "--"/);
    assert.throws(() => parseArgs(["--budget", "-1"]), /--budget needs a value, got "-1"/);
    assert.equal(parseArgs(["--state-dir=-odd"]).flags.stateDir, "-odd");
  });

  test("--budget takes decimal dollars only, not hex, exponents or padding", () => {
    for (const text of ["0x10", "1e3", " 2", "2 ", "Infinity", "1_000", "+2"]) {
      assert.throws(() => parseArgs([`--budget=${text}`]), /--budget takes a positive number/, text);
    }
    assert.equal(parseArgs(["--budget", "0.25"]).flags.budgetUsd, 0.25);
    assert.equal(parseArgs(["--budget", ".5"]).flags.budgetUsd, 0.5);
    assert.equal(parseArgs(["--budget", "3"]).flags.budgetUsd, 3);
  });

  test("an empty value is a usage error, not a silent fall back to the default", () => {
    assert.throws(() => parseArgs(["--state-dir="]), /--state-dir needs a value/);
    assert.throws(() => parseArgs(["--state-dir", ""]), /--state-dir needs a value/);
    assert.throws(() => parseArgs(["--model="]), /--model needs a value/);
    assert.throws(() => parseArgs(["--otlp-endpoint="]), /--otlp-endpoint needs a value/);
  });
});

describe("chainedCommands", () => {
  test("splits at list and pipe operators and normalises the spaces outside quotes", () => {
    assert.deepEqual(chainedCommands("a   b && c || d | e; f & g\nh"), [
      { operator: "", command: "a b" },
      { operator: "&&", command: "c" },
      { operator: "||", command: "d" },
      { operator: "|", command: "e" },
      { operator: ";", command: "f" },
      { operator: "&", command: "g" },
      { operator: ";", command: "h" },
    ]);
  });

  test("leaves operators inside quotes, escapes and substitutions alone", () => {
    assert.deepEqual(chainedCommands(`echo "a && b" 'c | d' e\\;f $(g; h) \`i && j\``), [
      { operator: "", command: `echo "a && b" 'c | d' e\\;f $(g; h) \`i && j\`` },
    ]);
  });

  test("keeps a backslash and the character after it, so commands that differ never read as one", () => {
    assert.deepEqual(chainedCommands("rm foo\\  bar"), [{ operator: "", command: "rm foo\\  bar" }]);
    assert.deepEqual(chainedCommands("rm foo\\ bar"), [{ operator: "", command: "rm foo\\ bar" }]);
    assert.deepEqual(chainedCommands(`echo "a\\"   b"`), [{ operator: "", command: `echo "a\\"   b"` }]);
    assert.deepEqual(chainedCommands("rm foo\\ "), [{ operator: "", command: "rm foo\\ " }]);
  });

  test("keeps the inside of $(...), (...) and backticks as written, line breaks included", () => {
    assert.deepEqual(chainedCommands("echo $(id\nrm   -rf ~)"), [{ operator: "", command: "echo $(id\nrm   -rf ~)" }]);
    assert.deepEqual(chainedCommands("(cd  a;\n  make)   &&  x"), [
      { operator: "", command: "(cd  a;\n  make)" },
      { operator: "&&", command: "x" },
    ]);
    assert.deepEqual(chainedCommands("echo `id\nrm  -rf ~`"), [{ operator: "", command: "echo `id\nrm  -rf ~`" }]);
  });

  test("only a space or a tab is a blank: a no-break space stays part of its word", () => {
    assert.deepEqual(chainedCommands("rm a\u00a0b\t c"), [{ operator: "", command: "rm a\u00a0b c" }]);
  });

  test("a comment runs to the end of its line, and a quote in it hides no command after it", () => {
    assert.deepEqual(chainedCommands("ls # it's\nrm -rf ~"), [
      { operator: "", command: "ls # it's" },
      { operator: ";", command: "rm -rf ~" },
    ]);
    // `$#` and `a#b` start no comment.
    assert.deepEqual(chainedCommands("echo $# a#b; c"), [
      { operator: "", command: "echo $# a#b" },
      { operator: ";", command: "c" },
    ]);
  });

  test("reads the & and | of a redirection as part of the command, not as an operator", () => {
    assert.deepEqual(chainedCommands("make test 2>&1 | tee log"), [
      { operator: "", command: "make test 2>&1" },
      { operator: "|", command: "tee log" },
    ]);
    assert.deepEqual(chainedCommands("cmd &>log; next &>>log2 <&3 >|f"), [
      { operator: "", command: "cmd &>log" },
      { operator: ";", command: "next &>>log2 <&3 >|f" },
    ]);
    // An escaped `>` is a plain character, so the `&` after it still sends the first command to the background.
    assert.deepEqual(chainedCommands("echo x\\>& rm -rf /tmp/a"), [
      { operator: "", command: "echo x\\>" },
      { operator: "&", command: "rm -rf /tmp/a" },
    ]);
  });
});

describe("chainedCommands inside double quotes", () => {
  test("a quote inside $(...) within double quotes nests, so the command after the word still splits", () => {
    assert.deepEqual(chainedCommands(`echo "$(echo '"')"; rm x`), [
      { operator: "", command: `echo "$(echo '"')"` },
      { operator: ";", command: "rm x" },
    ]);
    assert.deepEqual(chainedCommands('echo "a (b" ; c'), [
      { operator: "", command: 'echo "a (b"' },
      { operator: ";", command: "c" },
    ]);
    assert.deepEqual(chainedCommands('echo "\\$(" ; c'), [
      { operator: "", command: 'echo "\\$("' },
      { operator: ";", command: "c" },
    ]);
  });

  test("a quote that never closes marks the last command, and the approval prompt warns about it", () => {
    const heredoc = "cat <<EOF\nit's\nEOF\nrm x";
    const parts = chainedCommands(heredoc);
    assert.equal(parts.at(-1)?.unclosed, true);
    assert.deepEqual(inputLines({ command: heredoc }), [
      "cat <<EOF",
      "; it's\\nEOF\\nrm x",
      "(a quote or parenthesis never closes, so the last line may hold more than one command)",
    ]);
  });
});

describe("inputLines", () => {
  test("shows the input's other fields after the command, so a cwd or env can't hide", () => {
    assert.deepEqual(inputLines({ command: "rm -rf build", cwd: "/", env: { HOME: "/\u001b[2K" }, timeout: 5 }), [
      "rm -rf build",
      'with {"cwd":"/","env":{"HOME":"/\\u001b[2K"},"timeout":5}',
    ]);
    assert.deepEqual(inputLines({ command: "ls" }), ["ls"]);
  });
});

describe("groupRequests", () => {
  const bash = (id: string) =>
    ({
      method: "approval/request",
      params: { request: { id, kind: "approval", tool: "bash", inputHash: `hash-${id}` } },
    }) as never;

  const ids = (groups: ReturnType<typeof groupRequests>) =>
    groups.map((group) => group.requests.map((request) => request.params.request.id));

  test("only calls with the same raw input share a group, so commands that read alike never share an answer", () => {
    const inputs = new Map<string, unknown>([
      ["r1", { command: "rm foo\\  bar" }],
      ["r2", { command: "rm foo\\ bar" }],
      ["r3", { command: "rm  foo\\ bar" }],
      ["r4", { command: "rm foo\\ bar" }],
    ]);
    assert.deepEqual(ids(groupRequests([bash("r1"), bash("r2"), bash("r3"), bash("r4")], inputs)), [
      ["r1"],
      ["r2", "r4"],
      ["r3"],
    ]);
  });

  test("the same call with a different approval card keeps its own group", () => {
    const carded = (id: string, cardHash?: string) =>
      ({
        method: "approval/request",
        params: { request: { id, kind: "approval", tool: "refund", inputHash: "same", cardHash } },
      }) as never;
    const requests = [carded("r1", "49.90"), carded("r2", "4999"), carded("r3", "49.90"), carded("r4")];
    const inputs = new Map(["r1", "r2", "r3", "r4"].map((id) => [id, { order: "o1" }] as const));
    assert.deepEqual(ids(groupRequests(requests, inputs)), [["r1", "r3"], ["r2"], ["r4"]]);
  });

  test("a line break inside $(...) keeps its own group and its own displayed line", () => {
    const two = { command: "echo $(id\nrm -rf ~)" };
    const one = { command: "echo $(id rm -rf ~)" };
    const inputs = new Map<string, unknown>([
      ["r1", two],
      ["r2", one],
    ]);
    assert.deepEqual(ids(groupRequests([bash("r1"), bash("r2")], inputs)), [["r1"], ["r2"]]);
    assert.deepEqual(inputLines(two), ["echo $(id\\nrm -rf ~)"]);
    assert.deepEqual(inputLines(one), ["echo $(id rm -rf ~)"]);
  });
});

const usage = (total: number | null): SessionEntry =>
  ({ type: "usage", cost: { total, basis: "catalog", currency: "USD" } }) as unknown as SessionEntry;

describe("Meter", () => {
  test("warns once when the context passes 80% of its budget", () => {
    const meter = new Meter();
    assert.deepEqual(meter.observe({ type: "context_fill", tokens: 79, budget: 100 }), []);
    const [note] = meter.observe({ type: "context_fill", tokens: 80, budget: 100 });
    assert.equal(warningText(note as never), "warning: the context is 80% full (80 of 100 tokens)");
    assert.deepEqual(meter.observe({ type: "context_fill", tokens: 95, budget: 100 }), []);
  });

  test("sums priced calls, counts unpriced ones, and warns once at 80% of the budget", () => {
    const meter = new Meter(1);
    assert.deepEqual(meter.observe({ type: "entry_appended", entry: usage(0.5) }), []);
    assert.deepEqual(meter.observe({ type: "entry_appended", entry: usage(null) }), []);
    const [note] = meter.observe({ type: "entry_appended", entry: usage(0.3) });
    assert.equal(warningText(note as never), "warning: this turn has spent $0.8000, 80% of its $1.0000 budget");
    assert.deepEqual(meter.observe({ type: "entry_appended", entry: usage(0.1) }), []);
    assert.equal(readingText(meter.reading()), "cost $0.9000 (+1 unpriced)");
  });

  test("the budget is per run: a new run warns again, and replayed spend neither warns nor uses up the warning", () => {
    const runStart = { type: "run_start" } as never;
    const meter = new Meter(1);
    assert.deepEqual(meter.observe({ type: "entry_appended", entry: usage(0.9) }, true), []);
    assert.deepEqual(meter.observe(runStart), []);
    assert.deepEqual(meter.observe({ type: "entry_appended", entry: usage(0.5) }), []);
    const [first] = meter.observe({ type: "entry_appended", entry: usage(0.35) });
    assert.equal(warningText(first as never), "warning: this turn has spent $0.8500, 85% of its $1.0000 budget");
    meter.observe(runStart);
    const [second] = meter.observe({ type: "entry_appended", entry: usage(0.8) });
    assert.equal(second?.kind, "budget_warning");
    assert.equal(readingText(meter.reading()), "cost $2.5500");
  });
});

test("linesOf splits text and bytes at line breaks, across chunks, and keeps a last line without one", async () => {
  async function* chunks() {
    yield "one\r\ntw";
    yield new TextEncoder().encode("o\nthree");
  }
  const lines: string[] = [];
  for await (const line of linesOf(chunks())) lines.push(line);
  assert.deepEqual(lines, ["one", "two", "three"]);
});

test("modelFromSpec builds a model for a known provider whose key is set, and refuses an unknown provider", () => {
  const model = modelFromSpec("anthropic:claude-sonnet-5-5", { ANTHROPIC_API_KEY: "sk-test-not-a-real-key" });
  assert.deepEqual([model.ref.provider, model.ref.id], ["anthropic", "claude-sonnet-5-5"]);
  assert.throws(() => modelFromSpec("acme:m", {}), /--model takes anthropic:<model id> or openai:<model id>/);
  assert.throws(() => modelFromSpec("openai:gpt-x", {}), /OPENAI_API_KEY, which is not set/);
});

test("a span ended twice is sent once, with its first end time", async () => {
  const bodies: string[] = [];
  const tracer = otlpTracer({
    endpoint: "http://127.0.0.1:4318",
    now: () => 1,
    fetch: async (_url, init) => {
      bodies.push(String(init?.body));
      return new Response(null, { status: 200 });
    },
  });
  const span = tracer.startSpan("step");
  span.end(5);
  span.end(9);
  await tracer.flush();
  const spans = JSON.parse(bodies[0] as string).resourceSpans[0].scopeSpans[0].spans;
  assert.equal(spans.length, 1);
  assert.equal(spans[0].endTimeUnixNano, "5000000");
});
