// The package imports only the safety package, and only two entries of it that need no other package. So no shell
// library and no Node module comes with the broker.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const ALLOWED_PACKAGES = ["@buildanagent/agent-safety", "@buildanagent/agent-safety/secrets"];

test("no source file imports anything but this package and the safety package", () => {
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"));
  assert.ok(files.includes("adapter.ts"));
  for (const file of files) {
    const source = readFileSync(join(src, file), "utf8");
    for (const [, specifier = ""] of source.matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      const isAllowed = /^\.\.?\//.test(specifier) || ALLOWED_PACKAGES.includes(specifier);
      assert.ok(isAllowed, `${file} imports ${specifier}`);
    }
  }
});

test("no source file names a user agent or a request header", () => {
  for (const file of readdirSync(src, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts"))) {
    assert.doesNotMatch(readFileSync(join(src, file), "utf8"), /user-?agent\b|headers?\b/i, file);
  }
});

test("the safety package is the only direct dependency", () => {
  assert.deepEqual(Object.keys(manifest.dependencies), ["@buildanagent/agent-safety"]);
  for (const field of ["peerDependencies", "optionalDependencies"]) {
    assert.equal(manifest[field], undefined, field);
  }
});
