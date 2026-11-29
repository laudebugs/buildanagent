import { register } from "node:module";

// Loads pi-schema's built files, because its `source` condition names a file its tarball lacks. Node gets them through
// a resolve hook. Bun has no such hook, so it loads a plugin instead. `--import` runs under both runtimes.
if (process.versions.bun) {
  await import("./source-condition-bun.mjs");
} else {
  register(new URL("./source-condition-hooks.mjs", import.meta.url));
}
