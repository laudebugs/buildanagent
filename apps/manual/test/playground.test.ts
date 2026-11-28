// The playground runner's build and its headers (book plan BK25). The browser run itself, every example in a
// sandboxed frame under the real headers, is scripts/playground-check.mjs.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, test } from "vitest";
import { directives, headersFor, parseHeaders } from "../scripts/lib/headers.mjs";
import { isExcluded, listFiles } from "../scripts/offline-build.mjs";
import { checkName, previewHeaders } from "../scripts/stage-dist.mjs";
import { analyseExample, bundleHarness, pinMismatch } from "../src/playground/bundle.js";

const app = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const headersText = readFileSync(join(app, "public", "_headers"), "utf8");
const rules = parseHeaders(headersText);
const policyAt = (path: string) => directives(headersFor(rules, path).get("content-security-policy") ?? "");
const sdkVersion = (
  JSON.parse(readFileSync(join(repoRoot, "packages", "sdk", "package.json"), "utf8")) as {
    version: string;
  }
).version;

const work = mkdtempSync(join(tmpdir(), "manual-playground-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

test("a later rule's `!` drops what earlier rules set, and repeated values otherwise join", () => {
  const fixture = parseHeaders("/*\n  A: one\n  B: kept\n/x\n  A: two\n/y\n  ! A\n  A: three\n");
  assert.equal(headersFor(fixture, "/x").get("a"), "one, two");
  assert.equal(headersFor(fixture, "/y").get("a"), "three");
  assert.equal(headersFor(fixture, "/y").get("b"), "kept");
});

test("the runner frame gets one policy of its own: sandboxed, no network, framed only by the book", () => {
  const frame = headersFor(rules, "/playground/frame.html").get("content-security-policy") ?? "";
  assert.doesNotMatch(frame, /frame-ancestors 'none'/, "the book's policy was dropped, not joined");
  const policy = policyAt("/playground/frame.html");
  assert.deepEqual(policy.get("sandbox"), ["allow-scripts"]);
  assert.deepEqual(policy.get("connect-src"), ["'none'"]);
  assert.deepEqual(policy.get("script-src"), ["'self'"]);
  assert.deepEqual(policy.get("frame-ancestors"), ["'self'"]);
  assert.deepEqual(policy.get("default-src"), ["'none'"]);
});

test("every other page keeps the book's policy, which now lets it frame the runner", () => {
  for (const path of ["/", "/talking-to-a-model/", "/playground/packages-sdk/01-one-call.ABC.js"]) {
    const policy = policyAt(path);
    assert.deepEqual(policy.get("frame-src"), ["'self'"], path);
    assert.deepEqual(policy.get("frame-ancestors"), ["'none'"], path);
    assert.deepEqual(policy.get("connect-src"), ["'self'"], path);
  }
});

test("the bundles allow the frame's cross-origin module imports, and nothing else of the book does", () => {
  assert.equal(
    headersFor(rules, "/playground/packages-sdk/shared/chunk.ABC.js").get("access-control-allow-origin"),
    "*",
  );
  assert.equal(headersFor(rules, "/").get("access-control-allow-origin"), undefined);
  assert.equal(headersFor(rules, "/_astro/page.js").get("access-control-allow-origin"), undefined);
});

test("the deploy still finds exactly one /* rule, so a preview's noindex header still applies", () => {
  const preview = parseHeaders(previewHeaders(headersText));
  assert.equal(headersFor(preview, "/").get("x-robots-tag"), "noindex");
  assert.equal(headersFor(preview, "/playground/frame.html").get("x-robots-tag"), "noindex");
});

test("the stand-in for lib/check.ts exports what the real module exports", async () => {
  const exportsOf = async (file: string) => {
    const result = await build({ entryPoints: [file], bundle: false, write: false, metafile: true, format: "esm" });
    return Object.values(result.metafile.outputs)
      .flatMap((output) => output.exports)
      .sort();
  };
  assert.deepEqual(
    await exportsOf(join(app, "src", "playground", "shims", "sdk-check.ts")),
    await exportsOf(join(repoRoot, "packages", "sdk", "examples", "lib", "check.ts")),
  );
});

test("an example bundles with no Node built-in and with the SDK version its caption shows", async () => {
  const example = { path: "packages/sdk/examples/05-order-status-tool.ts", harness: "packages/sdk" };
  const analysis = await analyseExample(repoRoot, example);
  assert.deepEqual(analysis.nodeImports, []);
  assert.equal(analysis.resolvedVersion, sdkVersion);
});

test("an example that needs a Node built-in is found out", async () => {
  const example = { path: "packages/sdk/examples/11-charge-crash-resume.ts", harness: "packages/sdk" };
  const analysis = await analyseExample(repoRoot, example);
  assert.ok(analysis.nodeImports.includes("node:http"), analysis.nodeImports.join(", "));
});

test("a bundle of another version than the caption shows is a mismatch", () => {
  assert.equal(pinMismatch(`@buildanagent/sdk@${sdkVersion}`, "@buildanagent/sdk", sdkVersion), undefined);
  assert.match(pinMismatch("@buildanagent/sdk@0.0.1", "@buildanagent/sdk", sdkVersion) ?? "", /caption shows/);
  assert.match(pinMismatch("ai@7.0.173", "@buildanagent/sdk", sdkVersion) ?? "", /another package/);
  assert.equal(pinMismatch("@buildanagent/sdk@0.0.1", "@buildanagent/sdk", undefined), undefined);
});

test("examples built together share one copy of the SDK, and each keeps a small entry", async () => {
  const outdir = join(work, "bundles");
  const paths = ["packages/sdk/examples/03-tool-loop.ts", "packages/sdk/examples/05-order-status-tool.ts"];
  const bundles = await bundleHarness(repoRoot, "packages/sdk", paths, outdir);
  assert.deepEqual([...bundles.entries.keys()].sort(), paths);
  const shared = bundles.files.filter((file) => file.path.includes(`${sep}shared${sep}`));
  assert.ok(shared.length > 0, "no shared chunk");
  // The deploy refuses an artifact with a name Cloudflare might read as configuration or as a hidden file.
  for (const file of bundles.files) checkName(`playground/${relative(outdir, file.path).split(sep).join("/")}`);
  for (const entry of bundles.entries.values()) {
    const text = bundles.files.find((file) => file.path === entry)?.text ?? "";
    assert.ok(text.length < 32 * 1024, `${entry} is ${text.length} bytes; the SDK belongs in a shared chunk`);
  }
});

test("the offline list leaves the playground out, so saving the book never downloads it", () => {
  const dist = join(work, "dist");
  mkdirSync(join(dist, "playground", "packages-sdk"), { recursive: true });
  writeFileSync(join(dist, "index.html"), "<p>book</p>");
  writeFileSync(join(dist, "playground", "frame.html"), "<p>frame</p>");
  writeFileSync(join(dist, "playground", "packages-sdk", "01.ABC.js"), "export {};");
  assert.ok(isExcluded("playground/frame.html"));
  assert.deepEqual(
    listFiles(dist).map((file) => file.url),
    ["/"],
  );
});
