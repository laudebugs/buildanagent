// The playground runner's build and its headers (book plan BK25). The browser run itself, every example in a
// sandboxed frame under the real headers, is scripts/playground-check.mjs.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Metafile } from "esbuild";
import ts from "typescript-api";
import { afterAll, test } from "vitest";
import { directives, headersFor, parseHeaders } from "../scripts/lib/headers.mjs";
import { serveBook } from "../scripts/lib/offline-site.mjs";
import { EXCLUDED_FOLDERS, isExcluded, listFiles } from "../scripts/offline-build.mjs";
import { checkName, previewHeaders } from "../scripts/stage-dist.mjs";
import { type Book, loadBook } from "../src/book/load.js";
import { PASSED_THROUGH } from "../src/offline/worker.js";
import {
  analyseAll,
  buildPlayground,
  failureOf,
  mapLimited,
  playgroundSources,
  REPLAY_ONLY,
} from "../src/playground/build.js";
import {
  analyseExample,
  bundleHarness,
  MixedPackageError,
  PLAYGROUND_HARNESSES,
  pinMismatch,
  resolvedVersionOf,
} from "../src/playground/bundle.js";
import { connectSources, MODEL_HOSTING } from "../src/playground/local-model/hosting.js";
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

test("every other page and file keeps the book's policy, which lets a page frame the runner and connect to itself", () => {
  // /playground/frame.html only redirects to FRAME_URL; it is listed to pin that a stray path fails closed.
  const paths = ["/", "/talking-to-a-model/", "/playground/frame.html", "/playground/packages-sdk/01.ABC.js"];
  for (const path of paths) {
    const policy = policyAt(path);
    assert.deepEqual(policy.get("frame-src"), ["'self'"], path);
    assert.deepEqual(policy.get("frame-ancestors"), ["'none'"], path);
    assert.deepEqual(policy.get("connect-src"), ["'self'"], path);
    assert.deepEqual(policy.get("worker-src"), ["'self'"], path);
  }
});

test("the engine worker gets a policy of its own, which alone reaches the local model's hosts", () => {
  const served = headersFor(rules, "/playground/local-model/engine.ABC.js");
  // One policy, not the book's joined to it: a joined pair would have to satisfy both, and the book's blocks the hosts.
  assert.equal(served.get("content-security-policy")?.match(/default-src/g)?.length, 1);
  assert.equal(served.get("access-control-allow-origin"), "*");
  const policy = policyAt("/playground/local-model/engine.ABC.js");
  assert.deepEqual(policy.get("connect-src"), ["'self'", ...connectSources(MODEL_HOSTING)]);
  assert.deepEqual(policy.get("script-src"), ["'self'", "'wasm-unsafe-eval'"]);
  assert.deepEqual(policy.get("default-src"), ["'none'"]);
  // WebLLM starts no worker of its own. A worker is checked against worker-src, then child-src, then script-src, never
  // default-src, so worker-src 'none' blocks a nested one; a worker's policy ignores frame-ancestors, so it is left out.
  assert.deepEqual(policy.get("worker-src"), ["'none'"]);
  assert.equal(policy.has("frame-ancestors"), false);
  // Exactly one /* rule, which stage-dist.mjs needs to add a preview's noindex header.
  assert.equal(rules.filter((rule) => rule.pattern === "/*").length, 1);
});

test("connect-src names exactly the weights' host, every host under hf.co and the libraries' host", () => {
  assert.deepEqual(connectSources(MODEL_HOSTING), [
    "https://huggingface.co",
    "https://*.hf.co",
    "https://raw.githubusercontent.com",
  ]);
  // Each source is an https origin, or a wildcard for the hosts under one domain, never a path or a bare scheme.
  for (const source of connectSources(MODEL_HOSTING)) {
    const host = source.replace(/^https:\/\/\*\./, "https://");
    assert.equal(new URL(host).origin, host, source);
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

test("the frame is served without .html, as the Worker's auto-trailing-slash serves it, under its policy", async () => {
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
  ["google-adk-check.ts", "verify/google-adk"],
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

/** A node's tokens as text, without comments, with string literals in one quoting and trailing commas dropped. */
function tokensOf(node: ts.Node, file: ts.SourceFile): string {
  const tokens: { kind: ts.SyntaxKind; text: string }[] = [];
  const walk = (child: ts.Node) => {
    if (ts.isJSDoc(child)) return;
    if (child.getChildCount(file) > 0) {
      for (const inner of child.getChildren(file)) walk(inner);
    } else if (child.kind !== ts.SyntaxKind.EndOfFileToken) {
      const text = ts.isStringLiteral(child) ? JSON.stringify(child.text) : child.getText(file);
      tokens.push({ kind: child.kind, text });
    }
  };
  walk(node);
  const closers = [ts.SyntaxKind.CloseParenToken, ts.SyntaxKind.CloseBracketToken, ts.SyntaxKind.CloseBraceToken];
  return tokens
    .filter(
      (token, i) =>
        token.kind !== ts.SyntaxKind.CommaToken || !closers.includes(tokens[i + 1]?.kind ?? ts.SyntaxKind.Unknown),
    )
    .map((token) => token.text)
    .join(" ");
}

/**
 * The tokens of each top-level declaration in `text` named in `names`, so that a reflowed literal, a change of quotes
 * or a comment does not count as a change, and a changed token does.
 */
function declarationsOf(text: string, names: readonly string[]): Map<string, string> {
  const file = ts.createSourceFile("module.ts", text, ts.ScriptTarget.Latest, true);
  const found = new Map<string, string>();
  for (const statement of file.statements) {
    const declared =
      ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isTypeAliasDeclaration(statement)
        ? statement.name?.text
        : ts.isVariableStatement(statement)
          ? statement.declarationList.declarations.map((d) => (ts.isIdentifier(d.name) ? d.name.text : "")).join()
          : undefined;
    if (declared !== undefined && names.includes(declared)) found.set(declared, tokensOf(statement, file));
  }
  return found;
}

const readRepo = (path: string) => readFileSync(join(repoRoot, path), "utf8");
const readShim = (name: string) => readFileSync(join(app, "src", "playground", "shims", name), "utf8");
// The line of frame-check.ts's check() that reports to the frame, which only the browser has, the two lines of
// ai-sdk-check.ts's scripted() that hand a local run to the frame's model, where the Node module hands a live run on,
// and the line of google-adk-check.ts's ScriptedLlm that swaps its script for the frame's model.
const withoutSink = (text: string) =>
  text
    .replace(/^.*globalThis\.__manualPlayground.*\n/m, "")
    .replace(/^.*const local = frameModel\(\);\n.*if \(local !== undefined\) return.*\n/m, "")
    .replace(/^.*this\.script = localScript\(script\);\n/m, "");
// The AI SDK's scripted() hands a live run to a real provider, and its default usage is marked as a placeholder for
// the transcript recorder; the browser has neither.
const withoutLive = (text: string) =>
  text.replace(/^.*if \(live\) return.*\n/m, "").replace(/= placeholder\((\{[\s\S]*?\n\})\);/, "= $1;");

// Code each stand-in copies from the Node module it replaces, by name: the copies must not drift from their source.
const COPIES = [
  ["frame-check.ts", "packages/sdk/examples/lib/check.ts", ["check"]],
  ["frame-check.ts", "verify/vercel-ai-sdk/examples/lib/check.ts", ["check"]],
  ["frame-check.ts", "verify/openai-agents-sdk/examples/lib/check.ts", ["check"]],
  ["frame-check.ts", "verify/langchain/examples/lib/check.ts", ["check"]],
  [
    "ai-sdk-check.ts",
    "verify/vercel-ai-sdk/examples/lib/check.ts",
    ["defaultUsage", "content", "scripted", "systemText", "toolNames"],
  ],
  ["openai-agents-check.ts", "verify/openai-agents-sdk/examples/lib/check.ts", ["runner", "onBadReply"]],
  ["langchain-check.ts", "verify/langchain/examples/lib/check.ts", ["kind", "text"]],
  ["frame-check.ts", "verify/google-adk/examples/lib/check.ts", ["check"]],
  [
    "google-adk-check.ts",
    "verify/google-adk/examples/lib/check.ts",
    [
      "Script",
      "ScriptedLlm",
      "seq",
      "callTool",
      "say",
      "lastParts",
      "afterTool",
      "offered",
      "userText",
      "turn",
      "texts",
      "calls",
      "responses",
    ],
  ],
] as const;

for (const [shim, node, names] of COPIES) {
  test(`${shim} copies ${names.join(", ")} from ${node} unchanged`, () => {
    const copied = declarationsOf(withoutSink(readShim(shim)), names);
    const original = declarationsOf(withoutLive(readRepo(node)), names);
    for (const name of names) {
      assert.ok(original.has(name), `${node} has no ${name}`);
      assert.equal(copied.get(name), original.get(name), `${shim}'s ${name}`);
    }
  });
}

// local-frame.ts's check() is not a copy, since it skips a marked check in a local run, but it takes the same
// arguments, so an example's `{ script: true }` type-checks against the stand-ins as it does in Node.
// Node's check() ignores its mark and names the parameter `_mark`; the stand-in reads it as `mark`.
const NODE_MARK = "_mark";
const LOCAL_MARK = "mark";

test("local-frame.ts's check() takes the arguments every harness's check() takes", () => {
  // Each parameter as [name, optional, type], from `export function check(...): asserts cond {`.
  const parameters = (text: string) =>
    text
      .match(/^export function check\((.*)\): asserts cond \{$/m)?.[1]
      ?.split(/, (?=\w+\??:)/)
      .map((parameter) => {
        const [, name, optional, type] = parameter.match(/^(\w+)(\??): (.+)$/) ?? [];
        return [name === NODE_MARK ? LOCAL_MARK : name, optional === "?", type];
      });
  const node = parameters(readRepo("packages/sdk/examples/lib/check.ts"));
  const renamed = `if a file renamed the mark parameter, update NODE_MARK and LOCAL_MARK (${NODE_MARK}, ${LOCAL_MARK})`;
  assert.deepEqual(
    node,
    [
      ["cond", false, "unknown"],
      ["msg", false, "string"],
      [LOCAL_MARK, true, "{ script: boolean }"],
    ],
    `the Node check()'s parameters changed; ${renamed}`,
  );
  assert.deepEqual(parameters(readShim("local-frame.ts")), node, `local-frame.ts's check() differs; ${renamed}`);
});

test("the picker's LOCAL_HARNESSES names every harness the playground bundles", () => {
  const source = readFileSync(join(app, "src", "scripts", "playground-model.ts"), "utf8");
  const list = /LOCAL_HARNESSES[^=]*= new Set\(\[([^\]]*)\]/.exec(source)?.[1] ?? "";
  const named = [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1]).sort();
  assert.deepEqual(named, [...PLAYGROUND_HARNESSES.keys()].sort());
});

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
  ["verify/google-adk/examples/01-function-tool.ts", "verify/google-adk"],
] as const) {
  test(`${path} bundles with no Node built-in and with the version ${harness} pins`, async () => {
    const analysis = await analyseExample(repoRoot, { path, harness });
    assert.deepEqual(analysis.nodeImports, []);
    const main = PLAYGROUND_HARNESSES.get(harness)?.mainPackage ?? "";
    assert.equal(analysis.resolvedVersion, pinnedVersion(harness, main));
  });
}

test("an example that fails to bundle is skipped with esbuild's first error, which names the cause", async () => {
  // Google ADK's A2A example imports server helpers that only ADK's Node entry exports.
  const example = { path: "verify/google-adk/examples/09-a2a-delegation.ts", harness: "verify/google-adk" };
  const error = await analyseExample(repoRoot, example).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  assert.match(failureOf(error), /^No matching export in ".*index_web\.js" for import "/);
  assert.equal(failureOf(new Error("plain")), "plain");
  assert.equal(failureOf("text"), "text");
});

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

test("each replay-only example is a listed example that bundles, so only its reason keeps it out", async () => {
  const listed = new Map(playgroundSources(loadBook()).map((source) => [source.path, source]));
  for (const [path, reason] of REPLAY_ONLY) {
    const source = listed.get(path);
    assert.ok(source, `${path} is not a playground listing`);
    assert.ok(reason.length > 0);
    assert.deepEqual((await analyseExample(repoRoot, source)).nodeImports, [], `${path} already fails to bundle`);
  }
  // loadBook() alone takes about 5 seconds, which Vitest's default of 5 seconds does not cover.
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
});

test("a bundle that holds its main package from two folders fails, so no copy escapes the pin check", () => {
  const metafileOf = (...inputs: string[]) =>
    ({ inputs: Object.fromEntries(inputs.map((input) => [input, {}])), outputs: {} }) as unknown as Metafile;
  const harnessCopy = "verify/vercel-ai-sdk/node_modules/ai/dist/index.mjs";
  assert.equal(resolvedVersionOf(repoRoot, "ai", metafileOf(harnessCopy)), pinnedVersion("verify/vercel-ai-sdk", "ai"));
  assert.throws(
    () => resolvedVersionOf(repoRoot, "ai", metafileOf(harnessCopy, "apps/manual/node_modules/ai/dist/index.mjs")),
    (error) =>
      error instanceof MixedPackageError &&
      /ai from more than one folder: apps\/manual\/node_modules\/ai, verify\/vercel-ai-sdk\/node_modules\/ai/.test(
        error.message,
      ),
  );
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

test("declarationsOf ignores layout, quotes and comments, and sees a changed token", () => {
  const original = "function f(a: number) {\n  return g(a, 'x', [1, 2]); // note\n}\n";
  const reflowed = 'function f(a: number) {\n  return g(\n    a,\n    "x",\n    [1, 2,],\n  );\n}\n';
  const changed = 'function f(a: number) {\n  return g(a, "y", [1, 2]);\n}\n';
  assert.equal(declarationsOf(original, ["f"]).get("f"), declarationsOf(reflowed, ["f"]).get("f"));
  assert.notEqual(declarationsOf(original, ["f"]).get("f"), declarationsOf(changed, ["f"]).get("f"));
});

test("mapLimited returns results in order and starts no item after the first rejection", async () => {
  // One deferred promise per item sets the order in which the items finish, with no timers.
  const deferred = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
  const gates = [deferred<number>(), deferred<number>(), deferred<number>()];
  const ordered = mapLimited([0, 1, 2], 2, (n) => (gates[n] as ReturnType<typeof deferred<number>>).promise);
  // The second item finishes first, then the first, and only then does the third start and finish.
  (gates[1] as ReturnType<typeof deferred<number>>).resolve(2);
  (gates[0] as ReturnType<typeof deferred<number>>).resolve(6);
  (gates[2] as ReturnType<typeof deferred<number>>).resolve(4);
  assert.deepEqual(await ordered, [6, 2, 4]);

  const started: number[] = [];
  const items = [0, 1, 2, 3, 4, 5].map(() => deferred<void>());
  const failing = mapLimited([0, 1, 2, 3, 4, 5], 2, (n) => {
    started.push(n);
    return (items[n] as ReturnType<typeof deferred<void>>).promise;
  });
  const settled = assert.rejects(failing, /boom/);
  // Item 0 finishes, so item 2 starts; item 1 then fails, and no worker takes item 3 or later.
  (items[0] as ReturnType<typeof deferred<void>>).resolve();
  await new Promise((done) => setImmediate(done));
  (items[1] as ReturnType<typeof deferred<void>>).reject(new Error("boom"));
  (items[2] as ReturnType<typeof deferred<void>>).resolve();
  await settled;
  assert.deepEqual(started, [0, 1, 2]);
});

test("analyseAll throws the first MixedPackageError in the sources' order, whichever analysis ends first", async () => {
  const sources = ["lib.ts", "01-a.ts", "02-b.ts", "03-c.ts"].map((path) => ({ path: `examples/${path}` }));
  const analysed: string[] = [];
  const finished: string[] = [];
  const analyse = async (source: { path: string }) => {
    analysed.push(source.path);
    try {
      return await run(source);
    } finally {
      finished.push(source.path);
    }
  };
  const run = async (source: { path: string }) => {
    // The later source fails first.
    await new Promise((done) => setTimeout(done, source.path.endsWith("02-b.ts") ? 20 : 1));
    if (source.path.endsWith("02-b.ts") || source.path.endsWith("03-c.ts")) {
      throw new MixedPackageError(`mixed in ${source.path}`);
    }
    return {} as never;
  };
  await assert.rejects(analyseAll(sources, analyse), /^Error: examples\/02-b\.ts: mixed in examples\/02-b\.ts$/);
  assert.deepEqual([...finished].sort(), [...analysed].sort());
  assert.ok(analysed.includes("examples/03-c.ts"));
});
