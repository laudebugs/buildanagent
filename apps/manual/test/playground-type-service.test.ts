import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createSystem, createVirtualTypeScriptEnvironment } from "@typescript/vfs";
import ts from "typescript-api";
import { test } from "vitest";
import { typeService } from "../src/playground/editor/type-service.js";

const libDir = dirname(ts.getDefaultLibFilePath({}));
const options = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: true, lib: ["lib.es5.d.ts"] };

function service(example: string) {
  const files = new Map([
    ["/lib.es5.d.ts", readFileSync(join(libDir, "lib.es5.d.ts"), "utf8")],
    ["/lib.decorators.d.ts", readFileSync(join(libDir, "lib.decorators.d.ts"), "utf8")],
    ["/lib.decorators.legacy.d.ts", readFileSync(join(libDir, "lib.decorators.legacy.d.ts"), "utf8")],
    ["/repo/examples/lib/rate.ts", "export const rate: number = 2;"],
    ["/repo/examples/a.ts", example],
  ]);
  const typescript = ts as unknown as Parameters<typeof createVirtualTypeScriptEnvironment>[2];
  const env = createVirtualTypeScriptEnvironment(
    createSystem(files),
    [],
    typescript,
    options as unknown as Parameters<typeof createVirtualTypeScriptEnvironment>[3],
  );
  return typeService(env, ts, "/repo/examples/a.ts");
}

const IMPORT = 'import { rate } from "./lib/rate";\n';

test("the playground's type service reads an example's own imports and follows its edits", () => {
  const types = service(`${IMPORT}export const n: number = rate;`);
  assert.deepEqual(types.diagnostics(), []);

  const wrong = `${IMPORT}export const s: string = rate;`;
  types.update(wrong);
  const [problem] = types.diagnostics();
  assert.equal(problem?.severity, "error");
  assert.equal(wrong.slice(problem?.from, problem?.to), "s");
  assert.match(problem?.message ?? "", /not assignable/);

  const typing = `${IMPORT}rate.toFi`;
  types.update(typing);
  const found = types.completions(typing.length);
  assert.equal(typing.slice(found.from, found.to), "toFi", "the typed word is what a choice replaces");
  assert.ok(found.items.some((item) => item.label === "toFixed"));
  assert.match(types.hover(typing.indexOf("rate.") + 1)?.text ?? "", /rate: number/);
});

test("an emptied editor and a position past the end are answered, not thrown", () => {
  const types = service("export const n = 1;");
  types.update("");
  assert.deepEqual(types.diagnostics(), []);
  assert.equal(types.hover(99), null);
  assert.deepEqual(types.completions(99).items, []);
});
