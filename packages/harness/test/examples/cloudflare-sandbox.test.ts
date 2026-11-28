// Runs the Cloudflare sandbox example on the in-process fake of a Durable Object's container: the workspace reaches the
// npm registry through the example's egress handler, and nothing else, even with a wrong Host header.
import assert from "node:assert/strict";
import { test } from "vitest";
import { egressFetch, provisionWorkspace } from "../../examples/cloudflare-sandbox.js";
import { fakeCloudflare } from "../sandbox/fake-cloudflare.js";

test("the Cloudflare example reaches only the npm registry through the egress handler it defines", async () => {
  const fake = fakeCloudflare();
  const sandbox = await provisionWorkspace({
    container: fake.container,
    storage: fake.storage,
    files: fake.files,
    image: "sandbox",
    egress: (props) => ({ fetch: (request) => egressFetch(request, props, {}) }),
  });
  const probe = async (...args: string[]) => {
    const result = await sandbox.exec(["net-probe", ...args], { env: {}, signal: new AbortController().signal });
    assert.ok(!("denied" in result));
    return result.exitCode;
  };
  // The example's handler sends allowed requests to the real fetch, which the offline setup refuses, so a request
  // that passes the check fails there instead of reaching the fake upstream.
  const passed = await probe("https://registry.npmjs.org/is-number").catch((error: unknown) => error);
  assert.match(String((passed as { cause?: unknown }).cause), /registry\.npmjs\.org/);
  assert.notEqual(await probe("https://registry.npmjs.org/", "GET", "example.com"), 0);
  assert.notEqual(await probe("https://example.com/"), 0);
  assert.deepEqual(await sandbox.readBack?.(), {
    readRoots: ["/workspace"],
    writeRoots: ["/workspace"],
    network: { allow: ["registry.npmjs.org"], deny: [] },
  });
  await sandbox.dispose();
});
