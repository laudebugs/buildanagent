import { register } from "node:module";

// Keeps pi-schema, whose `source` condition names a file its tarball lacks, on its built files. Node does it with a
// resolve hook; Bun has no such hook, so it loads a plugin instead. `--import` runs under both runtimes.
if (process.versions.bun) {
  await import("./source-condition-bun.mjs");
} else {
  register(new URL("./source-condition-hooks.mjs", import.meta.url));
}
