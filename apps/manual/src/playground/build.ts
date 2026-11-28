// Writes the playground's bundles into the built site (book plan BK25): one ES module for each example file that a
// listing of a playground harness shows, under dist/playground/<harness>/, with a content hash in its name, and
// dist/playground/manifest.json, which maps each example's path to its bundle and the pin its listing's caption
// shows. An example whose bundle still imports a Node built-in is listed as skipped, with the imports, and gets no
// bundle. A bundle built from another version of its harness's main package than the caption shows fails the build,
// because the playground must run the version the reader is reading about.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import type { Book } from "../book/load.js";
import { transcriptPathOf } from "../book/transcripts.js";
import { analyseExample, bundleHarness, PLAYGROUND_HARNESSES, pinMismatch } from "./bundle.js";

/** The manifest's format, raised when a field changes meaning. */
export const PLAYGROUND_FORMAT = 1;

/** Where the frame page is served; public/playground/frame.html. */
export const FRAME_URL = "/playground/frame.html";

/** One runnable example: its bundle's URL, the pin its listing's caption shows and its Node run's transcript. */
export interface PlaygroundEntry {
  readonly bundle: string;
  readonly pin: string;
  /**
   * The transcript the example's Node run recorded, from the repository root, when it recorded one: an example that
   * never calls a model records none. A browser run must make the same checks.
   */
  readonly transcript?: string;
}

/** dist/playground/manifest.json. */
export interface PlaygroundManifest {
  readonly format: number;
  readonly frame: string;
  readonly examples: Readonly<Record<string, PlaygroundEntry>>;
  readonly skipped: Readonly<Record<string, string>>;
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

// A book example is a numbered program, such as 05-order-status-tool.ts. A listing may also show a helper module that
// examples import, such as a tool's definition, which does nothing when run on its own.
const EXAMPLE_NAME = /^\d+-[^/]*\.ts$/;

/** The URL path a built file is served at. */
const urlOf = (dist: string, file: string) => `/${relative(dist, file).split(sep).join("/")}`;

/** Bundles every playground example of `book` into `dist`, and writes and returns the manifest. */
export async function buildPlayground(book: Book, dist: string): Promise<PlaygroundManifest> {
  const repoRoot = book.inputs.repoRoot;
  const out = join(dist, "playground");
  const examples: Record<string, PlaygroundEntry> = {};
  const skipped: Record<string, string> = {};
  const runnable = new Map<string, { path: string; pin: string }[]>();
  for (const source of playgroundSources(book)) {
    if (!EXAMPLE_NAME.test(basename(source.path))) {
      skipped[source.path] = "a helper module that examples import, not a program of its own";
      continue;
    }
    let analysis: Awaited<ReturnType<typeof analyseExample>>;
    try {
      analysis = await analyseExample(repoRoot, source);
    } catch (error) {
      skipped[source.path] = `does not bundle for the browser: ${(error as Error).message.split("\n")[0]}`;
      continue;
    }
    if (analysis.nodeImports.length > 0) {
      skipped[source.path] = `imports ${analysis.nodeImports.join(", ")}, which a browser does not have`;
      continue;
    }
    const harness = PLAYGROUND_HARNESSES.get(source.harness);
    const mismatch = harness && pinMismatch(source.pin, harness.mainPackage, analysis.resolvedVersion);
    if (mismatch !== undefined) throw new Error(`${source.path}: ${mismatch}`);
    runnable.set(source.harness, [...(runnable.get(source.harness) ?? []), source]);
  }
  for (const [harnessDir, sources] of runnable) {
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
    for (const source of sources) {
      const entry = bundles.entries.get(source.path);
      if (entry === undefined) throw new Error(`esbuild wrote no bundle for ${source.path}`);
      const transcript = transcriptPathOf(harnessDir, source.path);
      examples[source.path] = existsSync(join(repoRoot, transcript))
        ? { bundle: urlOf(dist, entry), pin: source.pin, transcript }
        : { bundle: urlOf(dist, entry), pin: source.pin };
    }
  }
  const manifest: PlaygroundManifest = { format: PLAYGROUND_FORMAT, frame: FRAME_URL, examples, skipped };
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
