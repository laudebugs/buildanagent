import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript-api";
import { test } from "vitest";
import { packProject } from "../src/playground/editor/pack-project.js";
import { linksOutsideModules } from "../src/playground/source-pack.js";

const libDir = dirname(ts.getDefaultLibFilePath({}));
const lib = (name: string) => [`/${name}`, readFileSync(join(libDir, name), "utf8")] as const;
const STORE = "/repo/node_modules/.pnpm/shop@1.0.0/node_modules/shop";
const EXAMPLE = "/repo/examples/a.ts";
const IMPORTS = 'import { price } from "shop";\nimport { rate } from "./lib/rate.ts";\n';

/** A pack like source-pack.ts writes: an example, a module beside it, a linked package and ambient types. */
function project(overrides: Record<string, unknown> = {}) {
  return packProject(
    {
      files: {
        ...Object.fromEntries(["lib.es5.d.ts", "lib.decorators.d.ts", "lib.decorators.legacy.d.ts"].map(lib)),
        "/repo/examples/lib/rate.ts": "export const rate: number = 2;",
        [EXAMPLE]: `${IMPORTS}export const total: number = price * rate * HOURS;`,
        [`${STORE}/index.d.ts`]: "export declare const price: number;",
        "/repo/node_modules/@types/clock/index.d.ts": "declare const HOURS: number;",
      },
      realpaths: { "/repo/node_modules/shop": STORE },
      options: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        allowImportingTsExtensions: true,
        strict: true,
        lib: ["lib.es5.d.ts"],
        types: ["clock"],
        ...overrides,
      },
    },
    ts,
  );
}

test("an example type-checks with its sibling module, its linked package and the harness's ambient types", () => {
  assert.deepEqual(project().file(EXAMPLE).diagnostics(), []);
});

test("an edit that breaks a type is reported where it is", () => {
  const types = project().file(EXAMPLE);
  const wrong = `${IMPORTS}export const s: string = rate;`;
  types.update(wrong);
  const [problem] = types.diagnostics();
  assert.equal(wrong.slice(problem?.from, problem?.to), "s");
});

test("completions keep the code's own names and the built-ins, and leave out keywords", () => {
  const types = project().file(EXAMPLE);
  const typing = "const price = 1;\np";
  types.update(typing);
  const labels = types.completions(typing.length).items.map((item) => item.label);
  assert.ok(labels.includes("price"));
  assert.ok(labels.includes("parseInt"));
  assert.ok(!labels.includes("public"));
});

test("a completion replaces the typed word", () => {
  const types = project().file(EXAMPLE);
  const word = `${IMPORTS}rate.toFi`;
  types.update(word);
  const found = types.completions(word.length);
  assert.equal(word.slice(found.from, found.to), "toFi");
});

test("a completion inside a string replaces its contents", () => {
  const types = project().file(EXAMPLE);
  const string = 'const size: "small" | "large" = "sm";';
  types.update(string);
  const inside = types.completions(string.indexOf("sm") + 2);
  assert.equal(string.slice(inside.from, inside.to), "sm");
});

test("hovering a name shows its type", () => {
  const types = project().file(EXAMPLE);
  types.update(`${IMPORTS}rate;`);
  assert.match(types.hover(IMPORTS.length + 1)?.text ?? "", /rate: number/);
});

test("an emptied editor has no problems", () => {
  const types = project().file(EXAMPLE);
  types.update("");
  assert.deepEqual(types.diagnostics(), []);
});

test("a position past the end is answered, not thrown", () => {
  const types = project().file(EXAMPLE);
  assert.equal(types.hover(9999), null);
  assert.deepEqual(types.completions(9999).items, []);
});

test("two documents of one example share its text until the last one goes", () => {
  const examples = project();
  const first = examples.file(EXAMPLE);
  const second = examples.file(EXAMPLE);
  first.update(`${IMPORTS}export const s: string = rate;`);
  assert.equal(second.diagnostics().length, 1);
  second.dispose();
  second.dispose();
  assert.equal(first.diagnostics().length, 1);
});

test("a pack without the types its harness names is refused", () => {
  assert.throws(() => project({ types: ["absent"] }), /lacks the types of absent/);
});

test("a link outside node_modules is one the editor cannot follow", () => {
  assert.deepEqual(linksOutsideModules({ "/repo/node_modules/shop": STORE, "/repo/alias.ts": EXAMPLE }), [
    "/repo/alias.ts",
  ]);
});
