import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMarkdownProcessor } from "@astrojs/markdown-remark";
import type { Root } from "mdast";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { afterAll, beforeAll, test } from "vitest";
import { unstableValue } from "../../../scripts/example-output.js";
import {
  exampleSource,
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
import { writtenOutputs } from "./output-writers.js";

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

/** The output files, by name without `.txt`, that the test files of package `name` always write. */
function writtenBy(name: string): Set<string> {
  const dir = join(REPO_ROOT, "packages", name, "test");
  return new Set(
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts"))
      .flatMap((file) => [...writtenOutputs(readFileSync(join(dir, file), "utf8"), `packages/${name}/test/${file}`)]),
  );
}

test("the pages show outputs, so the rules below are not vacuous", () => {
  assert.ok(outputs.length >= 10, `only ${outputs.length} outputs`);
});

test("every output= names a committed output file", () => {
  for (const { page, fence, output } of outputs) assert.ok(outputSource(output).length > 0, `${page}:${fence.line}`);
});

test("an output-only fence is an empty text fence", () => {
  for (const { page, fence } of outputs.filter((entry) => entry.ref === undefined)) {
    assert.equal(fence.lang, "text", `${page}:${fence.line}`);
    assert.equal(fence.code.trim(), "", `${page}:${fence.line}`);
  }
});

test("an output= on a file fence names an output of the example's own package, never a transcript's", () => {
  for (const { page, fence, output, ref } of outputs) {
    if (ref === undefined) continue;
    assert.ok(!isTranscript(ref.file), `${page}:${fence.line}: a transcript shows its own output`);
    assert.equal(
      packageOf(output),
      packageOf(ref.file),
      `${page}:${fence.line}: the output belongs to another package`,
    );
  }
});

const fileName = (file: string) =>
  file
    .split("/")
    .at(-1)
    ?.replace(/\.txt$/, "") ?? "";

test("every committed output file is shown on a page", () => {
  const shown = new Set(outputs.map(({ output }) => output));
  const committed = committedOutputs();
  assert.ok(committed.length > 0);
  for (const file of committed) assert.ok(shown.has(file), `${file} is on no page`);
});

test("every committed output file is written by a test of its package that always runs", () => {
  // Reading a package's tests is slow, so read them once for all its output files.
  for (const [name, files] of Map.groupBy(committedOutputs(), packageOf)) {
    assert.ok(name !== undefined, `${files.join(", ")} is in no package`);
    const written = writtenBy(name);
    for (const file of files) assert.ok(written.has(fileName(file)), `no test of its package always writes ${file}`);
  }
});

const CALL = 'checkExampleOutput(new URL("../examples/output/order-agent.txt", import.meta.url), text)';
const TEST_FILE = "packages/sdk/test/examples.test.ts";
const written = (source: string) => [...writtenOutputs(source, TEST_FILE)];

test("a checkExampleOutput() statement directly in a plain test writes its file", () => {
  for (const source of [
    `test("a", () => { ${CALL}; });`,
    `it("a", async () => { await x; ${CALL}; });`,
    `test("a", async () => { await ${CALL}; });`,
    `test("a", () => ${CALL});`,
    `test.each([1])("a", () => { ${CALL}; });`,
    `describe("all", () => { test("a", () => { ${CALL}; }); });`,
    'test("a", () => { checkExampleOutput("packages/sdk/examples/output/order-agent.txt", text); });',
  ]) {
    assert.deepEqual(written(source), ["order-agent"], source);
  }
});

test("a call in a test with a modifier, or in a skipped group, writes nothing", () => {
  for (const modifier of ["skip", "todo", "only", "fails", "skipIf(ci)", "runIf(local)", "concurrent"]) {
    const source = `test.${modifier}("a", () => { ${CALL}; });`;
    assert.deepEqual(written(source), [], source);
  }
  assert.deepEqual(written(`describe.skip("all", () => { test("a", () => { ${CALL}; }); });`), []);
});

test("a call nested in any other statement, expression or function inside the test writes nothing", () => {
  for (const source of [
    `test("a", () => { if (flag) ${CALL}; });`,
    `test("a", () => (flag ? ${CALL} : undefined));`,
    `test("a", () => { flag && ${CALL}; });`,
    `test("a", () => { for (const x of list) ${CALL}; });`,
    `test("a", () => { while (more()) { ${CALL}; } });`,
    `test("a", () => { try { ${CALL}; } catch {} });`,
    `test("a", () => { const later = () => { ${CALL}; }; });`,
    `test("a", () => { if (done) return; ${CALL}; });`,
    `test("a", () => { return; ${CALL}; });`,
    `${CALL};`,
  ]) {
    assert.deepEqual(written(source), [], source);
  }
});

test("a call through an alias, a helper, a variable or a template path writes nothing", () => {
  for (const source of [
    `const check = checkExampleOutput; test("a", () => { check(new URL("../examples/output/order-agent.txt", import.meta.url), t); });`,
    'test("a", () => { checkExampleOutput(path, text); });',
    // A template path, written in two parts so the linter reads no placeholder in a plain string.
    'test("a", () => { checkExampleOutput(`../examples/output/$' + "{name}.txt`, text); });",
    `beforeAll(() => { ${CALL}; });`,
  ]) {
    assert.deepEqual(written(source), [], source);
  }
});

test("a path into another package's output folder writes nothing", () => {
  for (const path of [
    "packages/cli/examples/output/order-agent.txt",
    "../../cli/examples/output/order-agent.txt",
    "../examples/order-agent.txt",
  ]) {
    const source = `test("a", () => { checkExampleOutput(new URL("${path}", import.meta.url), text); });`;
    assert.deepEqual(written(source), [], path);
  }
});

test("a stray string that holds an output's name writes nothing", () => {
  // The call makes the parser read the source; its path is a variable, so it counts for nothing.
  const source =
    'const name = "quick-start"; const path = "../examples/output/quick-start.txt"; test("quick-start", () => { checkExampleOutput(path, text); });';
  assert.deepEqual(written(source), []);
});

test("the book-example runner's outputs option writes its files, unless the call may not run", () => {
  const define = 'defineBookExamples({ packageDir, tempPrefix: "gateway", outputs: ["02-stream-usage"] })';
  assert.deepEqual(written(`${define};`), ["02-stream-usage"]);
  assert.deepEqual(written(`if (flag) ${define};`), []);
  assert.deepEqual(written('defineBookExamples({ packageDir, tempPrefix: "x" }); const a = "02-stream-usage";'), []);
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

test("an empty fence with only output= renders the panel alone", async () => {
  const html = await render(`\`\`\`text output="${OUTPUT}"\n\`\`\``);
  assert.match(html, new RegExp(`^<div class="${OUTPUT_CLASS}">`));
});

test("an output-only fence with text in it fails the render", async () => {
  await assert.rejects(render(`\`\`\`text output="${OUTPUT}"\nhand-typed\n\`\`\``), /must be empty/);
});

test("an output= on a transcript fails the render", async () => {
  await assert.rejects(
    render(`\`\`\`console file="packages/cli/transcripts/help.txt" output="${OUTPUT}"\n\`\`\``),
    /transcript/,
  );
});

test("an output= naming a file outside examples/output/ fails the render", async () => {
  for (const file of ["packages/protocol/examples/quick-start.ts", "packages/protocol/examples/output/../x.txt"]) {
    await assert.rejects(render(`\`\`\`text output="${file}"\n\`\`\``), /examples\/output\//);
  }
});

// A repository in a temporary folder, whose files reach outside it through symbolic links.
const fakeRepo = mkdtempSync(join(tmpdir(), "docs-output-links-"));
const outside = mkdtempSync(join(tmpdir(), "docs-output-outside-"));
afterAll(() => {
  rmSync(fakeRepo, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});
writeFileSync(join(outside, "secret.txt"), "not the example's output\n");
mkdirSync(join(fakeRepo, "packages", "demo", "examples", "output"), { recursive: true });
mkdirSync(join(fakeRepo, "packages", "away", "examples"), { recursive: true });
writeFileSync(join(fakeRepo, "packages", "demo", "examples", "output", "real.txt"), "ok\n");
symlinkSync(join(outside, "secret.txt"), join(fakeRepo, "packages", "demo", "examples", "output", "link.txt"));
symlinkSync(join(outside, "secret.txt"), join(fakeRepo, "packages", "demo", "examples", "linked.ts"));
symlinkSync(outside, join(fakeRepo, "packages", "away", "examples", "output"));
writeFileSync(join(outside, "folder.txt"), "from outside\n");

test("an output file that is a regular file inside its package reads", () => {
  assert.equal(outputSource("packages/demo/examples/output/real.txt", fakeRepo), "ok");
});

test("a missing output or example file fails with a message that names it", () => {
  assert.throws(() => outputSource("packages/demo/examples/output/gone.txt", fakeRepo), {
    message: "packages/demo/examples/output/gone.txt, which a fence names, does not exist",
  });
  assert.throws(() => exampleSource({ file: "packages/demo/examples/gone.ts" }, fakeRepo), {
    message: "packages/demo/examples/gone.ts, which a fence names, does not exist",
  });
});

test("an output file that is a symbolic link is refused", () => {
  assert.throws(() => outputSource("packages/demo/examples/output/link.txt", fakeRepo), /symbolic link/);
});

test("an output file under a linked folder that leads outside the package is refused", () => {
  assert.throws(() => outputSource("packages/away/examples/output/folder.txt", fakeRepo), /leads outside/);
});

test("an example file that links outside its package is refused", () => {
  assert.throws(() => exampleSource({ file: "packages/demo/examples/linked.ts" }, fakeRepo), /leads outside/);
});

test("the output check refuses values that change between machines or runs, and passes fixed ones", () => {
  const refused: Record<string, string> = {
    "/Users/ada/x": "a machine's path",
    "/root/.cache/x": "a machine's path",
    "/run/user/501/x": "a machine's path",
    "/opt/homebrew/bin/node": "a machine's path",
    "C:\\Users\\ada": "a Windows path",
    "2026-12-02T06:16:12.141Z": "a timestamp",
    "1764660000": "a Unix time",
    "1764660000123": "a Unix time",
    '"startedAt":5': "a time value",
    '"durationMs": 12': "a time value",
    "a7d945c8-8de8-4c16-8455-8b9a7d5597aa": "a UUID",
    "/tmp/sdk-book-x1/a.ts": "a machine's path",
    "/github/workspace/packages": "a machine's path",
    "/__w/buildanagent/x": "a machine's path",
    "/mnt/data/x": "a machine's path",
    "/builds/group/x": "a machine's path",
    "2026-12-02 06:16": "a timestamp",
    "at 06:16:12 today": "a clock time",
    "Mon Dec 2 2026": "a date",
    "Tuesday, December 2": "a date",
    "took 12 ms": "a duration",
    "took 3 s": "a duration",
    "took 1.2s": "a duration",
    "in 3 seconds": "a duration",
    "after 2 min": "a duration",
  };
  for (const [text, what] of Object.entries(refused)) assert.equal(unstableValue(text), what, text);
  for (const text of [
    "/opt/tool-cache",
    "/work/tmp/x",
    "see /home/page",
    "/work/shop",
    "https://example.com/tmp/x",
    "deliver it on Friday.",
    '{"5m":0,"1h":0}',
    "costs $0.0054 (0.0054)",
    "3 tests fail",
    "5400000",
  ]) {
    assert.equal(unstableValue(text), undefined, text);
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

test("the built quick start shows the output in a terminal figure named by its Output caption", () => {
  const html = readFileSync(join(builtSite(), "protocol", "quick-start", "index.html"), "utf8");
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
});

test("the built quick start's twin carries the output under its label", () => {
  const twin = readFileSync(join(builtSite(), "protocol", "quick-start.md"), "utf8");
  assert.ok(twin.includes(`**Output**\n\n\`\`\`text\n${LINE}\n\`\`\``), "the twin lacks the output");
});

test("llms-full.txt carries the output", () => {
  assert.ok(readFileSync(join(builtSite(), "llms-full.txt"), "utf8").includes(LINE), "llms-full.txt lacks the output");
});
