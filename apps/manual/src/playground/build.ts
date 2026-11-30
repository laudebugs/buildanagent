// Writes the playground's bundles into the built site (book plan BK25): one ES module for each example file that a
// listing of a playground harness shows, under dist/playground/<harness>/, with a content hash in its name, and
// dist/playground/manifest.json, which maps each example's path to its bundle and the pin its listing's caption
// shows. An example whose bundle still imports a Node built-in is listed as skipped, with the imports, and gets no
// bundle. A bundle built from another version of its harness's main package than the caption shows fails the build,
// because the playground must run the version the reader is reading about.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative, sep } from "node:path";
import { build } from "esbuild";
import type { Book } from "../book/load.js";
import { transcriptPathOf } from "../book/transcripts.js";
import {
  analyseExample,
  bundleHarness,
  harnessOf,
  MixedPackageError,
  PLAYGROUND_HARNESSES,
  pinMismatch,
} from "./bundle.js";
import { LOCAL_MODELS } from "./local-model/hosting.js";
import { type ModelDownload, modelDownloads } from "./local-model/model-sizes.js";
import { FRAME_URL } from "./paths.js";
import { type TransferSizes, transferSizes } from "./sizes.js";
import { runtimePack, typesPack } from "./source-pack.js";

/** The manifest's format, raised when a field changes meaning. */
export const PLAYGROUND_FORMAT = 2;

/**
 * One runnable example: its bundle's URL, the pin its listing's caption shows, the version the bundle was built from
 * and its Node run's transcript.
 */
export interface PlaygroundEntry {
  readonly bundle: string;
  readonly pin: string;
  /**
   * The version of the harness's main package that the bundle holds, resolved from the harness's own `node_modules`
   * (or a workspace package's `package.json`). It equals the pin's version, or the build fails; an example that never
   * imports the main package has none.
   */
  readonly version?: string;
  /** The example's text as the book ships it, which the editor opens: a plain-text file beside the bundle. */
  readonly source: string;
  /**
   * The transcript the example's Node run recorded, from the repository root, when it recorded one: an example that
   * never calls a model records none. A browser run must make the same checks.
   */
  readonly transcript?: string;
}

/** A file the editor downloads, with its URL and the bytes it costs. */
export interface PlaygroundDownload extends TransferSizes {
  readonly url: string;
}

/** The source packs of one harness (source-pack.ts). */
export interface PlaygroundHarnessPacks {
  /** What the TypeScript worker reads when the panel opens. */
  readonly types: PlaygroundDownload;
  /** What the compiler reads when the reader first runs an edit. */
  readonly runtime: PlaygroundDownload;
}

/** dist/playground/manifest.json. */
export interface PlaygroundManifest {
  readonly format: number;
  readonly frame: string;
  readonly examples: Readonly<Record<string, PlaygroundEntry>>;
  readonly skipped: Readonly<Record<string, string>>;
  /** Each harness's source packs, by harness directory. */
  readonly harnesses: Readonly<Record<string, PlaygroundHarnessPacks>>;
  /** esbuild's WebAssembly binary, which compiles a reader's edit; its version is in the URL. */
  readonly compiler: PlaygroundDownload;
  /**
   * The local model's engine worker, with WebLLM inside (local-model/engine-worker.ts), and what each model downloads,
   * by its key, from the committed measurement (local-model/model-sizes.json).
   */
  readonly localModel: {
    readonly worker: PlaygroundDownload;
    readonly models: Readonly<Record<string, ModelDownload>>;
  };
}

/** The example files that listings of a playground harness show, each once, with its harness and caption pin. */
export function playgroundSources(book: Book): { path: string; harness: string; pin: string }[] {
  const sources = new Map<string, { path: string; harness: string; pin: string }>();
  for (const block of book.index.blocks.values()) {
    const source = block.source;
    if (source === undefined || !PLAYGROUND_HARNESSES.has(source.harness)) continue;
    sources.set(source.path, { path: source.path, harness: source.harness, pin: source.pin });
  }
  return [...sources.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// The interrupt() of LangGraph's browser entry finds no run to pause: it reads the run's config from an
// AsyncLocalStorage that only the Node entry installs, from node:async_hooks.
const LANGGRAPH_INTERRUPT =
  "pauses with humanInTheLoopMiddleware, whose interrupt() reads the run from Node's AsyncLocalStorage, which " +
  "LangGraph's browser entry lacks";

/**
 * Examples that bundle for the browser but cannot run there, for a reason no bundle shows, each with that reason.
 * They stay replay-only. check:playground runs every other bundle, so a new example that fails in the browser fails
 * that check until it is added here. CI has no Playwright and does not run the check, so run it against a build
 * before merging a change to the playground.
 */
export const REPLAY_ONLY: ReadonlyMap<string, string> = new Map([
  ["verify/langchain/examples/03-human-in-the-loop.ts", LANGGRAPH_INTERRUPT],
  ["verify/langchain/examples/10-triage-agent.ts", LANGGRAPH_INTERRUPT],
  [
    "verify/openai-agents-sdk/examples/13-computer-use-approval.ts",
    "encodes its screenshots with Node's global Buffer, which a browser does not have",
  ],
]);

// A book example is a numbered program, such as 05-order-status-tool.ts. A listing may also show a helper module that
// examples import, such as a tool's definition, which does nothing when run on its own.
const EXAMPLE_NAME = /^\d+-[^/]*\.ts$/;

/** The URL path a built file is served at. */
const urlOf = (dist: string, file: string) => `/${relative(dist, file).split(sep).join("/")}`;

/** The first eight hex digits of a text's SHA-256, in capitals, as the build names its files. */
const shortHash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 8).toUpperCase();

/** Writes `text` into `dir` as `<name>.<hash>.json` and returns it as a download. */
async function writeHashed(dist: string, dir: string, name: string, value: unknown): Promise<PlaygroundDownload> {
  const text = JSON.stringify(value);
  const hash = shortHash(text);
  const path = join(dir, `${name}.${hash}.json`);
  writeFileSync(path, text);
  return { url: urlOf(dist, path), ...(await transferSizes(Buffer.from(text))) };
}

/** Writes an example's text into `dir` as `<name>.<hash>.txt` and returns its URL. */
function writeSource(dist: string, dir: string, repoRoot: string, path: string): string {
  const text = readFileSync(join(repoRoot, path), "utf8");
  const hash = shortHash(text);
  const target = join(dir, "source", `${basename(path, ".ts")}.${hash}.txt`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
  return urlOf(dist, target);
}

/** Copies esbuild's WebAssembly binary into the playground folder, named for its version. */
async function writeCompiler(dist: string, out: string): Promise<PlaygroundDownload> {
  const require = createRequire(import.meta.url);
  const manifestPath = require.resolve("esbuild-wasm/package.json");
  const version = (JSON.parse(readFileSync(manifestPath, "utf8")) as { version: string }).version;
  const target = join(out, "compiler", `esbuild-${version}.wasm`);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(join(dirname(manifestPath), "esbuild.wasm"), target);
  return { url: urlOf(dist, target), ...(await transferSizes(readFileSync(target))) };
}

/**
 * What each local model downloads, from the committed measurement. Throws when the measurement no longer matches the
 * pinned revisions, so the build fails rather than ship a stale size.
 */
function localModelSizes(): Record<string, ModelDownload> {
  const measured: unknown = JSON.parse(
    readFileSync(join(import.meta.dirname, "local-model", "model-sizes.json"), "utf8"),
  );
  return modelDownloads(measured, LOCAL_MODELS);
}

/**
 * Bundles the local model's engine worker, WebLLM and all, into one ES module under `out`/local-model/, named by a
 * hash of its text. It sits under playground/, which the offline list leaves out, so saving the book for offline
 * reading never downloads it either.
 */
async function writeLocalModel(dist: string, out: string): Promise<PlaygroundDownload> {
  const result = await build({
    entryPoints: [join(import.meta.dirname, "local-model", "engine-worker.ts")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    minify: true,
    legalComments: "none",
    logLevel: "silent",
  });
  const text = result.outputFiles[0]?.text;
  if (text === undefined) throw new Error("esbuild wrote no engine worker");
  const target = join(out, "local-model", `engine.${shortHash(text)}.js`);
  rmSync(dirname(target), { recursive: true, force: true });
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
  return { url: urlOf(dist, target), ...(await transferSizes(Buffer.from(text))) };
}

/**
 * Maps `items` through `fn`, at most `limit` at a time, and returns the results in the items' order, so the build's
 * output does not depend on which call finishes first. After the first rejection, no worker starts another item.
 */
export async function mapLimited<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const index = next++;
      try {
        results[index] = await fn(items[index] as T);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// How many analyses, or harness builds, run at once. Most of a harness build's time is the Brotli measure of its two
// packs (sizes.ts), which runs on libuv's thread pool of four threads by default, so four builds at once keep it full.
const CONCURRENT_BUILDS = 4;

type Analysis =
  | { readonly kind: "skipped"; readonly reason: string }
  | { readonly kind: "ok"; readonly value: Awaited<ReturnType<typeof analyseExample>> }
  | { readonly kind: "failed"; readonly message: string };

/** An analysis step's result, before `analyseAll` throws on `"mixed"`, so callers never see that kind. */
type Step = Analysis | { readonly kind: "mixed"; readonly message: string };

/** Why `source` is not analysed, or undefined when it is. */
function skipReason(source: { readonly path: string }): string | undefined {
  if (!EXAMPLE_NAME.test(basename(source.path))) {
    return "a helper module that examples import, not a program of its own";
  }
  return REPLAY_ONLY.get(source.path);
}

/**
 * What an analysis's error says. esbuild's own message starts "Build failed with N errors:", which names no cause, so
 * the first error's text is used when the error carries one.
 */
export function failureOf(error: unknown): string {
  const first = (error as { errors?: { text?: unknown }[] } | null)?.errors?.[0];
  if (typeof first?.text === "string") return first.text;
  return error instanceof Error ? error.message : String(error);
}

/**
 * Analyses `sources` concurrently and returns the results in their order. Every analysis finishes before the first
 * `MixedPackageError`, in the sources' order, is thrown, so the error does not depend on which analysis ends first.
 */
export async function analyseAll<S extends { readonly path: string }>(
  sources: readonly S[],
  analyse: (source: S) => Promise<Awaited<ReturnType<typeof analyseExample>>>,
): Promise<Analysis[]> {
  const analyses = await mapLimited(sources, CONCURRENT_BUILDS, async (source): Promise<Step> => {
    const reason = skipReason(source);
    if (reason !== undefined) return { kind: "skipped", reason };
    try {
      return { kind: "ok", value: await analyse(source) };
    } catch (error) {
      const message = failureOf(error);
      // Two copies of the main package fail the build, as a pin mismatch does; any other error only skips the example.
      if (error instanceof MixedPackageError) return { kind: "mixed", message: `${source.path}: ${message}` };
      return { kind: "failed", message };
    }
  });
  const mixed = analyses.find((analysis) => analysis.kind === "mixed");
  if (mixed !== undefined) throw new Error(mixed.message);
  return analyses.filter((analysis): analysis is Analysis => analysis.kind !== "mixed");
}

/** Bundles every playground example of `book` into `dist`, and writes and returns the manifest. */
export async function buildPlayground(book: Book, dist: string): Promise<PlaygroundManifest> {
  const repoRoot = book.inputs.repoRoot;
  const out = join(dist, "playground");
  const examples: Record<string, PlaygroundEntry> = {};
  const skipped: Record<string, string> = {};
  const runnable = new Map<string, { path: string; pin: string; version: string | undefined }[]>();
  const sources = playgroundSources(book);
  // The analyses run concurrently, and their results are read in the sources' order, as a loop would read them.
  const analyses = await analyseAll(sources, (source) => analyseExample(repoRoot, source));
  for (const [index, source] of sources.entries()) {
    const analysis = analyses[index] as Analysis;
    if (analysis.kind === "skipped") {
      skipped[source.path] = analysis.reason;
      continue;
    }
    if (analysis.kind === "failed") {
      skipped[source.path] = `does not bundle for the browser: ${analysis.message.split("\n")[0]}`;
      continue;
    }
    if (analysis.value.nodeImports.length > 0) {
      skipped[source.path] = `imports ${analysis.value.nodeImports.join(", ")}, which a browser does not have`;
      continue;
    }
    const mismatch = pinMismatch(source.pin, harnessOf(source.harness).mainPackage, analysis.value.resolvedVersion);
    if (mismatch !== undefined) throw new Error(`${source.path}: ${mismatch}`);
    const example = { ...source, version: analysis.value.resolvedVersion };
    runnable.set(source.harness, [...(runnable.get(source.harness) ?? []), example]);
  }
  const built = await mapLimited([...runnable], CONCURRENT_BUILDS, async ([harnessDir, sources]) => {
    const outdir = join(out, harnessDir.replaceAll("/", "-"));
    // The frame page and its script come from public/; only the bundles and the manifest are this step's.
    rmSync(outdir, { recursive: true, force: true });
    const bundles = await bundleHarness(
      repoRoot,
      harnessDir,
      sources.map((source) => source.path),
      outdir,
    );
    for (const file of bundles.files) {
      mkdirSync(dirname(file.path), { recursive: true });
      writeFileSync(file.path, file.text);
    }
    const paths = sources.map((source) => source.path);
    const packs: PlaygroundHarnessPacks = {
      types: await writeHashed(dist, outdir, "types", typesPack(repoRoot, harnessDir, paths)),
      runtime: await writeHashed(dist, outdir, "runtime", await runtimePack(repoRoot, harnessDir, paths)),
    };
    const entries: [string, PlaygroundEntry][] = sources.map((source) => {
      const entry = bundles.entries.get(source.path);
      if (entry === undefined) throw new Error(`esbuild wrote no bundle for ${source.path}`);
      const transcript = transcriptPathOf(harnessDir, source.path);
      const base = {
        bundle: urlOf(dist, entry),
        pin: source.pin,
        ...(source.version === undefined ? {} : { version: source.version }),
        source: writeSource(dist, outdir, repoRoot, source.path),
      };
      return [source.path, existsSync(join(repoRoot, transcript)) ? { ...base, transcript } : base];
    });
    return { harnessDir, packs, entries };
  });
  const harnesses: Record<string, PlaygroundHarnessPacks> = {};
  for (const { harnessDir, packs, entries } of built) {
    harnesses[harnessDir] = packs;
    for (const [path, entry] of entries) examples[path] = entry;
  }
  mkdirSync(out, { recursive: true });
  const manifest: PlaygroundManifest = {
    format: PLAYGROUND_FORMAT,
    frame: FRAME_URL,
    examples,
    skipped,
    harnesses,
    compiler: await writeCompiler(dist, out),
    localModel: { worker: await writeLocalModel(dist, out), models: localModelSizes() },
  };
  writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
