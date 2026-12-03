import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript-api";
import { test } from "vitest";
import { packProject } from "../src/playground/editor/pack-project.js";

const libDir = dirname(ts.getDefaultLibFilePath({}));
const lib = (name: string) => [`/${name}`, readFileSync(join(libDir, name), "utf8")] as const;
const STORE = "/repo/node_modules/.pnpm/shop@1.0.0/node_modules/shop";
const EXAMPLE = "/repo/examples/a.ts";
const IMPORTS = 'import { price } from "shop";\nimport { rate } from "./lib/rate.ts";\n';

/** A pack like source-pack.ts writes: an example, a module beside it, a linked package and ambient types. */
function project() {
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

test("an example opened again takes the place of the earlier document", () => {
  const examples = project();
  const first = examples.file(EXAMPLE);
  const second = examples.file(EXAMPLE);
  first.dispose();
  second.update(`${IMPORTS}export const s: string = rate;`);
  assert.equal(second.diagnostics().length, 1);
});
