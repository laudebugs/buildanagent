import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createMarkdownProcessor } from "@astrojs/markdown-remark";
import type { Root } from "mdast";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { beforeAll, test } from "vitest";
import {
  isTranscript,
  OUTPUT_META,
  OUTPUT_TITLE,
  outputSource,
  parseExampleRef,
  parseOutputRef,
  REPO_ROOT,
} from "../src/plugins/example-code.js";
import { exampleFile, OUTPUT_CLASS } from "../src/plugins/example-file.js";
import { readPages } from "../src/plugins/pages.js";
import { flattenBody } from "../src/twins/flatten.js";
import { builtSite } from "./built.js";

// A page shows what an example printed or returned only from an output file that the example's own test writes and
// compares (scripts/example-output.ts). These tests tie each `output=` attribute to such a file, the file to its test,
// and the quick starts and one guide for each package to an output.

const fences = readPages().flatMap((page) => page.fences.map((fence) => ({ page: page.path, fence })));
const outputs = fences.flatMap(({ page, fence }) => {
  const output = parseOutputRef(fence.meta);
  return output === undefined ? [] : [{ page, fence, output, ref: parseExampleRef(fence.meta) }];
});

const PACKAGES = ["gateway", "sdk", "agent-safety", "protocol", "harness", "cli"] as const;
const packageOf = (file: string) => /^packages\/([\w-]+)\//.exec(file)?.[1];

/** Every committed output file, as a path from the repository root. */
function committedOutputs(): string[] {
  return readdirSync(join(REPO_ROOT, "packages")).flatMap((name) => {
    const dir = join(REPO_ROOT, "packages", name, "examples", "output");
    return existsSync(dir) ? readdirSync(dir).map((file) => `packages/${name}/examples/output/${file}`) : [];
  });
}

/** The text of every test file of a package, at any depth. */
function testText(name: string): string {
  const dir = join(REPO_ROOT, "packages", name, "test");
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts"))
    .map((file) => readFileSync(join(dir, file), "utf8"))
    .join("\n");
}

test("the pages show outputs, so the rules below are not vacuous", () => {
  assert.ok(outputs.length >= 10, `only ${outputs.length} outputs`);
});

test("every output= names a committed output file, under the example's own package, and never on a transcript", () => {
  for (const { page, fence, output, ref } of outputs) {
    const where = `${page}:${fence.line}`;
    assert.ok(outputSource(output).length > 0, where);
    if (ref === undefined) {
      assert.equal(fence.lang, "text", `${where}: an output-only fence is a text fence`);
      assert.equal(fence.code.trim(), "", `${where}: an output-only fence is empty`);
      continue;
    }
    assert.ok(!isTranscript(ref.file), `${where}: a transcript shows its own output`);
    assert.equal(packageOf(output), packageOf(ref.file), `${where}: the output belongs to another package`);
  }
});

test("every committed output file is shown on a page and written by a test of its package", () => {
  const shown = new Set(outputs.map(({ output }) => output));
  const committed = committedOutputs();
  assert.ok(committed.length > 0);
  for (const file of committed) {
    assert.ok(shown.has(file), `${file} is on no page`);
    const name =
      file
        .split("/")
        .at(-1)
        ?.replace(/\.txt$/, "") ?? "";
    // A test names the file (`examples/output/<name>.txt`) or, for a book example, the example (`outputs: ["<name>"]`).
    const tests = testText(packageOf(file) ?? "");
    assert.ok(tests.includes(`${name}.txt"`) || tests.includes(`"${name}"`), `no test of its package writes ${file}`);
  }
});

test("each quick start, and at least one other page for each package, shows an output", () => {
  // A CLI transcript is the output of a real run, which packages/cli/test/transcripts.test.ts re-runs and compares.
  const shownPackage = (meta: string): string | undefined => {
    const output = parseOutputRef(meta);
    if (output !== undefined) return packageOf(output);
    const file = parseExampleRef(meta)?.file;
    return file !== undefined && isTranscript(file) ? packageOf(file) : undefined;
  };
  const pagesWith = (pkg: string) =>
    new Set(fences.filter(({ fence }) => shownPackage(fence.meta) === pkg).map(({ page }) => page));
  const quickStarts: Record<(typeof PACKAGES)[number], string> = {
    gateway: "start/first-agent.md",
    sdk: "start/first-agent.md",
    "agent-safety": "agent-safety/quick-start.md",
    protocol: "protocol/quick-start.md",
    harness: "harness/quick-start.md",
    cli: "cli/quick-start.md",
  };
  // The first agent is the gateway's and the SDK's quick start; its output comes from the SDK's example.
  const quickStartPackage = (pkg: string) => (pkg === "gateway" ? "sdk" : pkg);
  for (const pkg of PACKAGES) {
    const quickStart = quickStarts[pkg];
    assert.ok(pagesWith(quickStartPackage(pkg)).has(quickStart), `${quickStart} shows no output`);
    const guides = [...pagesWith(pkg)].filter((page) => page !== quickStart);
    assert.ok(guides.length > 0, `no page besides ${quickStart} shows an output of ${pkg}`);
  }
});

let render: (markdown: string) => Promise<string>;
beforeAll(async () => {
  const processor = await createMarkdownProcessor({ remarkPlugins: [exampleFile], syntaxHighlight: false });
  const fileURL = new URL("file:///docs/src/content/docs/guide.md");
  render = async (markdown) => (await processor.render(markdown, { fileURL })).code;
});

const OUTPUT = "packages/protocol/examples/output/quick-start.txt";
const LINE = outputSource(OUTPUT);

test("an output= fence renders the code, then the output in a terminal panel titled Output that wraps", async () => {
  const markdown = `\`\`\`ts file="packages/protocol/examples/quick-start.ts" region="request" output="${OUTPUT}"\n\`\`\`\n\nAfter.`;
  const tree = unified().use(remarkParse).parse(markdown) as Root;
  exampleFile()(tree);
  const [code, panel, after] = tree.children;
  assert.equal(code?.type === "code" && code.meta, 'title="quick-start.ts"');
  assert.equal(panel?.type, "blockquote");
  assert.deepEqual(panel?.data, { hName: "div", hProperties: { className: [OUTPUT_CLASS] } });
  const inner = panel?.type === "blockquote" ? panel.children[0] : undefined;
  assert.deepEqual(inner, { type: "code", lang: "text", meta: OUTPUT_META, value: LINE });
  assert.equal(OUTPUT_META, 'frame="terminal" title="Output" wrap');
  assert.equal(after?.type, "paragraph", "the panel sits directly below its code");
  const html = await render(markdown);
  assert.ok(html.indexOf(`<div class="${OUTPUT_CLASS}">`) > html.indexOf("export function initializeLine"), html);
});

test("an empty fence with only output= renders the panel alone, and a fence with code in it fails", async () => {
  const html = await render(`\`\`\`text output="${OUTPUT}"\n\`\`\``);
  assert.match(html, new RegExp(`^<div class="${OUTPUT_CLASS}">`));
  await assert.rejects(render(`\`\`\`text output="${OUTPUT}"\nhand-typed\n\`\`\``), /must be empty/);
});

test("an output= on a transcript, or naming a file outside examples/output/, fails the render", async () => {
  await assert.rejects(
    render(`\`\`\`console file="packages/cli/transcripts/help.txt" output="${OUTPUT}"\n\`\`\``),
    /transcript/,
  );
  for (const file of ["packages/protocol/examples/quick-start.ts", "packages/protocol/examples/output/../x.txt"]) {
    await assert.rejects(render(`\`\`\`text output="${file}"\n\`\`\``), /examples\/output\//);
  }
});

test("a twin shows the code, then a bold Output label and the output in a text fence", () => {
  const ctx = { site: "https://docs.test", hasTwin: () => true, page: "fixture.md" };
  const withCode = flattenBody(
    `Write it:\n\n\`\`\`ts file="packages/protocol/examples/quick-start.ts" region="request" output="${OUTPUT}"\n\`\`\`\n`,
    false,
    ctx,
  );
  assert.match(withCode, /^Write it:\n\n```ts title="quick-start\.ts"\n[\s\S]*\n```\n\n\*\*Output\*\*\n\n```text\n/);
  assert.ok(withCode.endsWith(`**${OUTPUT_TITLE}**\n\n\`\`\`text\n${LINE}\n\`\`\`\n`), withCode);
  assert.equal(
    flattenBody(`\`\`\`text output="${OUTPUT}"\n\`\`\`\n`, false, ctx),
    `**Output**\n\n\`\`\`text\n${LINE}\n\`\`\`\n`,
  );
});

test("the built quick start shows the output in a labelled figure, and its twin and llms-full.txt carry it", () => {
  const dist = builtSite();
  const html = readFileSync(join(dist, "protocol", "quick-start", "index.html"), "utf8");
  const panel = html.indexOf(`<div class="${OUTPUT_CLASS}">`);
  assert.ok(panel !== -1, "the built page has no output panel");
  const after = html.slice(panel);
  // Expressive Code draws a terminal frame as a <figure> whose <figcaption> holds the title, which names it.
  assert.match(
    after,
    /^<div class="example-output">\s*<div class="expressive-code"><figure class="frame is-terminal has-title/,
  );
  assert.match(after, /<figcaption class="header"><span class="title">Output<\/span><\/figcaption>/);
  assert.match(after, /<pre[^>]*class="[^"]*wrap/);
  const twin = readFileSync(join(dist, "protocol", "quick-start.md"), "utf8");
  assert.ok(twin.includes(`**Output**\n\n\`\`\`text\n${LINE}\n\`\`\``), "the twin lacks the output");
  assert.ok(readFileSync(join(dist, "llms-full.txt"), "utf8").includes(LINE), "llms-full.txt lacks the output");
});
