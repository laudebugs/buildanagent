// Writes docs/INDEX.md, the version-stamped index of a published package's guides (scripts/docs-index.mjs), for the
// package in the current folder. Each package's `prepack` runs it last:
//
//   node ../../scripts/write-docs-index.mjs
//
// The file is a command line only, with no exports and no "am I the main module" guard, so it writes the index however
// it is reached, a symbolic link included. It exits 1, and the pack with it, when the index ends up without the stamp.
import { writeDocsIndex } from "./docs-index.mjs";

try {
  console.log(`wrote ${writeDocsIndex(process.cwd())}`);
} catch (error) {
  console.error(`write-docs-index: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
