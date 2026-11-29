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
import { serveBook } from "../scripts/lib/offline-site.mjs";
import { EXCLUDED_FOLDERS, isExcluded, listFiles } from "../scripts/offline-build.mjs";
import { checkName, previewHeaders } from "../scripts/stage-dist.mjs";
import { type Book, loadBook } from "../src/book/load.js";
import { PASSED_THROUGH } from "../src/offline/worker.js";
import { buildPlayground, playgroundSources, REPLAY_ONLY } from "../src/playground/build.js";
import { analyseExample, bundleHarness, PLAYGROUND_HARNESSES, pinMismatch } from "../src/playground/bundle.js";
import { FRAME_URL } from "../src/playground/paths.js";

const app = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const fromRepo = (file: string) => relative(repoRoot, file).split(sep).join("/");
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
  const frame = headersFor(rules, FRAME_URL).get("content-security-policy") ?? "";
  assert.doesNotMatch(frame, /frame-ancestors 'none'/, "the book's policy was dropped, not joined");
  const policy = policyAt(FRAME_URL);
  assert.deepEqual(policy.get("sandbox"), ["allow-scripts"]);
  assert.deepEqual(policy.get("connect-src"), ["'none'"]);
  // blob: lets the frame import the reader's compiled edit, which it builds as a blob: URL of its own (T80b).
  assert.deepEqual(policy.get("script-src"), ["'self'", "blob:"]);
  assert.deepEqual(policy.get("frame-ancestors"), ["'self'"]);
  assert.deepEqual(policy.get("default-src"), ["'none'"]);
});

test("every other page keeps the book's policy, which now lets it frame the runner", () => {
  // /playground/frame.html only redirects to FRAME_URL; it is listed to pin that a stray path fails closed.
  for (const path of ["/", "/talking-to-a-model/", "/playground/frame.html", "/playground/packages-sdk/01.ABC.js"]) {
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

test("a preview keeps the frame's own policy and adds its noindex header", () => {
  const preview = parseHeaders(previewHeaders(headersText));
  assert.equal(headersFor(preview, "/").get("x-robots-tag"), "noindex");
  assert.equal(headersFor(preview, FRAME_URL).get("x-robots-tag"), "noindex");
  assert.equal(
    headersFor(preview, FRAME_URL).get("content-security-policy"),
    headersFor(rules, FRAME_URL).get("content-security-policy"),
  );
});

test("the frame is served without .html, as the Worker's auto-trailing-slash serves it, under its own policy", async () => {
  const root = join(work, "served");
  mkdirSync(join(root, "playground"), { recursive: true });
  writeFileSync(join(root, "playground", "frame.html"), "<p>frame</p>");
  writeFileSync(join(root, "404.html"), "<p>missing</p>");
  const { origin, close } = await serveBook(() => root);
  try {
    const redirect = await fetch(`${origin}/playground/frame.html`, { redirect: "manual" });
    assert.equal(redirect.status, 307);
    assert.equal(redirect.headers.get("location"), FRAME_URL);
    const served = await fetch(`${origin}${FRAME_URL}`);
    assert.equal(served.status, 200);
    assert.equal(await served.text(), "<p>frame</p>");
    assert.deepEqual(directives(served.headers.get("content-security-policy") ?? "").get("connect-src"), ["'none'"]);
  } finally {
    close();
  }
});

// Each playground harness's stand-in, beside the lib/check.ts it replaces.
const STAND_INS = [
  ["sdk-check.ts", "packages/sdk"],
  ["ai-sdk-check.ts", "verify/vercel-ai-sdk"],
  ["openai-agents-check.ts", "verify/openai-agents-sdk"],
  ["langchain-check.ts", "verify/langchain"],
] as const;

test("every playground harness has a stand-in, and each is listed here", () => {
  assert.deepEqual(
    [...PLAYGROUND_HARNESSES].map(([dir, harness]) => [
      relative(join(app, "src", "playground", "shims"), harness.checkShim),
      dir,
    ]),
    STAND_INS.map(([shim, dir]) => [shim, dir]),
  );
});

for (const [shim, harness] of STAND_INS) {
  test(`the stand-in for ${harness}'s lib/check.ts exports what the real module exports`, async () => {
    const exportsOf = async (file: string) => {
      const result = await build({ entryPoints: [file], bundle: false, write: false, metafile: true, format: "esm" });
      return Object.values(result.metafile.outputs)
        .flatMap((output) => output.exports)
        .sort();
    };
    assert.deepEqual(
      await exportsOf(join(app, "src", "playground", "shims", shim)),
      await exportsOf(join(repoRoot, harness, "examples", "lib", "check.ts")),
    );
  });
}

test("the stand-in reports runs under the model id the Node transcripts record", () => {
  const stand = readFileSync(join(app, "src", "playground", "shims", "sdk-check.ts"), "utf8");
  const node = readFileSync(join(repoRoot, "packages", "sdk", "examples", "lib", "transcript.ts"), "utf8");
  const id = (text: string) => text.match(/SCRIPTED_MODEL_ID = "([^"]+)"/)?.[1];
  assert.ok(id(node));
  assert.equal(id(stand), id(node));
});

test("an example bundles with no Node built-in and with the SDK version its caption shows", async () => {
  const example = { path: "packages/sdk/examples/05-order-status-tool.ts", harness: "packages/sdk" };
  const analysis = await analyseExample(repoRoot, example);
  assert.deepEqual(analysis.nodeImports, []);
  assert.equal(analysis.resolvedVersion, sdkVersion);
});

/** The version a harness's package.json pins for `name`, which the listing's caption shows. */
const pinnedVersion = (harness: string, name: string) =>
  (
    JSON.parse(readFileSync(join(repoRoot, harness, "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    }
  ).dependencies[name];

// One example of each third-party harness, bundled with the browser export condition from the harness's own
// node_modules: no Node built-in survives, and the main package is the version the harness pins.
for (const [path, harness] of [
  ["verify/vercel-ai-sdk/examples/02-tool-loop.ts", "verify/vercel-ai-sdk"],
  ["verify/openai-agents-sdk/examples/02-function-tool.ts", "verify/openai-agents-sdk"],
  ["verify/langchain/examples/05-thread-memory.ts", "verify/langchain"],
] as const) {
  test(`${path} bundles with no Node built-in and with the version ${harness} pins`, async () => {
    const analysis = await analyseExample(repoRoot, { path, harness });
    assert.deepEqual(analysis.nodeImports, []);
    const main = PLAYGROUND_HARNESSES.get(harness)?.mainPackage ?? "";
    assert.equal(analysis.resolvedVersion, pinnedVersion(harness, main));
  }, 60_000);
}

test("an example that needs a Node built-in is found out", async () => {
  const example = { path: "packages/sdk/examples/11-charge-crash-resume.ts", harness: "packages/sdk" };
  const analysis = await analyseExample(repoRoot, example);
  assert.ok(analysis.nodeImports.includes("node:http"), analysis.nodeImports.join(", "));
});

test("a bundle that keeps a node: import is never written", async () => {
  const fixture = fromRepo(join(app, "test", "fixtures", "playground", "needs-node.ts"));
  await assert.rejects(
    bundleHarness(repoRoot, "packages/sdk", [fixture], join(work, "needs-node")),
    /still imports node:fs/,
  );
});

test("each replay-only example is a listed playground example that bundles, so only its reason keeps it out", async () => {
  const listed = new Map(playgroundSources(loadBook()).map((source) => [source.path, source]));
  for (const [path, reason] of REPLAY_ONLY) {
    const source = listed.get(path);
    assert.ok(source, `${path} is not a playground listing`);
    assert.ok(reason.length > 0);
    assert.deepEqual((await analyseExample(repoRoot, source)).nodeImports, [], `${path} already fails to bundle`);
  }
}, 60_000);

test("a bundle of another version than the caption shows is a mismatch", () => {
  assert.equal(pinMismatch(`@buildanagent/sdk@${sdkVersion}`, "@buildanagent/sdk", sdkVersion), undefined);
  assert.match(pinMismatch("@buildanagent/sdk@0.0.1", "@buildanagent/sdk", sdkVersion) ?? "", /caption shows/);
  assert.match(pinMismatch("ai@7.0.173", "@buildanagent/sdk", sdkVersion) ?? "", /another package/);
  assert.match(pinMismatch("ai@7.0.173", "@buildanagent/sdk", undefined) ?? "", /another package/);
  assert.equal(pinMismatch("@buildanagent/sdk@0.0.1", "@buildanagent/sdk", undefined), undefined);
});

test("the build fails when a listing's caption shows another version than the bundle runs", async () => {
  const path = "packages/sdk/examples/05-order-status-tool.ts";
  const source = { path, harness: "packages/sdk", pin: "@buildanagent/sdk@0.0.1" };
  const book = { inputs: { repoRoot }, index: { blocks: new Map([["listing", { source }]]) } } as unknown as Book;
  await assert.rejects(buildPlayground(book, join(work, "pinned")), /caption shows @buildanagent\/sdk@0\.0\.1/);
});

test("the build fails when a third-party listing's caption shows another version than the bundle runs", async () => {
  const path = "verify/vercel-ai-sdk/examples/01-generate-text.ts";
  const source = { path, harness: "verify/vercel-ai-sdk", pin: "ai@7.0.0" };
  const book = { inputs: { repoRoot }, index: { blocks: new Map([["listing", { source }]]) } } as unknown as Book;
  await assert.rejects(
    buildPlayground(book, join(work, "pinned-ai")),
    new RegExp(
      `bundled ai@${pinnedVersion("verify/vercel-ai-sdk", "ai")}, but the listing's caption shows ai@7\\.0\\.0`,
    ),
  );
}, 60_000);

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

test("the worker leaves to the browser exactly the folders the offline list leaves out", () => {
  assert.deepEqual(
    PASSED_THROUGH,
    [...EXCLUDED_FOLDERS.keys()].map((folder) => `/${folder}`),
  );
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
