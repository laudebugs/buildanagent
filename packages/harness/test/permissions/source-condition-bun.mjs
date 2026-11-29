// The Bun counterpart of source-condition-hooks.mjs, loaded by source-condition.mjs. It copies
// packages/cli/test/source-condition-bun.mjs (packages can't import each other's test files), which explains why Bun
// needs a plugin: it has no resolve hooks for `module.register`, and its plugins never see a bare specifier that fails
// to resolve. This copy finds pi-schema in the harness's own install folder, because the harness depends on it.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The nearest `node_modules/<name>` at or above `start`, so no fixed path to node_modules is written down. */
function findInstalled(start, name) {
  for (let dir = start; dirname(dir) !== dir; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`no ${name} install found above ${start}`);
}

const piSchemaDir = realpathSync(findInstalled(dirname(fileURLToPath(import.meta.url)), "@earendil-works/pi-schema"));
const { exports: entries } = JSON.parse(readFileSync(join(piSchemaDir, "package.json"), "utf8"));

Bun.plugin({
  name: "pi-schema-built-files",
  setup(build) {
    for (const [subpath, conditions] of Object.entries(entries)) {
      build.module(`@earendil-works/pi-schema${subpath.slice(1)}`, async () => ({
        exports: await import(join(piSchemaDir, conditions.import)),
        loader: "object",
      }));
    }
  },
});
