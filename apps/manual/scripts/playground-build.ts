// The build step that writes the playground's bundles into the built site, after `astro build` and Pagefind and
// before the offline step (book plan BK25, src/playground/build.ts). It prints each runnable example and each skipped
// one with its reason, and fails when a bundle's version differs from its listing's caption.
//
// Usage: tsx scripts/playground-build.ts <dist directory>
import { resolve } from "node:path";
import { loadBook } from "../src/book/load.js";
import { buildPlayground } from "../src/playground/build.js";

const dist = process.argv[2];
if (dist === undefined) throw new Error("usage: tsx scripts/playground-build.ts <dist directory>");
const manifest = await buildPlayground(loadBook(), resolve(dist));
const examples = Object.entries(manifest.examples);
console.log(`playground: ${examples.length} runnable examples, ${Object.keys(manifest.skipped).length} skipped`);
for (const [path, entry] of examples) console.log(`  ${path} → ${entry.bundle}`);
for (const [path, reason] of Object.entries(manifest.skipped)) console.log(`  skipped ${path}: ${reason}`);
