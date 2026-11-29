// Runs every example the playground built, in Chromium, the way a reader's page will (book plan BK25). It serves the
// built book with public/_headers' rules and the Worker's html_handling, opens the home page under the book's real
// content security policy, and runs each bundle in the manifest through src/playground/host.ts. It fails unless:
// - every example finishes, and the checks that held are the ones its Node run recorded, in order;
// - every harness the playground bundles runs at least one example, and each bundle holds the version its caption
//   shows;
// - the frame's messages come from an opaque origin, and the page cannot reach the frame's storage;
// - the frame's own policy is the one served, and it blocks a fetch made inside the frame;
// - a frame that reloads itself ends as an error;
// - no request leaves the local server, which blocks any that tries.
//
// Build the book first (`pnpm --filter @buildanagent/manual build`), then: `pnpm --filter @buildanagent/manual
// check:playground`. It needs Chromium through Playwright, as the other check:* scripts do. Two flags help where the
// workspace has no Playwright of its own: `--playwright <path>` (or PLAYWRIGHT_CORE) names a playwright-core folder,
// and `--channel chrome` runs the installed Chrome instead of Playwright's Chromium.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import { browserEnv, dist, loadPlaywright } from "./lib/browser-check.mjs";
import { directives } from "./lib/headers.mjs";
import { serveBook } from "./lib/offline-site.mjs";

/** The repository's root, which the manifest's transcript paths start from. */
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

// The host module, built for the check and served at a path the book never uses, so the check runs the same code a
// page will without adding a file to the build.
const HOST_URL = "/__playground-check/host.js";

// Two bundles served only to the check, under names the frame accepts. The first tries a request from inside the frame:
// the manifest carries Access-Control-Allow-Origin, so CORS would let the opaque-origin frame read it, and only the
// frame's connect-src 'none' can refuse it. The second reloads its own frame, which the host must end as an error
// rather than run the bundle again.
const PROBES = {
  "/playground/check-probe/connect.PROBE.js": `let blocked = false;
try { await fetch("/playground/manifest.json"); } catch { blocked = true; }
globalThis.__manualPlayground.check(blocked, "a fetch from inside the frame is blocked");
`,
  // It never finishes, so only the reload can end the run.
  "/playground/check-probe/reload.PROBE.js": "location.reload();\nawait new Promise(() => {});\n",
};

/** The checks an example's Node run made, in order, from its committed transcript. */
function nodeChecks(transcript) {
  const events = JSON.parse(readFileSync(join(repoRoot, transcript), "utf8")).events;
  return events.filter((event) => event.kind === "check" && event.pass).map((event) => event.message);
}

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

/** Runs one bundle on the page, probing the frame's storage from the page while it runs. */
function runOnPage(page, bundle) {
  return page.evaluate(async (url) => {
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
    const result = await globalThis.manualPlaygroundCheck.runInFrame(url);
    clearInterval(probe);
    removeEventListener("message", record);
    return { ...result, origins: [...new Set(origins)], storage };
  }, bundle);
}

/** The harness an example's path belongs to: `packages/<name>` or `verify/<name>`. */
const harnessDirOf = (path) => path.split("/").slice(0, 2).join("/");

/**
 * Runs the check with a Playwright module (`chromium` and the rest); returns what it found, or throws. `channel`
 * names an installed browser, such as `chrome`, for Playwright to launch instead of its own Chromium.
 */
export async function checkPlayground(playwright, { channel } = {}) {
  const manifest = JSON.parse(readFileSync(join(dist, "playground", "manifest.json"), "utf8"));
  const examples = Object.entries(manifest.examples);
  assert.ok(examples.length > 0, "the built book has no playground examples; build it first");
  for (const [path, entry] of examples) {
    if (entry.version === undefined) continue;
    assert.equal(`${entry.pin.slice(0, entry.pin.lastIndexOf("@"))}@${entry.version}`, entry.pin, path);
  }
  const { origin, close } = await serveBook(() => dist);
  const host = await hostScript();
  const browser = await playwright.chromium.launch({ env: browserEnv, ...(channel === undefined ? {} : { channel }) });
  try {
    const page = await browser.newPage();
    const outside = [];
    const framePolicies = [];
    page.on("response", (response) => {
      if (new URL(response.url()).pathname === manifest.frame) {
        framePolicies.push(response.headers()["content-security-policy"] ?? "");
      }
    });
    // Playwright tries the route registered last first: the two served files, then every other request, which goes
    // to the local server or is blocked.
    await page.route("**/*", (route) => {
      if (route.request().url().startsWith(origin)) return route.continue();
      outside.push(route.request().url());
      return route.abort();
    });
    await page.route(`${origin}${HOST_URL}`, (route) =>
      route.fulfill({ status: 200, contentType: "text/javascript", body: host }),
    );
    for (const [url, body] of Object.entries(PROBES)) {
      await page.route(`${origin}${url}`, (route) =>
        route.fulfill({
          status: 200,
          contentType: "text/javascript",
          headers: { "access-control-allow-origin": "*" },
          body,
        }),
      );
    }
    await page.goto(`${origin}/`);
    await page.addScriptTag({ url: HOST_URL });
    const results = [];
    for (const [path, entry] of examples) {
      const run = await runOnPage(page, entry.bundle);
      results.push({ path, ...run });
      const held = run.checks.filter((check) => check.ok).map((check) => check.message);
      assert.equal(run.status, "done", `${path}: ${run.status} ${run.error ?? ""}`);
      assert.ok(held.length > 0, `${path}: no check held`);
      if (entry.transcript !== undefined) {
        assert.deepEqual(held, nodeChecks(entry.transcript), `${path}: its checks differ from its Node run's`);
      }
      assert.deepEqual(run.origins, ["null"], `${path}: the frame's origin is not opaque`);
      assert.equal(run.storage, "SecurityError", `${path}: the page reached the frame's storage`);
    }
    const connect = await runOnPage(page, "/playground/check-probe/connect.PROBE.js");
    assert.equal(connect.status, "done", `the connect probe: ${connect.status} ${connect.error ?? ""}`);
    assert.deepEqual(connect.checks, [{ ok: true, message: "a fetch from inside the frame is blocked" }]);
    const reload = await runOnPage(page, "/playground/check-probe/reload.PROBE.js");
    assert.equal(reload.status, "error", `the reload probe ended ${reload.status}`);
    assert.match(reload.error ?? "", /reloaded/);
    assert.ok(framePolicies.length > 0, "the frame page was never served");
    for (const policy of framePolicies) {
      const rules = directives(policy);
      assert.deepEqual(rules.get("connect-src"), ["'none'"], policy);
      assert.deepEqual(rules.get("frame-ancestors"), ["'self'"], policy);
      assert.deepEqual(rules.get("sandbox"), ["allow-scripts"], policy);
    }
    assert.deepEqual(outside, [], "a request tried to leave the local server");
    const ran = new Set(results.map((run) => harnessDirOf(run.path)));
    assert.deepEqual([...ran].sort(), Object.keys(manifest.harnesses).sort(), "a bundled harness ran no example");
    return results;
  } finally {
    await browser.close();
    close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    // pnpm passes the `--` of `pnpm check:… -- --channel chrome` through; it separates nothing here.
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    options: {
      playwright: { type: "string", default: process.env.PLAYWRIGHT_CORE },
      channel: { type: "string" },
    },
  });
  const playwright = loadPlaywright(values.playwright === undefined ? undefined : resolve(values.playwright));
  const results = await checkPlayground(playwright, { channel: values.channel });
  for (const run of results) console.log(`ok - ${run.path}: ${run.checks.length} checks`);
  const harnesses = new Set(results.map((run) => harnessDirOf(run.path)));
  console.log(
    `check:playground: ${results.length} examples of ${harnesses.size} harnesses ran in a sandboxed frame, ` +
      "and a fetch inside it was blocked",
  );
}
