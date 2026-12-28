// The package stands alone: its code imports nothing outside itself, so no shell library, Node module or other package
// comes with the contract.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

test("no source file imports anything outside the package", () => {
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"));
  assert.ok(files.includes("adapter.ts"));
  for (const file of files) {
    const source = readFileSync(join(src, file), "utf8");
    for (const [, specifier = ""] of source.matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      assert.match(specifier, /^\.\.?\//, `${file} imports ${specifier}`);
    }
  }
});

test("an install brings no other package", () => {
  for (const field of ["dependencies", "peerDependencies", "optionalDependencies"]) {
    assert.equal(manifest[field], undefined, field);
  }
});
