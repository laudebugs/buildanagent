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

test("the playground's type service reads an example's own imports", () => {
  const types = service(`${IMPORT}export const n: number = rate;`);
  assert.deepEqual(types.diagnostics(), []);
});

test("an edit that breaks a type is reported where it is", () => {
  const types = service("");
  const wrong = `${IMPORT}export const s: string = rate;`;
  types.update(wrong);
  const [problem] = types.diagnostics();
  assert.equal(problem?.severity, "error");
  assert.equal(wrong.slice(problem?.from, problem?.to), "s");
  assert.match(problem?.message ?? "", /not assignable/);
});

test("a completion replaces the typed word", () => {
  const types = service("");
  const typing = `${IMPORT}rate.toFi`;
  types.update(typing);
  const found = types.completions(typing.length);
  assert.equal(typing.slice(found.from, found.to), "toFi", "the typed word is what a choice replaces");
  assert.ok(found.items.some((item) => item.label === "toFixed"));
});

test("hovering a name shows its type", () => {
  const types = service(`${IMPORT}rate;`);
  assert.match(types.hover(IMPORT.length + 1)?.text ?? "", /rate: number/);
});

test("an emptied editor has no problems", () => {
  const types = service("export const n = 1;");
  types.update("");
  assert.deepEqual(types.diagnostics(), []);
});

test("a position past the end is answered, not thrown", () => {
  const types = service("export const n = 1;");
  assert.equal(types.hover(99), null);
  assert.deepEqual(types.completions(99).items, []);
});

test("completions keep the code's own names and the built-ins, and leave out keywords", () => {
  const types = service("");
  const typing = "const price = 1;\np";
  types.update(typing);
  const labels = types.completions(typing.length).items.map((item) => item.label);
  assert.ok(labels.includes("price"));
  assert.ok(labels.includes("parseInt"));
  assert.ok(!labels.includes("public"));
});
