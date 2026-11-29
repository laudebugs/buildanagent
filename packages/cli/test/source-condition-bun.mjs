// The Bun counterpart of source-condition-hooks.mjs, loaded by source-condition.mjs. Bun has no resolve hooks for
// `module.register`, and its runtime plugins never see a bare specifier that fails to resolve. pi-schema's `source`
// condition names a missing file (explained in source-condition-hooks.mjs), so this plugin serves pi-schema as a
// virtual module that loads the package's built files.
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

// The harness depends on pi-schema, so the harness's own install folder is the one that holds the package. Its
// package.json isn't exported, so the folder is found on disk instead of through `import.meta.resolve`.
const harnessDir = realpathSync(findInstalled(dirname(fileURLToPath(import.meta.url)), "@buildanagent/harness"));
const piSchemaDir = realpathSync(findInstalled(harnessDir, "@earendil-works/pi-schema"));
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
