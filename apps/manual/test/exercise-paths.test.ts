import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "vitest";

// An exercise's button follows a path that exists, so a mistyped path would leave the exercise with no button and no
// error. This test reads every chapter's Exercises section and fails on a path in code that names an example the
// repository lacks, apart from the scratch files an exercise has the reader create.

const here = dirname(fileURLToPath(import.meta.url));
const chapters = join(here, "../src/content/chapters");
const repoRoot = join(here, "../../..");
const EXAMPLE = /`((?:verify|packages)\/[a-z0-9-]+\/examples\/[A-Za-z0-9._-]+\.ts)`/g;
const SCRATCH = new Set([
  "verify/vercel-ai-sdk/examples/zz-recall.ts",
  "verify/pi/examples/zz-fork-compact.ts",
  "verify/vercel-ai-sdk/examples/10-haiku-usage.ts",
]);

function exercisesOf(markdown: string): string {
  const start = markdown.indexOf("\n## Exercises");
  return start === -1 ? "" : markdown.slice(start);
}

describe("the example paths of the exercises", () => {
  for (const name of readdirSync(chapters).filter((file) => file.endsWith(".md"))) {
    test(`${name} names only files that exist or that the exercise has the reader create`, () => {
      const section = exercisesOf(readFileSync(join(chapters, name), "utf8"));
      const missing = [...section.matchAll(EXAMPLE)]
        .map((match) => match[1] as string)
        .filter((path) => !existsSync(join(repoRoot, path)) && !SCRATCH.has(path));
      assert.deepEqual(missing, []);
    });
  }
});
