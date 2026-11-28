// The docs checks for the coding agent's README (../../scripts/package-docs.mjs): every TypeScript block in README.md
// type-checks, every block of more than five lines comes from a file in examples/, every export name it documents is
// in the declaration files, and unstable names carry `experimental_`. The package is private, so it ships no llms.txt
// and the llms.txt check that the published packages run is left out.
//
//   node packages/coding-agent/scripts/docs-check.mjs   fails on any problem
//
// test/docs-check.test.ts runs the same checks under `pnpm test`.
import { fileURLToPath } from "node:url";
import { checkPackage } from "../../../scripts/package-docs.mjs";

export const PACKAGE_DIR = fileURLToPath(new URL("../", import.meta.url));

export const CONFIG = {
  globals: "scripts/readme-globals.ts",
  blocksFromExamples: true,
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { problems } = checkPackage(PACKAGE_DIR, CONFIG);
  for (const problem of problems) console.error(problem);
  process.exit(problems.length === 0 ? 0 : 1);
}
