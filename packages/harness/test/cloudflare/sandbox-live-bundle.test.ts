// The Cloudflare sandbox backend's live-run Worker is never deployed by the tests, but it must still bundle as Wrangler
// will bundle it, so a broken import fails here and not on the owner's account.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { bundleWorker } from "./miniflare.js";

test("the live run's Worker bundles, with the egress handler, the Durable Object and the sandbox's Files", async () => {
  const dir = mkdtempSync(join(tmpdir(), "harness-sandbox-live-"));
  try {
    const outfile = join(dir, "worker.mjs");
    await bundleWorker(fileURLToPath(new URL("./sandbox-live/worker.ts", import.meta.url)), outfile);
    const bundle = readFileSync(outfile, "utf8");
    for (const name of ["HarnessEgress", "HarnessSandboxLive", "Synthetic", "cloudflareEgressFetch", "sandbox-shim"]) {
      assert.ok(bundle.includes(name), `the bundle has ${name}`);
    }
    assert.match(bundle, /from "cloudflare:workers"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
