import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

test("the package stays private", () => {
  assert.equal(manifest.name, "@buildanagent/coding-agent");
  assert.equal(manifest.private, true);
});

test("the shared setup blocks a non-loopback fetch", async () => {
  await assert.rejects(() => fetch("https://example.com"), /Blocked outbound request to example\.com/);
});
