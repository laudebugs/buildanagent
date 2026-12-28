import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "vitest";
import {
  manualSystemPrompt,
  parseManualReply,
  envelopeSchema as realEnvelopeSchema,
} from "../../manual/src/playground/local-model/manual-bridge.js";
import { askWithSchema, envelopeSchema } from "../examples/blog/envelope-schema.js";
import { askHosted, askPromptApi, askTransformersJs, askWebLLM } from "../examples/blog/runtime-calls.js";
import { type ChatRequest, weatherTool } from "../examples/blog/shared.js";
import { systemPrompt } from "../examples/blog/tool-prompt.js";
import { blogExampleSource, EXAMPLES_DIR, isShowable } from "../src/blog/example.js";
import { ROOT } from "./build.js";

// The blog's tested examples (docs/guidelines/docs-writing.md: a code block over five lines comes from a file that a
// test runs). Importing a file runs it, `tsc -p apps/site` typechecks it, and the checks below compare each example
// with the bridge's real code in apps/manual, so a snippet that drifts from the bridge fails here.
const REPO = join(ROOT, "../..");
const EXAMPLES = join(ROOT, "examples/blog");
const exampleFiles = readdirSync(EXAMPLES).sort();

const tool = [weatherTool];

describe("the blog's example files", () => {
  test("are all files the blog may show, and each is shown by a post or imported by one that is", () => {
    const posts = readdirSync(join(ROOT, "src/pages/blog"))
      .filter((name) => name.endsWith(".md"))
      .map((name) => readFileSync(join(ROOT, "src/pages/blog", name), "utf8"));
    const helpers = readdirSync(EXAMPLES)
      .filter((name) => name.endsWith(".ts"))
      .map((name) => readFileSync(join(EXAMPLES, name), "utf8"));
    for (const name of exampleFiles) {
      assert.ok(isShowable(`${EXAMPLES_DIR}/${name}`), `${name} is a .ts or .jsonl file`);
      const shown = posts.some((post) => post.includes(`file="${EXAMPLES_DIR}/${name}"`));
      const imported = helpers.some((source) => source.includes(`"./${name.replace(/\.ts$/, ".js")}"`));
      assert.ok(shown || imported, `${name} is shown by no post and imported by no example`);
    }
  });

  test("are covered by the app's typecheck", () => {
    const config = JSON.parse(readFileSync(join(ROOT, "tsconfig.json"), "utf8")) as { include: string[] };
    assert.ok(config.include.includes("examples/**/*.ts"));
  });
});

describe("a fence's example source", () => {
  const region = (file: string, name?: string) =>
    blogExampleSource(
      name === undefined ? { file: `${EXAMPLES_DIR}/${file}` } : { file: `${EXAMPLES_DIR}/${file}`, region: name },
    );

  test("is a region of the file without its markers", () => {
    const code = region("tool-prompt.ts", "prompt");
    assert.match(code, /^\/\*\* The system prompt/);
    assert.ok(!code.includes("#region"));
  });

  test("fails when the file is missing, the region is missing or the path leaves the folder", () => {
    assert.throws(() => region("nope.ts"), /nope\.ts, which a fence names, does not exist/);
    assert.throws(() => region("tool-prompt.ts", "nope"), /no region named nope/);
    assert.throws(() => blogExampleSource({ file: "packages/sdk/src/index.ts" }), /not a \.ts or \.jsonl file/);
    assert.throws(() => blogExampleSource({ file: `${EXAMPLES_DIR}/../x.ts` }), /not a \.ts or \.jsonl file/);
  });

  test("fails when a symbolic link leads out of the folder", () => {
    const root = mkdtempSync(join(tmpdir(), "blog-example-"));
    try {
      mkdirSync(join(root, EXAMPLES_DIR), { recursive: true });
      writeFileSync(join(root, "outside.ts"), "const x = 1;\n");
      symlinkSync(join(root, "outside.ts"), join(root, EXAMPLES_DIR, "link.ts"));
      assert.throws(() => blogExampleSource({ file: `${EXAMPLES_DIR}/link.ts` }, root), /leads outside/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("the Step 1 example", () => {
  test("writes the system prompt the bridge writes", () => {
    assert.equal(systemPrompt(tool), manualSystemPrompt("", tool));
  });
});

describe("the Step 3 example", () => {
  test("builds the schema the bridge builds", () => {
    assert.deepEqual(envelopeSchema(tool), realEnvelopeSchema(tool));
  });

  test("passes the schema to the engine's JSON mode, as the bridge does", async () => {
    const seen: ChatRequest[] = [];
    const engine = {
      chat: {
        completions: {
          create: async (request: ChatRequest) => {
            seen.push(request);
            return { choices: [{ message: { content: "{}" } }] };
          },
        },
      },
    };
    const messages = [{ role: "user", content: "Weather in Lisbon?" }] as const;
    await askWithSchema(engine, messages, tool);
    assert.deepEqual(seen, [
      {
        messages,
        response_format: { type: "json_object", schema: JSON.stringify(realEnvelopeSchema(tool)) },
      },
    ]);
  });
});

describe("the recorded envelopes", () => {
  const lines = readFileSync(join(EXAMPLES, "recorded-envelopes.jsonl"), "utf8").trimEnd().split("\n");
  const RUN = "webllm-manual/Qwen3-1.7B-q4f16_1-MLC|03-tool-loop|0";
  const recorded = readFileSync(join(REPO, "docs/research/book/tool-calling-spike-run/results.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line.startsWith(`{"key":"${RUN}"`))
    .map((line) => JSON.parse(line) as { exchanges: { raw: string }[] });

  test("are the replies of one recorded run, after the empty think block WebLLM writes", () => {
    assert.equal(recorded.length, 1);
    const raws = recorded[0]?.exchanges.map((exchange) => exchange.raw.replace(/^<think>\s*<\/think>\s*/, ""));
    assert.deepEqual(lines, raws);
  });

  test("read as a tool call and an answer in the bridge's parser", () => {
    assert.deepEqual(
      lines.map((line) => parseManualReply(line).kind),
      ["tool_call", "answer"],
    );
  });
});

describe("the runtime calls", () => {
  test("each asks its runtime and returns the answer", async () => {
    const answer = "Order A-102 shipped on Tuesday.";
    assert.equal(await askWebLLM({}), answer);
    assert.equal(await askPromptApi(), answer);
    assert.equal(await askTransformersJs(), answer);
    assert.equal(await askHosted("a key"), answer);
  });
});
