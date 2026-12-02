// Runs each numbered book example in examples/ as its own offline process and records its transcript; the shared
// runner in scripts/transcripts/book-examples.ts holds the rest. The guide to the gateway shows what 02-stream-usage
// prints, so its output is compared with examples/output/02-stream-usage.txt.
import { fileURLToPath } from "node:url";
import { defineBookExamples } from "../../../scripts/transcripts/book-examples.js";

defineBookExamples({
  packageDir: fileURLToPath(new URL("../", import.meta.url)),
  tempPrefix: "gateway",
  outputs: ["02-stream-usage"],
});
