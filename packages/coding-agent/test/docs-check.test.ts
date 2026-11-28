import assert from "node:assert/strict";
import { test } from "vitest";
// @ts-expect-error: the check script is plain JavaScript and ships no types.
import { checkPackage } from "../../../scripts/package-docs.mjs";
// @ts-expect-error: the check script is plain JavaScript and ships no types.
import { CONFIG, PACKAGE_DIR } from "../scripts/docs-check.mjs";

test("every TypeScript block in the README type-checks, and every export name it documents exists", {
  timeout: 60_000,
}, () => {
  const result = checkPackage(PACKAGE_DIR, CONFIG);
  assert.ok(result.blocks > 0);
  assert.deepEqual(result.problems, []);
});
