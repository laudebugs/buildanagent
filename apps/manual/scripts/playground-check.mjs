// Runs every example the playground built, in Chromium, the way a reader's page will (book plan BK25). It serves the
// built book with public/_headers' rules, opens the home page under the book's real content security policy, and runs
// each bundle in the manifest through src/playground/host.ts. It fails unless every example finishes with all its
// checks holding, the frame's messages come from an opaque origin, the page cannot reach the frame's storage, the
// frame's response carries its own policy with `connect-src 'none'`, and no request leaves the local server. Each run
// must make the same checks, in the same order, as the example's Node run, where its committed transcript records them.
//
// Build the book first (`pnpm --filter @buildanagent/manual build`), then: `pnpm --filter @buildanagent/manual
// check:playground`. It needs Chromium through Playwright, as the other check:* scripts do.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

/** The repository's root, which the manifest's transcript paths start from. */
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

/** The checks an example's Node run made, in order, from its committed transcript. */
function nodeChecks(transcript) {
  const events = JSON.parse(readFileSync(join(repoRoot, transcript), "utf8")).events;
  return events.filter((event) => event.kind === "check" && event.pass).map((event) => event.message);
}

import { browserEnv, dist, loadPlaywright } from "./lib/browser-check.mjs";
import { directives } from "./lib/headers.mjs";
import { serveBook } from "./lib/offline-site.mjs";

// The host module, built for the check and served at a path the book never uses, so the check runs the same code a
// page will without adding a file to the build.
const HOST_URL = "/__playground-check/host.js";

async function hostScript() {
  const result = await build({
    stdin: {
      contents: 'import { runInFrame } from "./host.ts"; globalThis.manualPlaygroundCheck = { runInFrame };',
      resolveDir: fileURLToPath(new URL("../src/playground/", import.meta.url)),
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
  });
  return result.outputFiles[0].text;
}

/** Runs the check with a Playwright module (`chromium` and the rest); returns what it found, or throws. */
export async function checkPlayground(playwright) {
  const manifest = JSON.parse(readFileSync(join(dist, "playground", "manifest.json"), "utf8"));
  const examples = Object.entries(manifest.examples);
  assert.ok(examples.length > 0, "the built book has no playground examples; build it first");
  const { origin, close } = await serveBook(() => dist);
  const host = await hostScript();
  const browser = await playwright.chromium.launch({ env: browserEnv });
  try {
    const page = await browser.newPage();
    const outside = [];
    const framePolicies = [];
    page.on("request", (request) => {
      if (!request.url().startsWith(origin)) outside.push(request.url());
    });
    page.on("response", (response) => {
      if (new URL(response.url()).pathname === manifest.frame) {
        framePolicies.push(response.headers()["content-security-policy"] ?? "");
      }
    });
    await page.route(`${origin}${HOST_URL}`, (route) =>
      route.fulfill({ status: 200, contentType: "text/javascript", body: host }),
    );
    await page.goto(`${origin}/`);
    await page.addScriptTag({ url: HOST_URL });
    const results = [];
    for (const [path, entry] of examples) {
      const run = await page.evaluate(async (bundle) => {
        const origins = [];
        const record = (event) => {
          if (event.data?.manualPlayground === 1) origins.push(event.origin);
        };
        addEventListener("message", record);
        // While the run is under way, try to read the frame's storage from the page, as hostile code would.
        let storage = "not probed";
        const probe = setInterval(() => {
          const frame = document.querySelector('iframe[sandbox="allow-scripts"]');
          if (frame === null || storage !== "not probed") return;
          try {
            storage = String(frame.contentWindow.localStorage);
          } catch (error) {
            storage = error.name;
          }
        }, 1);
        const result = await globalThis.manualPlaygroundCheck.runInFrame(bundle);
        clearInterval(probe);
        removeEventListener("message", record);
        return { ...result, origins: [...new Set(origins)], storage };
      }, entry.bundle);
      results.push({ path, ...run });
      const failed = run.checks.filter((check) => !check.ok).map((check) => check.message);
      assert.equal(run.status, "done", `${path}: ${run.status} ${run.error ?? ""}`);
      assert.ok(run.checks.length > 0, `${path}: made no checks`);
      assert.deepEqual(failed, [], `${path}: checks failed`);
      if (entry.transcript !== undefined) {
        assert.deepEqual(
          run.checks.map((check) => check.message),
          nodeChecks(entry.transcript),
          `${path}: its checks differ from its Node run's`,
        );
      }
      assert.deepEqual(run.origins, ["null"], `${path}: the frame's origin is not opaque`);
      assert.equal(run.storage, "SecurityError", `${path}: the page reached the frame's storage`);
    }
    assert.ok(framePolicies.length > 0, "the frame page was never served");
    for (const policy of framePolicies) {
      const rules = directives(policy);
      assert.deepEqual(rules.get("connect-src"), ["'none'"], policy);
      assert.deepEqual(rules.get("frame-ancestors"), ["'self'"], policy);
      assert.deepEqual(rules.get("sandbox"), ["allow-scripts"], policy);
    }
    assert.deepEqual(outside, [], "a request left the local server");
    return results;
  } finally {
    await browser.close();
    await close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const results = await checkPlayground(loadPlaywright());
  for (const run of results) console.log(`ok - ${run.path}: ${run.checks.length} checks held`);
  console.log(`check:playground: ${results.length} examples ran in a sandboxed frame`);
}
