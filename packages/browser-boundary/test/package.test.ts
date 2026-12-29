// The package imports only the safety package, and only two entries of it that need no other package. So no shell
// library and no Node module comes with the broker. The one exception is the keychain library, which only the `./node`
// entry loads, and only when an app makes that store.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const ALLOWED_PACKAGES = ["@buildanagent/agent-safety", "@buildanagent/agent-safety/secrets"];
const KEYCHAIN_LIBRARY = "@napi-rs/keyring";
const KEYCHAIN_LIBRARY_PATHS = [KEYCHAIN_LIBRARY, `${KEYCHAIN_LIBRARY}/package.json`];

const importsOf = (file: string): string[] =>
  [...readFileSync(join(src, file), "utf8").matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map(
    ([, specifier = ""]) => specifier,
  );

test("no source file imports anything but this package and the safety package", () => {
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"));
  assert.ok(files.includes("adapter.ts"));
  for (const file of files) {
    const allowed = file === "keyring-store.ts" ? [...ALLOWED_PACKAGES, ...KEYCHAIN_LIBRARY_PATHS] : ALLOWED_PACKAGES;
    for (const specifier of importsOf(file)) {
      assert.ok(/^\.\.?\//.test(specifier) || allowed.includes(specifier), `${file} imports ${specifier}`);
    }
  }
});

test("only the ./node entry reaches the keychain store, which loads its library when it is called", () => {
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"));
  const importers = files.filter((file) => importsOf(file).some((name) => /keyring-store\.js$|\/node\.js$/.test(name)));
  assert.deepEqual(importers, ["node.ts"]);
  const source = readFileSync(join(src, "keyring-store.ts"), "utf8");
  assert.match(source, /await import\("@napi-rs\/keyring"\)/);
  assert.doesNotMatch(source, /^import (?!type).*@napi-rs\/keyring/m);
});

test("no source file names a user agent or a request header", () => {
  for (const file of readdirSync(src, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts"))) {
    assert.doesNotMatch(readFileSync(join(src, file), "utf8"), /user-?agent\b|headers?\b/i, file);
  }
});

test("the safety package is the only direct dependency, and the keychain library is an optional peer", () => {
  assert.deepEqual(Object.keys(manifest.dependencies), ["@buildanagent/agent-safety"]);
  assert.equal(manifest.optionalDependencies, undefined);
  assert.deepEqual(manifest.peerDependencies, { [KEYCHAIN_LIBRARY]: "2.1.3" });
  assert.deepEqual(manifest.peerDependenciesMeta, { [KEYCHAIN_LIBRARY]: { optional: true } });
  assert.equal(manifest.devDependencies[KEYCHAIN_LIBRARY], "2.1.3");
});
