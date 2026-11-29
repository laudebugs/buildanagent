// The playground editor's pure logic and its source packs (book plan BK25, T80b). The editor in a page is
// scripts/playground-editor-check.mjs, which drives it in Chromium.
import assert from "node:assert/strict";
import { readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EditorState } from "@codemirror/state";
import { build } from "esbuild";
import { beforeAll, test } from "vitest";
import { buildOptions, harnessOf } from "../src/playground/bundle.js";
import { editableSpan } from "../src/playground/editor/editable.js";
import { changeAllowed, checkLine, describeEditable, parseLines, regionOf } from "../src/playground/editor/region.js";
import { PACK_BUILD_OPTIONS, packPlugin } from "../src/playground/pack-plugin.js";
import { editorFiles, megabytes, type PanelManifest } from "../src/playground/panel-state.js";
import {
  freeOfSideEffects,
  type RuntimePack,
  runtimePack,
  type TypesPack,
  typesPack,
  VIRTUAL_ROOT,
} from "../src/playground/source-pack.js";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url)).replace(/\/$/, "");
const HARNESS = "packages/sdk";
// 11-charge-crash-resume.ts imports node:http, so the playground skips it (its manifest says so) and packs nothing of it.
const examples = readdirSync(join(repoRoot, HARNESS, "examples"))
  .filter((name) => /^\d+-.*\.ts$/.test(name) && name !== "11-charge-crash-resume.ts")
  .map((name) => `${HARNESS}/examples/${name}`);

test("a listing's lines read from the figure, and anything malformed reads as none", () => {
  assert.deepEqual(parseLines("25-39"), { first: 25, last: 39 });
  assert.deepEqual(parseLines("7-7"), { first: 7, last: 7 });
  for (const bad of [undefined, "", "39-25", "0-3", "a-b", "25"]) assert.equal(parseLines(bad), undefined);
});

test("the editable span runs from the listing's first line to the end of its last", () => {
  const text = "one\ntwo\nthree\nfour\n";
  const region = regionOf(text, { first: 2, last: 3 });
  assert.equal(text.slice(region.editable.from, region.editable.to), "two\nthree");
  assert.deepEqual(region.before, { from: 0, to: 3 });
  assert.equal(text.slice(region.after?.from), "four\n");
});

test("a listing that starts the file has nothing before it, and a range past the end stops at the end", () => {
  const region = regionOf("a\nb", { first: 1, last: 9 });
  assert.deepEqual(region.editable, { from: 0, to: 3 });
  assert.equal(region.before, undefined);
  assert.equal(region.after, undefined);
});

test("a change is allowed inside the span and at its edges, and refused once it reaches outside", () => {
  const span = { from: 10, to: 20 };
  assert.ok(changeAllowed(span, 10, 10));
  assert.ok(changeAllowed(span, 12, 18));
  assert.ok(changeAllowed(span, 20, 20));
  assert.ok(!changeAllowed(span, 9, 12));
  assert.ok(!changeAllowed(span, 15, 21));
});

const FILE = "const a = 1;\nconst b = 2;\nconst c = 3;\n";

/** A bare state over FILE whose editable span is its second line. */
function editing() {
  const span = editableSpan(regionOf(FILE, { first: 2, last: 2 }).editable);
  return { span, state: EditorState.create({ doc: FILE, extensions: span.extension }) };
}

test("a change inside the listing goes through, and the span grows with what the reader types at its end", () => {
  const { span, state } = editing();
  const end = state.field(span.field).to;
  const next = state.update({ changes: { from: end, insert: " // edited" } }).state;
  assert.equal(next.doc.line(2).text, "const b = 2; // edited");
  assert.equal(next.field(span.field).to, end + " // edited".length);
});

test("a change that reaches outside the listing is refused, so the rest of the file stays as the book ran it", () => {
  const { span, state } = editing();
  for (const change of [
    { from: 0, insert: "x" },
    { from: state.doc.length, insert: "x" },
    { from: 10, to: 20, insert: "" },
  ]) {
    assert.equal(state.update({ changes: change }).state.doc.toString(), FILE, JSON.stringify(change));
  }
  assert.deepEqual(state.field(span.field), regionOf(FILE, { first: 2, last: 2 }).editable);
});

test("Reset's fresh state holds the book's text and the listing's own span again", () => {
  const { span, state } = editing();
  const edited = state.update({ changes: { from: state.field(span.field).from, insert: "let z = 0; " } }).state;
  assert.notEqual(edited.doc.toString(), FILE);
  const reset = EditorState.create({ doc: FILE, extensions: span.extension });
  assert.equal(reset.doc.toString(), FILE);
  assert.deepEqual(reset.field(span.field), regionOf(FILE, { first: 2, last: 2 }).editable);
});

test("a check is labelled with its line, and as outside the listing when it sits after it", () => {
  const code = "run();\ncheck(a, \"inside\");\ncheck(b, 'after');\n";
  const lines = { first: 1, last: 2 };
  assert.equal(checkLine(code, "inside", lines), "line 2");
  assert.equal(checkLine(code, "after", lines), "line 3, outside this listing");
  assert.equal(checkLine(code, "built at run time", lines), undefined);
});

test("a message in a template literal, or one holding a line break, is found too", () => {
  const code = "check(a, `ticked`);\ncheck(b, 'two\\nlines');\n";
  const lines = { first: 1, last: 2 };
  assert.equal(checkLine(code, "ticked", lines), "line 1");
  assert.equal(checkLine(code, "two\nlines", lines), "line 2");
});

test("a message written twice is placed on the listing's line, whichever quotes come first", () => {
  const code = "check(x, 'twice');\nrun();\ncheck(y, \"twice\");\n";
  assert.equal(checkLine(code, "twice", { first: 3, last: 3 }), "line 3");
  assert.equal(checkLine(code, "twice", { first: 2, last: 2 }), "line 1, outside this listing");
});

test("the editor's description names only the sides that are folded", () => {
  const span = { from: 0, to: 1 };
  assert.match(describeEditable({ before: span, after: span }), /lines above and below it/);
  assert.match(describeEditable({ after: span }), /lines below it/);
  assert.match(describeEditable({}), /whole file is the listing/);
});

test("a listing gets an editor only when the manifest gives its source, its harness's packs and the compiler", () => {
  const download = { url: "/x", bytes: 1, brotli: 1 };
  const manifest: PanelManifest = {
    frame: "/playground/frame",
    examples: { "packages/sdk/examples/01.ts": { bundle: "/b.js", pin: "p@1", source: "/s.txt" } },
    harnesses: { [HARNESS]: { types: download, runtime: download } },
    compiler: download,
  };
  assert.equal(editorFiles(manifest, "packages/sdk/examples/01.ts", HARNESS)?.source, "/s.txt");
  const { compiler: _compiler, ...withoutCompiler } = manifest;
  assert.equal(editorFiles(withoutCompiler, "packages/sdk/examples/01.ts", HARNESS), undefined);
  assert.equal(editorFiles(manifest, "packages/sdk/examples/02.ts", HARNESS), undefined);
});

test("a package's sideEffects field frees a file when it is false, or a list the file is not on", () => {
  assert.ok(freeOfSideEffects("/p/src/a.ts", "/p", false));
  assert.ok(!freeOfSideEffects("/p/src/a.ts", "/p", true));
  assert.ok(!freeOfSideEffects("/p/src/a.ts", "/p", undefined));
  assert.ok(freeOfSideEffects("/p/src/a.ts", "/p", ["./src/setup.ts"]));
  assert.ok(!freeOfSideEffects("/p/src/setup.ts", "/p", ["./src/setup.ts"]));
  assert.ok(!freeOfSideEffects("/p/dist/x/y.css", "/p", ["*.css"]));
  assert.ok(!freeOfSideEffects("/p/dist/x/y.js", "/p", ["./dist/**"]));
});

test("a download's size reads in megabytes from 100 KB, and in kilobytes below", () => {
  assert.equal(megabytes(3_016_158), "3.0 MB");
  assert.equal(megabytes(99_400), "99 KB");
  assert.equal(megabytes(12), "1 KB");
});

let types: TypesPack;
let runtime: RuntimePack;
beforeAll(async () => {
  types = typesPack(repoRoot, HARNESS, examples);
  runtime = await runtimePack(repoRoot, HARNESS, examples);
}, 120_000);

test("the packs name no path of the machine that built them", () => {
  for (const root of [repoRoot, realpathSync(repoRoot)]) {
    assert.ok(!JSON.stringify(types.options).includes(root), "the compiler options");
    assert.ok(!Object.keys(types.files).some((path) => path.includes(root)), "the types pack's paths");
    assert.ok(!Object.keys(runtime.files).some((path) => path.includes(root)), "the runtime pack's paths");
    assert.ok(!JSON.stringify(runtime.resolve).includes(root), "the runtime pack's resolutions");
    assert.ok(!JSON.stringify(types.realpaths).includes(root), "the links the types pack records");
  }
});

test("the types pack holds every example, and @types folders only inside the repository", () => {
  for (const example of examples) assert.ok(`${VIRTUAL_ROOT}/${example}` in types.files, example);
  for (const dir of (types.options.typeRoots as string[] | undefined) ?? []) assert.ok(dir.startsWith(VIRTUAL_ROOT));
});

test("every import the runtime pack records resolves to a file the pack holds", () => {
  for (const [importer, imports] of Object.entries(runtime.resolve)) {
    for (const [specifier, target] of Object.entries(imports)) {
      assert.ok(target in runtime.files, `${importer} imports ${specifier} from ${target}, which the pack lacks`);
    }
  }
});

test("each unedited example compiles from its pack alone to the program the build bundles from disk", async () => {
  const harness = harnessOf(HARNESS);
  // esbuild picks minified names partly from the text of file paths, which differ between the pack and the disk, so
  // the comparison keeps every name as written and minifies the rest.
  const sameNames = { minify: false, minifySyntax: true, minifyWhitespace: true } as const;
  for (const example of examples) {
    const entry = `${VIRTUAL_ROOT}/${example}`;
    const fromPack = await build({
      ...PACK_BUILD_OPTIONS,
      ...sameNames,
      entryPoints: [entry],
      plugins: [packPlugin(runtime, entry, runtime.files[entry] ?? "")],
    });
    const fromDisk = await build({
      ...buildOptions(repoRoot, HARNESS, harness),
      entryPoints: [join(repoRoot, example)],
      ...sameNames,
      outfile: join(repoRoot, ".playground-compare.js"),
      metafile: false,
    });
    assert.equal(fromPack.outputFiles[0]?.text, fromDisk.outputFiles[0]?.text, example);
  }
}, 120_000);

// A call of __toESM() that binds a CommonJS module's namespace, with the Node-mode flag or without it.
const TO_ESM = /([\w$]+)=__toESM\((require_\w+)\(\)(,1)?\)/g;

/** One binding of a CommonJS module's namespace in a bundle. */
interface Binding {
  readonly name: string;
  readonly wrapper: string;
  readonly flag: boolean;
}

/**
 * The bindings whose default import differs between two builds of one program: the Node-mode flag differs, the module
 * marks itself as compiled from ESM, and the program reads the binding's `.default`. The flag changes nothing else.
 */
function changedDefaults(one: string, other: string): Binding[] {
  const bindings = (text: string): Binding[] =>
    [...text.matchAll(TO_ESM)].map((m) => ({ name: m[1] ?? "", wrapper: m[2] ?? "", flag: m[3] !== undefined }));
  const [first, second] = [bindings(one), bindings(other)];
  assert.deepEqual(
    first.map((binding) => binding.wrapper),
    second.map((binding) => binding.wrapper),
  );
  return first.filter(
    (binding, i) =>
      binding.flag !== second[i]?.flag &&
      setsEsModule(other, binding.wrapper) &&
      other.includes(`${binding.name}.default`),
  );
}

/** Whether the module a wrapper wraps marks itself as compiled from ESM. */
function setsEsModule(text: string, wrapper: string): boolean {
  const start = text.indexOf(`var ${wrapper}=__commonJS(`);
  assert.ok(start >= 0, `no wrapper ${wrapper}`);
  // The module ends where the next top-level wrapper starts.
  const next = /\b(?:var|let|const)\s+[\w$]+\s*=\s*__(?:commonJS|esm)\(/g;
  next.lastIndex = start + 1;
  const end = next.exec(text)?.index;
  return text.slice(start, end).includes("__esModule");
}

/** The package a CommonJS wrapper wraps, from the module path esbuild keys it by. */
function packageOfWrapper(text: string, wrapper: string): string {
  const path = text.match(new RegExp(`var ${wrapper}=__commonJS\\(\\{"([^"]+)"`))?.[1];
  assert.ok(path, `no module for ${wrapper}`);
  const inside = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length).split("/");
  return inside[0]?.startsWith("@") ? `${inside[0]}/${inside[1]}` : (inside[0] ?? path);
}

// One listed example of each third-party harness: its runtime pack names no path of this machine, and the example
// compiles from that pack alone to the program the build bundles from the harness's own node_modules.
for (const example of [
  "verify/vercel-ai-sdk/examples/02-tool-loop.ts",
  "verify/openai-agents-sdk/examples/02-function-tool.ts",
  "verify/langchain/examples/05-thread-memory.ts",
]) {
  test(`${example} compiles from its harness's runtime pack to the program the build bundles`, async () => {
    const harnessDir = example.split("/").slice(0, 2).join("/");
    const pack = await runtimePack(repoRoot, harnessDir, [example]);
    for (const root of [repoRoot, realpathSync(repoRoot)]) {
      assert.ok(!Object.keys(pack.files).some((path) => path.includes(root)), "the runtime pack's paths");
      assert.ok(!JSON.stringify(pack.resolve).includes(root), "the runtime pack's resolutions");
    }
    const sameNames = { minify: false, minifySyntax: true, minifyWhitespace: true } as const;
    const entry = `${VIRTUAL_ROOT}/${example}`;
    const fromPack = await build({
      ...PACK_BUILD_OPTIONS,
      ...sameNames,
      entryPoints: [entry],
      plugins: [packPlugin(pack, entry, pack.files[entry] ?? "")],
    });
    const fromDisk = await build({
      ...buildOptions(repoRoot, harnessDir, harnessOf(harnessDir)),
      entryPoints: [join(repoRoot, example)],
      ...sameNames,
      outfile: join(repoRoot, ".playground-compare.js"),
      metafile: false,
    });
    // These SDKs ship CommonJS modules too, and two things about them differ between the builds. First, esbuild names
    // each module's wrapper by its path, which in the pack starts with the pack's namespace and virtual root. Second,
    // esbuild passes __toESM() its Node-mode flag for an importer that is ESM by its `.mjs` name or by the "type":
    // "module" of the package.json above it, and a plugin's `.js` file has no package.json. The flag changes only the
    // default import of a CommonJS module that sets __esModule. The test finds every such import whose flag differs and
    // checks that they are exactly p-queue's, in @langchain/core and in langsmith, which check for `.default`
    // themselves; then it drops the flag on both sides. A new module whose default import changes fails here.
    const packText = (fromPack.outputFiles[0]?.text ?? "").replaceAll(`"pack:${VIRTUAL_ROOT}/`, '"');
    const diskText = fromDisk.outputFiles[0]?.text ?? "";
    const changed = changedDefaults(packText, diskText);
    const packages = [...new Set(changed.map((binding) => packageOfWrapper(diskText, binding.wrapper)))];
    assert.deepEqual(packages, example.includes("langchain") ? ["p-queue"] : [], example);
    const withoutFlag = (text: string) => text.replace(/__toESM\((require_\w+\(\)),1\)/g, "__toESM($1)");
    assert.equal(withoutFlag(packText), withoutFlag(diskText), example);
  }, 120_000);
}
