// Builds the T81a spike into a directory outside the book's dist/: the harness page, its script with both runtimes,
// and one standalone bundle per listing. The listings are the playground's own (src/playground/build.ts): every
// example a listing of packages/sdk shows that is a program, bundles for the browser, and offers the model tools in its
// recorded transcript. Each bundle is built the way the playground builds it, with one more esbuild plugin first: an
// example's `lib/check`, `@buildanagent/sdk` and `@buildanagent/sdk/testing` resolve to the spike's stand-ins in
// example-shims/, which point it at the run's local model and watch its loops. A bundle stands alone, without shared
// chunks, so importing it again evaluates every module again and no state leaks from one run into the next.
//
// Usage: tsx spikes/tool-calling/build.ts <out directory>
// Writes <out>/index.html, <out>/harness.js, <out>/listings/<name>.js and <out>/build.json.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { build, type Plugin } from "esbuild";
import { loadBook } from "../../src/book/load.js";
import { transcriptPathOf } from "../../src/book/transcripts.js";
import { playgroundSources } from "../../src/playground/build.js";
import { analyseExample, harnessOf, playgroundBuildOptions } from "../../src/playground/bundle.js";

const HARNESS = "packages/sdk";
const SPIKE = import.meta.dirname;
const SHIMS = join(SPIKE, "example-shims");
const EXAMPLE_NAME = /^\d+-[^/]*\.ts$/;

/** The spike's resolution rules for code under the harness's examples/ directory; see the header. */
function spikeResolver(repoRoot: string): Plugin {
  const examples = join(repoRoot, HARNESS, "examples");
  const checkModule = join(examples, "lib", "check");
  const fromExample = (importer: string) => importer.startsWith(`${examples}/`);
  return {
    name: "tool-calling-spike",
    setup(b) {
      b.onResolve({ filter: /^@buildanagent\/sdk$/ }, (args) =>
        fromExample(args.importer) ? { path: join(SHIMS, "sdk.ts") } : undefined,
      );
      b.onResolve({ filter: /^@buildanagent\/sdk\/testing$/ }, (args) =>
        fromExample(args.importer) ? { path: join(SHIMS, "testing.ts") } : undefined,
      );
      b.onResolve({ filter: /(^|\/)check(\.js|\.ts)?$/ }, (args) => {
        if (!args.path.startsWith(".")) return undefined;
        const target = resolve(args.resolveDir, args.path).replace(/\.(js|ts)$/, "");
        return target === checkModule ? { path: join(SHIMS, "check.ts") } : undefined;
      });
    },
  };
}

interface Transcript {
  readonly events: readonly { readonly kind: string; readonly tools?: readonly string[] }[];
}

/** Whether the example's recorded transcript offers the model a tool in any request. */
function offersTools(repoRoot: string, path: string): boolean {
  const transcript = join(repoRoot, transcriptPathOf(HARNESS, path));
  if (!existsSync(transcript)) return false;
  const { events } = JSON.parse(readFileSync(transcript, "utf8")) as Transcript;
  return events.some((event) => event.kind === "request" && (event.tools ?? []).length > 0);
}

/** The listings the spike runs, and the playground listings it leaves out, with the reason. */
async function listingsOf(repoRoot: string) {
  const runnable: string[] = [];
  const left: Record<string, string> = {};
  for (const source of playgroundSources(loadBook())) {
    if (source.harness !== HARNESS || !EXAMPLE_NAME.test(basename(source.path))) continue;
    const analysis = await analyseExample(repoRoot, source);
    if (analysis.nodeImports.length > 0) left[source.path] = `imports ${analysis.nodeImports.join(", ")}`;
    else if (!offersTools(repoRoot, source.path)) left[source.path] = "offers the model no tools";
    else runnable.push(source.path);
  }
  return { runnable, left };
}

const require = createRequire(import.meta.url);

/** The installed version of `name`, as seen from `from`, read from the package.json above its entry file. */
function versionOf(name: string, from = SPIKE): string {
  let dir = dirname(require.resolve(name, { paths: [from] }));
  while (dir !== dirname(dir)) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) {
      const { name: found, version } = JSON.parse(readFileSync(manifest, "utf8")) as { name?: string; version: string };
      if (found === name) return version;
    }
    dir = dirname(dir);
  }
  throw new Error(`no package.json found for ${name}`);
}

const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>T81a tool-calling spike</title>
  </head>
  <body>
    <p>The T81a tool-calling spike runs here. scripts/tool-calling-spike.mjs drives this page.</p>
    <script type="module" src="./harness.js"></script>
  </body>
</html>
`;

async function main() {
  const out = process.argv[2];
  if (out === undefined) throw new Error("usage: tsx spikes/tool-calling/build.ts <out directory>");
  const outdir = resolve(out);
  const repoRoot = resolve(SPIKE, "../../../..");
  rmSync(outdir, { recursive: true, force: true });
  mkdirSync(join(outdir, "listings"), { recursive: true });

  const { runnable, left } = await listingsOf(repoRoot);
  const options = playgroundBuildOptions(repoRoot, HARNESS, harnessOf(HARNESS), [spikeResolver(repoRoot)]);
  await build({
    ...options,
    write: true,
    minify: false,
    entryPoints: runnable.map((path) => join(repoRoot, path)),
    outdir: join(outdir, "listings"),
    entryNames: "[name]",
  });
  await build({
    absWorkingDir: repoRoot,
    entryPoints: [join(SPIKE, "harness.ts")],
    outfile: join(outdir, "harness.js"),
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    logLevel: "warning",
  });
  writeFileSync(join(outdir, "index.html"), PAGE);
  const transformersDir = dirname(require.resolve("@huggingface/transformers", { paths: [SPIKE] }));
  const manifest = {
    builtAt: new Date().toISOString(),
    listings: runnable.map((path) => ({
      path,
      name: basename(path, ".ts"),
      bundle: `listings/${basename(path, ".ts")}.js`,
    })),
    leftOut: left,
    versions: {
      "@mlc-ai/web-llm": versionOf("@mlc-ai/web-llm"),
      "@huggingface/transformers": versionOf("@huggingface/transformers"),
      "onnxruntime-web": versionOf("onnxruntime-web", transformersDir),
      "@buildanagent/sdk": (
        JSON.parse(readFileSync(join(repoRoot, HARNESS, "package.json"), "utf8")) as { version: string }
      ).version,
      esbuild: versionOf("esbuild"),
    },
  };
  writeFileSync(join(outdir, "build.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`tool-calling spike: ${runnable.length} listings built into ${outdir}`);
  for (const [path, reason] of Object.entries(left)) console.log(`  left out ${path}: ${reason}`);
}

await main();
