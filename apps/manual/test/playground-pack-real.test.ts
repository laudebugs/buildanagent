import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import ts from "typescript-api";
import { test } from "vitest";
import { packProject } from "../src/playground/editor/pack-project.js";
import { typesPack } from "../src/playground/source-pack.js";

const REPO = fileURLToPath(new URL("../../..", import.meta.url)).replace(/\/$/, "");
const EXAMPLES = [
  "packages/sdk/examples/05-order-status-tool.ts",
  "verify/google-adk/examples/01-function-tool.ts",
  "verify/langchain/examples/03-human-in-the-loop.ts",
  "verify/openai-agents-sdk/examples/03-handoff.ts",
  "verify/vercel-ai-sdk/examples/02-tool-loop.ts",
];

// The editor loads the harness's ambient types before an example, where the repository's check loads them after. Two
// copies of one package can then swap places, as in the OpenAI Agents harness, so the pack must hold what either order
// reads.
test.each(EXAMPLES)(
  "the editor knows a fetched response's body in %s",
  (example) => {
    const harness = example.slice(0, example.indexOf("/examples/"));
    const pack = typesPack(REPO, harness, [example]);
    const path = `/repo/${example}`;
    const document = packProject(pack, ts).file(path);
    document.update(`${pack.files[path]}\nconst probe = await fetch("a");\nawait probe.json();\n`);
    assert.deepEqual(
      document.diagnostics().map((problem) => problem.message),
      [],
    );
  },
  120_000,
);
