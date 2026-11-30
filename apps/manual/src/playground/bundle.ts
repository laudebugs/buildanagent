// The playground's bundler (book plan BK25). It turns one example file of a harness into a single ES module that runs
// in the browser, in the playground's sandboxed frame. The example runs whole, because a listing shows only a region
// of it. Three resolution rules make that work:
//
// - each of our packages, `@buildanagent/<name>`, resolves to its `src/` through its `source` export condition. The
//   condition cannot apply to every package, because some third-party packages declare `source` files they do not
//   publish;
// - the module an example imports for its model and its checks, its harness's `lib/check`, resolves to the harness's
//   browser stand-in in `shims/`;
// - a harness's testing module, when it has a stand-in, resolves to it from every file but the stand-in itself, which
//   re-exports the real module;
// - the gateway's offline test setup, a Node-side guard that blocks real requests, resolves to an empty module. In
//   the browser the frame's own content security policy blocks every request instead.
//
// Node built-ins stay external. A bundle that still imports one is not runnable in a browser, so it is never written:
// the caller lists it as skipped, with the imports that kept it out.
import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { build, type Metafile, type Plugin } from "esbuild";

/** One example to bundle: its path from the repository root, and the harness it sits in. */
export interface ExampleSource {
  readonly path: string;
  readonly harness: string;
}

/** What bundling one example produced. */
export interface BundledExample {
  /** The `node:` modules the bundle still imports; a runnable bundle has none. */
  readonly nodeImports: readonly string[];
  /** The version of `mainPackage` the bundle was built from, or undefined when the example does not import it. */
  readonly resolvedVersion: string | undefined;
}

/** A harness the playground can bundle: its main package and the browser stand-in for its `lib/check`. */
export interface PlaygroundHarness {
  readonly mainPackage: string;
  readonly checkShim: string;
  /** A stand-in for the harness's testing module, when a local model replaces a class in it. */
  readonly testingShim?: { readonly module: string; readonly file: string };
}

const SHIMS = resolve(import.meta.dirname, "shims");

/** The harnesses the playground runs, by their directory from the repository root. */
export const PLAYGROUND_HARNESSES: ReadonlyMap<string, PlaygroundHarness> = new Map([
  ["packages/sdk", { mainPackage: "@buildanagent/sdk", checkShim: join(SHIMS, "sdk-check.ts") }],
  ["verify/vercel-ai-sdk", { mainPackage: "ai", checkShim: join(SHIMS, "ai-sdk-check.ts") }],
  [
    "verify/openai-agents-sdk",
    {
      mainPackage: "@openai/agents",
      checkShim: join(SHIMS, "openai-agents-check.ts"),
      testingShim: { module: "@openai/agents/testing", file: join(SHIMS, "openai-agents-testing.ts") },
    },
  ],
  ["verify/langchain", { mainPackage: "langchain", checkShim: join(SHIMS, "langchain-check.ts") }],
  ["verify/google-adk", { mainPackage: "@google/adk", checkShim: join(SHIMS, "google-adk-check.ts") }],
]);

const EMPTY_MODULE = "export {};\n";
const TEST_SETUP = "@buildanagent/gateway/testing/setup";

/** The directory of one of our packages, `packages/<name>` for `@buildanagent/<name>`, if it exists. */
function workspaceDir(repoRoot: string, name: string): string | undefined {
  const dir = join(repoRoot, "packages", name.slice("@buildanagent/".length));
  return existsSync(join(dir, "package.json")) ? dir : undefined;
}

interface PackageManifest {
  readonly name?: string;
  readonly version?: string;
  readonly exports?: Record<string, string | Record<string, string>>;
}

const readManifest = (dir: string): PackageManifest =>
  JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as PackageManifest;

/** The file an `exports` entry names for the `source` condition, or its default when it has none. */
function sourceEntry(manifest: PackageManifest, subpath: string): string | undefined {
  const entry = manifest.exports?.[subpath];
  if (entry === undefined) return undefined;
  if (typeof entry === "string") return entry;
  return entry.source ?? entry.import ?? entry.default;
}

/** `text` with every character a regular expression treats as special escaped, so it matches only itself. */
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** The resolution rules described at the top of this file. */
function playgroundResolver(repoRoot: string, harnessDir: string, harness: PlaygroundHarness): Plugin {
  const checkModule = join(repoRoot, harnessDir, "examples", "lib", "check");
  return {
    name: "manual-playground",
    setup(b) {
      b.onResolve({ filter: /^@buildanagent\/gateway\/testing\/setup$/ }, () => ({
        path: TEST_SETUP,
        namespace: "manual-playground-empty",
      }));
      b.onLoad({ filter: /.*/, namespace: "manual-playground-empty" }, () => ({
        contents: EMPTY_MODULE,
        loader: "js",
      }));
      b.onResolve({ filter: /^@buildanagent\// }, (args) => {
        const [scope, name, ...rest] = args.path.split("/");
        const dir = workspaceDir(repoRoot, `${scope}/${name}`);
        if (dir === undefined) return undefined;
        const subpath = rest.length === 0 ? "." : `./${rest.join("/")}`;
        const target = sourceEntry(readManifest(dir), subpath);
        if (target === undefined) return { errors: [{ text: `${args.path} is not an export of ${scope}/${name}` }] };
        return { path: resolve(dir, target) };
      });
      if (harness.testingShim !== undefined) {
        const { module, file } = harness.testingShim;
        // The stand-in's own import of the module resolves as usual; esbuild names it by the path returned below.
        b.onResolve({ filter: new RegExp(`^${escapeRegExp(module)}$`) }, (args) =>
          args.importer === file ? undefined : { path: file },
        );
      }
      // This harness's `lib/check`, from an example or from a helper beside it; any other `check` resolves as usual.
      b.onResolve({ filter: /(^|\/)check(\.js|\.ts)?$/ }, (args) => {
        if (!args.path.startsWith(".")) return undefined;
        const target = resolve(args.resolveDir, args.path).replace(/\.(js|ts)$/, "");
        return target === checkModule ? { path: harness.checkShim } : undefined;
      });
    },
  };
}

/**
 * The folders that `name`'s code in a bundle came from: its workspace package's `src/`, or each installed copy's
 * package folder.
 */
function packageRootsOf(repoRoot: string, name: string, inputs: readonly string[]): string[] {
  const roots = new Set<string>();
  const workspace = workspaceDir(repoRoot, name);
  if (workspace !== undefined && inputs.some((input) => input.startsWith(`${join(workspace, "src")}/`))) {
    roots.add(workspace);
  }
  const marker = `/node_modules/${name}/`;
  for (const input of inputs) {
    const at = input.indexOf(marker);
    if (at >= 0) roots.add(input.slice(0, at + marker.length - 1));
  }
  return [...roots].sort();
}

/** A bundle that holds its harness's main package from more than one folder, which fails the build. */
export class MixedPackageError extends Error {
  override readonly name = "MixedPackageError";
}

/**
 * The version of `name` that the bundle's inputs came from: a workspace package's own, or the installed one's. Throws
 * when the inputs hold `name` from more than one folder. A stand-in resolves its bare imports from its own folder
 * upward before the harness's, so an example and a stand-in can pull in two copies. The bundle would then run two
 * versions, and checking one against the caption would say nothing of the other.
 */
export function resolvedVersionOf(repoRoot: string, name: string, metafile: Metafile): string | undefined {
  const inputs = Object.keys(metafile.inputs).map((input) => resolve(repoRoot, input));
  const roots = packageRootsOf(repoRoot, name, inputs);
  if (roots.length > 1) {
    const listed = roots.map((root) => relative(repoRoot, root)).join(", ");
    throw new MixedPackageError(`the bundle holds ${name} from more than one folder: ${listed}`);
  }
  const [root] = roots;
  return root === undefined ? undefined : readManifest(root).version;
}

/**
 * The esbuild options every playground build shares. `extraPlugins` run before the playground's own resolver, so a
 * caller can resolve an import differently, as the tool-calling spike does to swap in a local model.
 */
export function buildOptions(
  repoRoot: string,
  harnessDir: string,
  harness: PlaygroundHarness,
  extraPlugins: readonly Plugin[] = [],
) {
  return {
    absWorkingDir: repoRoot,
    bundle: true,
    write: false as const,
    format: "esm" as const,
    platform: "browser" as const,
    target: "es2022",
    minify: true,
    legalComments: "none" as const,
    external: ["node:*"],
    metafile: true as const,
    logLevel: "silent" as const,
    // Packages an example imports, such as zod, resolve from its harness, at the versions the harness pins.
    nodePaths: [join(repoRoot, harnessDir, "node_modules")],
    plugins: [...extraPlugins, playgroundResolver(repoRoot, harnessDir, harness)],
  };
}

/** The playground's entry for a harness directory; throws for a harness the playground cannot bundle. */
export function harnessOf(harnessDir: string): PlaygroundHarness {
  const harness = PLAYGROUND_HARNESSES.get(harnessDir);
  if (harness === undefined) throw new Error(`the playground cannot bundle examples of ${harnessDir}`);
  return harness;
}

/** The `node:` modules an output imports, directly or through the chunks it imports. */
function nodeImportsOf(metafile: Metafile, output: string, seen = new Set<string>()): string[] {
  if (seen.has(output)) return [];
  seen.add(output);
  const found: string[] = [];
  for (const item of metafile.outputs[output]?.imports ?? []) {
    if (item.path.startsWith("node:")) found.push(item.path);
    else if (item.path in metafile.outputs) found.push(...nodeImportsOf(metafile, item.path, seen));
  }
  return [...new Set(found)].sort();
}

/**
 * Bundles one example on its own, to learn whether it can run in a browser. Throws on a build error; a surviving
 * `node:` import is reported, not thrown.
 */
export async function analyseExample(repoRoot: string, example: ExampleSource): Promise<BundledExample> {
  const harness = harnessOf(example.harness);
  const result = await build({
    ...buildOptions(repoRoot, example.harness, harness),
    entryPoints: [join(repoRoot, example.path)],
    outfile: join(repoRoot, ".playground-analysis.js"),
  });
  const [output] = Object.keys(result.metafile.outputs);
  if (output === undefined) throw new Error(`esbuild wrote no output for ${example.path}`);
  return {
    nodeImports: nodeImportsOf(result.metafile, output),
    resolvedVersion: resolvedVersionOf(repoRoot, harness.mainPackage, result.metafile),
  };
}

/** The files one harness's bundles are written as, and the bundle each example runs from. */
export interface HarnessBundles {
  /** Every output, each with its absolute path under `outdir` and its text. */
  readonly files: readonly { readonly path: string; readonly text: string }[];
  /** Each example's entry file, by the example's path from the repository root. */
  readonly entries: ReadonlyMap<string, string>;
}

/**
 * Bundles a harness's runnable examples together into `outdir`: one small entry file each, and the code they share,
 * such as our SDK and zod, in chunks under `shared/`, so a reader who runs two examples downloads the SDK once.
 */
export async function bundleHarness(
  repoRoot: string,
  harnessDir: string,
  paths: readonly string[],
  outdir: string,
): Promise<HarnessBundles> {
  const harness = harnessOf(harnessDir);
  const result = await build({
    ...buildOptions(repoRoot, harnessDir, harness),
    entryPoints: paths.map((path) => join(repoRoot, path)),
    outdir,
    splitting: true,
    entryNames: "[name].[hash]",
    chunkNames: "shared/[name].[hash]",
  });
  const entries = new Map<string, string>();
  for (const [output, meta] of Object.entries(result.metafile.outputs)) {
    if (meta.entryPoint === undefined) continue;
    const leftover = nodeImportsOf(result.metafile, output);
    if (leftover.length > 0) throw new Error(`${meta.entryPoint} still imports ${leftover.join(", ")} when bundled`);
    entries.set(meta.entryPoint, resolve(repoRoot, output));
  }
  return { files: result.outputFiles.map((file) => ({ path: file.path, text: file.text })), entries };
}

/**
 * Why a bundle's version differs from the listing's pin, `name@version`, or undefined when it agrees. A pin of another
 * package is always a mismatch; an example that does not import the main package is not checked.
 */
export function pinMismatch(pin: string, mainPackage: string, resolvedVersion: string | undefined): string | undefined {
  if (!pin.startsWith(`${mainPackage}@`)) return `the pin ${pin} names another package than ${mainPackage}`;
  // An example that never imports the main package, such as one that calls only the gateway, has no version to check.
  if (resolvedVersion === undefined) return undefined;
  const expected = pin.slice(pin.lastIndexOf("@") + 1);
  return resolvedVersion === expected
    ? undefined
    : `bundled ${mainPackage}@${resolvedVersion}, but the listing's caption shows ${pin}`;
}
