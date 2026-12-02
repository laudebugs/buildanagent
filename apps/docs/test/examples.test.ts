import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, test } from "vitest";
import { REPO_ROOT } from "../src/plugins/example-code.js";
import { DOCS_DIR } from "../src/plugins/pages.js";
import { UNUSED_EXAMPLES } from "./unused-examples.js";

// The rules of docs/guidelines/examples.md that a program can check, run over every file in packages/*/examples/.
const MAX_EXAMPLE_LINES = 100;
const MANUAL_CHAPTERS = join(REPO_ROOT, "apps/manual/src/content/chapters");

/** Every `.ts` example under a package's `examples/` folder, as a path from the repository root. `lib/` holds helpers. */
function exampleFiles(): string[] {
  const packages = readdirSync(join(REPO_ROOT, "packages"));
  return packages
    .filter((name) => existsSync(join(REPO_ROOT, "packages", name, "examples")))
    .flatMap((name) =>
      readdirSync(join(REPO_ROOT, "packages", name, "examples"), { recursive: true })
        .map(String)
        .filter((file) => file.endsWith(".ts") && !file.startsWith("lib/"))
        .map((file) => `packages/${name}/examples/${file}`),
    )
    .sort();
}

/** The files of a folder, at any depth, whose names end with `ending`. */
function filesUnder(dir: string, ending: string): string[] {
  return readdirSync(dir, { recursive: true })
    .map((file) => join(dir, String(file)))
    .filter((file) => file.endsWith(ending));
}

/** Every example that a docs page or a manual chapter names in a `file="…"` attribute. */
function shownExamples(): Set<string> {
  const pages = [
    ...filesUnder(DOCS_DIR, ".md"),
    ...filesUnder(DOCS_DIR, ".mdx"),
    ...filesUnder(MANUAL_CHAPTERS, ".md"),
  ];
  const shown = new Set<string>();
  for (const page of pages) {
    for (const match of readFileSync(page, "utf8").matchAll(/\bfile="(packages\/[\w-]+\/examples\/[^"]+\.ts)"/g)) {
      shown.add(match[1] ?? "");
    }
  }
  return shown;
}

/** The entry points the packages publish, such as `@buildanagent/sdk/testing`, from their `exports` maps. */
function publicEntryPoints(): Set<string> {
  const entries = new Set<string>();
  for (const name of readdirSync(join(REPO_ROOT, "packages"))) {
    const manifestPath = join(REPO_ROOT, "packages", name, "package.json");
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { name: string; exports?: object };
    for (const key of Object.keys(manifest.exports ?? {}))
      entries.add(key === "." ? manifest.name : manifest.name + key.slice(1));
  }
  return entries;
}

/** What a file imports or re-exports, as module specifiers. */
export function specifiersOf(source: string): string[] {
  const found = source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g);
  return [...found].map((match) => match[1] ?? "");
}

/** The imports of `source`, the text of the example `file`, that reach past a public entry point or its folder. */
function importProblems(file: string, source: string, publicEntries: ReadonlySet<string>): string[] {
  const folder = file.replace(/\/[^/]*$/, "/");
  return specifiersOf(source).flatMap((specifier) => {
    if (specifier.startsWith("@buildanagent/")) {
      return publicEntries.has(specifier) ? [] : [`${specifier} is not an entry point that a package publishes`];
    }
    if (!specifier.startsWith(".")) return [];
    const target = relative(REPO_ROOT, join(REPO_ROOT, file, "..", specifier));
    return target.startsWith(folder) ? [] : [`${specifier} reaches outside the examples folder`];
  });
}

const lineCount = (source: string) => source.replace(/\n$/, "").split("\n").length;

const examples = exampleFiles();
const shown = shownExamples();
const entryPoints = publicEntryPoints();

test("finds the examples, so the checks below cover something", () => {
  assert.ok(examples.length > 50, `${examples.length} examples`);
});

describe("every example is shown on a page or listed with a reason", () => {
  test("none is missing from both", () => {
    const missing = examples.filter((file) => !shown.has(file) && !UNUSED_EXAMPLES.has(file));
    assert.deepEqual(missing, [], "show it on a page, or list it in unused-examples.ts with a reason");
  });

  test("a listed example exists, has a reason, and is shown nowhere", () => {
    for (const [file, reason] of UNUSED_EXAMPLES) {
      assert.ok(examples.includes(file), `${file} is not an example file`);
      assert.ok(reason.trim().length > 0, `${file} needs a reason`);
      assert.ok(!shown.has(file), `${file} is shown on a page now: remove it from unused-examples.ts`);
    }
  });

  test("a page names only example files that exist", () => {
    for (const file of shown) assert.ok(existsSync(join(REPO_ROOT, file)), `${file} does not exist`);
  });
});

describe.each(examples.map((file) => [file] as const))("%s", (file) => {
  const source = readFileSync(join(REPO_ROOT, file), "utf8");

  test(`stays within ${MAX_EXAMPLE_LINES} lines`, () => {
    assert.ok(lineCount(source) <= MAX_EXAMPLE_LINES, `${lineCount(source)} lines`);
  });

  test("imports only public entry points, node built-ins, third-party packages and files of its own folder", () => {
    assert.deepEqual(importProblems(file, source, entryPoints), []);
  });
});

test("the import check reads static, type and dynamic imports", () => {
  const source =
    'import a from "x";\nimport type { B } from "../src/b.js";\nexport { c } from "./c.js";\nawait import("@buildanagent/sdk/src");';
  assert.deepEqual(specifiersOf(source), ["x", "../src/b.js", "./c.js", "@buildanagent/sdk/src"]);
});

test("the import check refuses a src import, an unpublished subpath and a climb out of the examples folder", () => {
  const file = "packages/sdk/examples/a.ts";
  const entries = new Set(["@buildanagent/sdk"]);
  const source =
    'import { a } from "@buildanagent/sdk";\nimport { b } from "../src/b.js";\nimport { c } from "@buildanagent/sdk/src/c.js";\nimport { d } from "./lib/d.js";';
  assert.deepEqual(importProblems(file, source, entries), [
    "../src/b.js reaches outside the examples folder",
    "@buildanagent/sdk/src/c.js is not an entry point that a package publishes",
  ]);
});

test("the length check counts the last line whether or not a newline ends it", () => {
  assert.equal(lineCount("a\nb\n"), 2);
  assert.equal(lineCount("a\nb"), 2);
});
