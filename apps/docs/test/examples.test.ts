import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "vitest";
import { REPO_ROOT } from "../src/plugins/example-code.js";
import { DOCS_DIR } from "../src/plugins/pages.js";
import {
  importProblems,
  lineCount,
  longFunctions,
  MAX_EXAMPLE_LINES,
  MAX_FUNCTION_LINES,
  specifiersOf,
  unlisted,
} from "./example-rules.js";
import { LONG_HELPERS, UNUSED_EXAMPLES } from "./unused-examples.js";

// The rules of docs/guidelines/examples.md that a program can check, run over every file in packages/*/examples/,
// helpers under examples/lib/ included, because a helper can hold what an example hides.
const MANUAL_CHAPTERS = join(REPO_ROOT, "apps/manual/src/content/chapters");

const packageNames = () => readdirSync(join(REPO_ROOT, "packages"));

/** Every `.ts` file under a package's `examples/` folder, as a path from the repository root. */
function sourceFiles(): string[] {
  return packageNames()
    .filter((name) => existsSync(join(REPO_ROOT, "packages", name, "examples")))
    .flatMap((name) =>
      readdirSync(join(REPO_ROOT, "packages", name, "examples"), { recursive: true })
        .map(String)
        .filter((file) => file.endsWith(".ts"))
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

/** The entry points that the published packages offer, such as `@buildanagent/sdk/testing`. Private packages offer none. */
function publicEntryPoints(): Set<string> {
  const entries = new Set<string>();
  for (const name of packageNames()) {
    const manifestPath = join(REPO_ROOT, "packages", name, "package.json");
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      name: string;
      private?: boolean;
      exports?: object;
    };
    if (manifest.private === true) continue;
    for (const key of Object.keys(manifest.exports ?? {})) {
      entries.add(key === "." ? manifest.name : manifest.name + key.slice(1));
    }
  }
  return entries;
}

const files = sourceFiles();
const isHelper = (file: string) => file.includes("/examples/lib/");
const examples = files.filter((file) => !isHelper(file));
const shown = shownExamples();
const entryPoints = publicEntryPoints();

test("finds the examples and the helpers, so the checks below cover something", () => {
  assert.ok(examples.length > 50, `${examples.length} examples`);
  assert.ok(files.length > examples.length, "the helpers under lib/");
});

describe("every example is shown on a page or listed with a reason", () => {
  test("none is missing from both", () => {
    assert.deepEqual(unlisted(examples, shown, UNUSED_EXAMPLES), [], "show it, or list it in unused-examples.ts");
  });

  test("a listed example exists and has a reason", () => {
    for (const [file, reason] of UNUSED_EXAMPLES) {
      assert.ok(examples.includes(file), `${file} is not an example file`);
      assert.ok(reason.trim().length > 0, `${file} needs a reason`);
    }
  });

  test("a listed example is shown nowhere, so the list shrinks as pages land", () => {
    for (const file of UNUSED_EXAMPLES.keys()) assert.ok(!shown.has(file), `${file} is shown: unlist it`);
  });

  test("a page names only example files that exist", () => {
    for (const file of shown) assert.ok(existsSync(join(REPO_ROOT, file)), `${file} does not exist`);
  });

  test("the check reports an example that is neither shown nor listed", () => {
    const fixture = ["packages/sdk/examples/a.ts", "packages/sdk/examples/b.ts", "packages/sdk/examples/c.ts"];
    const missing = unlisted(fixture, new Set([fixture[0] ?? ""]), new Map([[fixture[1] ?? "", "a reason"]]));
    assert.deepEqual(missing, ["packages/sdk/examples/c.ts"]);
  });
});

describe.each(files.map((file) => [file] as const))("%s", (file) => {
  const source = readFileSync(join(REPO_ROOT, file), "utf8");

  test(`stays within ${MAX_EXAMPLE_LINES} lines, unless a listed recorder helper`, () => {
    if (LONG_HELPERS.has(file)) return;
    assert.ok(lineCount(source) <= MAX_EXAMPLE_LINES, `${lineCount(source)} lines`);
  });

  test(`has no function over ${MAX_FUNCTION_LINES} lines`, () => {
    assert.deepEqual(longFunctions(source), []);
  });

  test("imports only public entry points, third-party packages and files of its own folder", () => {
    assert.deepEqual(importProblems(file, source, entryPoints), []);
  });
});

test("every long helper is listed because it exists and is long", () => {
  for (const file of LONG_HELPERS.keys()) {
    assert.ok(files.includes(file), `${file} does not exist`);
    assert.ok(
      lineCount(readFileSync(join(REPO_ROOT, file), "utf8")) > MAX_EXAMPLE_LINES,
      `${file} is short: unlist it`,
    );
  }
});

describe("the rules report a violation", () => {
  const file = "packages/sdk/examples/a.ts";
  const entries = new Set(["@buildanagent/sdk"]);

  test("the length check counts the last line whether or not a newline ends it", () => {
    assert.equal(lineCount("a\nb\n"), 2);
    assert.equal(lineCount("a\nb"), 2);
  });

  test("a function over 40 lines is reported, and a short one is not", () => {
    const body = "  doThing();\n".repeat(40);
    assert.deepEqual(longFunctions(`function long() {\n${body}}\n`), ["line 1: 42 lines"]);
    assert.deepEqual(longFunctions("const short = () => {\n  doThing();\n};\n"), []);
  });

  test("an import of src and an unpublished subpath are refused", () => {
    const source = 'import { b } from "../src/b.js";\nimport { c } from "@buildanagent/sdk/src/c.js";';
    assert.deepEqual(importProblems(file, source, entries), [
      "../src/b.js reaches outside the examples folder",
      "@buildanagent/sdk/src/c.js is not an entry point that a package publishes",
    ]);
  });

  test("a public entry point, a sibling and a helper in lib/ are allowed", () => {
    const source = 'import { a } from "@buildanagent/sdk";\nimport { d } from "./lib/d.js";\nimport z from "zod";';
    assert.deepEqual(importProblems(file, source, entries), []);
  });

  test("an example may not import the shared recorder, which only a helper may", () => {
    const source = 'import { a } from "../../../scripts/transcripts/events.js";';
    assert.deepEqual(importProblems(file, source, entries), [
      "../../../scripts/transcripts/events.js reaches outside the examples folder",
    ]);
  });

  test("a helper may import the shared recorder, and nothing else outside its folder", () => {
    const helper = "packages/sdk/examples/lib/transcript.ts";
    assert.deepEqual(
      importProblems(helper, 'import { a } from "../../../../scripts/transcripts/events.js";', entries),
      [],
    );
    assert.deepEqual(importProblems(helper, 'import { a } from "../../src/index.js";', entries), [
      "../../src/index.js reaches outside the examples folder",
    ]);
  });

  test("require() and a dynamic import are read, and a template with a value is refused", () => {
    assert.deepEqual(specifiersOf('const a = require("x");\nawait import(`@buildanagent/sdk/src`);').specifiers, [
      "x",
      "@buildanagent/sdk/src",
    ]);
    assert.deepEqual(importProblems(file, "await import(`./${name}.js`);", entries), [
      "import or require of `./${name}.js`, which is not a plain string",
    ]);
  });

  test("an import in a comment or a string is not read", () => {
    const source = '// import x from "../src/x.js";\nconst s = \'from "../src/y.js"\';\n/* require("../src/z.js") */';
    assert.deepEqual(specifiersOf(source), { specifiers: [], dynamic: [] });
  });

  test("an import type and an import-equals are read", () => {
    const source = 'type T = import("../src/a.js").A;\nimport b = require("../src/b.js");';
    assert.deepEqual(specifiersOf(source).specifiers, ["../src/a.js", "../src/b.js"]);
  });

  test("a constructor and the accessors of a class count as functions", () => {
    const body = "    doThing();\n".repeat(40);
    const source = `class A {\n  constructor() {\n${body}  }\n  get a() {\n${body}    return 1;\n  }\n  set a(v: number) {\n${body}  }\n}`;
    assert.equal(longFunctions(source).length, 3);
  });

  test("static, type and re-export imports are read", () => {
    const source = 'import a from "x";\nimport type { B } from "../src/b.js";\nexport { c } from "./c.js";';
    assert.deepEqual(specifiersOf(source).specifiers, ["x", "../src/b.js", "./c.js"]);
  });
});
