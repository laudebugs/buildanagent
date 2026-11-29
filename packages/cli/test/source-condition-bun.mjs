// The Bun counterpart of source-condition-hooks.mjs, loaded by source-condition.mjs. Bun has no resolve hooks for
// `module.register`, and its runtime plugins never see a bare specifier that fails to resolve. pi-schema 1.5.2's
// `source` condition names a file its tarball lacks, and Bun, unlike Node, doesn't fall back to the next condition,
// so the specifier fails. This plugin serves pi-schema as a virtual module that loads the package's built files.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The harness depends on pi-schema, so its install folder is the one that holds the package.
const harnessDir = dirname(fileURLToPath(import.meta.resolve("@buildanagent/harness/package.json")));
const piSchemaDir = join(harnessDir, "node_modules", "@earendil-works", "pi-schema");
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
