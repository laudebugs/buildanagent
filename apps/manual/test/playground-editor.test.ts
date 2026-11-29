// The playground editor's pure logic and its source packs (book plan BK25, T80b). The editor in a page is
// scripts/playground-editor-check.mjs, which drives it in Chromium.
import assert from "node:assert/strict";
import { readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { beforeAll, test } from "vitest";
import { buildOptions, harnessOf } from "../src/playground/bundle.js";
import { changeAllowed, parseLines, regionOf } from "../src/playground/editor/region.js";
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
