// The source packs the playground's editor reads (book plan BK25). A harness gets two, written beside its
// bundles at build time:
//
// - The types pack holds every file TypeScript 6 reads to check the harness's runnable examples: the examples, the
//   sources and declarations they import, the package.json files that resolve them and the lib files. It also holds
//   how each link resolved and the compiler options. The editor's TypeScript worker builds its in-memory file
//   system from it, so the reader sees the squiggles, completions and hints the repository's own check gives.
// - The runtime pack holds every file esbuild reads to bundle those examples, and how each import resolved, taken
//   from esbuild's metafile. The editor's compiler rebuilds an edited example from exactly these files, with the
//   options and stand-ins of bundle.ts, so an unedited example compiles to the program its prebuilt bundle runs.
//
// Paths inside a pack are virtual: the repository root becomes /repo and TypeScript's lib folder becomes /, so
// the editor's worker tells the library files from the rest (editor/pack-project.ts).
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { build, type Metafile } from "esbuild";
import ts from "typescript-api";
import { buildOptions, harnessOf } from "./bundle.js";
import { type RuntimePack, type TypesPack, VIRTUAL_ROOT } from "./pack-types.js";

export { type RuntimePack, type TypesPack, VIRTUAL_ROOT };

/** Turns a real path into a pack's virtual path: the repository under /repo and TypeScript's lib folder at /. */
function virtualizer(repoRoot: string, libDir: string): (path: string) => string {
  const root = realpathSync(repoRoot);
  const lib = realpathSync(libDir);
  return (path) => {
    const real = path.split(sep).join("/");
    for (const [from, to] of [
      [lib, ""],
      [root, VIRTUAL_ROOT],
      [repoRoot, VIRTUAL_ROOT],
    ] as const) {
      const base = from.split(sep).join("/");
      if (real === base) return to || "/";
      if (real.startsWith(`${base}/`)) return `${to}${real.slice(base.length)}`;
    }
    throw new Error(`${path} is outside the repository, so the playground cannot pack it`);
  };
}

/** Rewrites every path an option holds, at any depth, with `map`. */
function mapOptionPaths(value: unknown, isPath: (text: string) => boolean, map: (path: string) => string): unknown {
  if (typeof value === "string") return isPath(value) ? map(value) : value;
  if (Array.isArray(value)) return value.map((item) => mapOptionPaths(item, isPath, map));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapOptionPaths(item, isPath, map)]));
  }
  return value;
}

/** The links the editor's TypeScript cannot follow: it follows only those through node_modules, where pnpm makes them. */
export function linksOutsideModules(realpaths: Readonly<Record<string, string>>): string[] {
  return Object.keys(realpaths).filter((from) => !from.includes("/node_modules/"));
}

/**
 * Checks a harness's examples with TypeScript 6 on disk and records every file it reads and every link it follows.
 * Throws if the check reports an error, because the editor would then show a squiggle the book's own check does not.
 */
export function typesPack(repoRoot: string, harnessDir: string, examplePaths: readonly string[]): TypesPack {
  const configPath = join(repoRoot, harnessDir, "tsconfig.json");
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, dirname(configPath));
  const options: ts.CompilerOptions = { ...parsed.options, noEmit: true };
  // On disk TypeScript looks for @types packages from the harness's folder upward; the worker's current folder is /,
  // so the pack names the folders it would search. Only those inside the repository count: a folder above it belongs
  // to the machine that built the book, and its path must not ship.
  const searched = ts.getEffectiveTypeRoots(options, { getCurrentDirectory: () => join(repoRoot, harnessDir) }) ?? [];
  const inside = searched.filter((dir) => !relative(repoRoot, dir).startsWith(".."));
  if (options.typeRoots === undefined && inside.length > 0) options.typeRoots = inside;
  delete options.configFilePath;
  const host = ts.createCompilerHost(options);
  const libDir = dirname(host.getDefaultLibFileName(options));
  const toVirtual = virtualizer(repoRoot, libDir);
  const files: Record<string, string> = {};
  const realpaths: Record<string, string> = {};
  const readFile = host.readFile.bind(host);
  host.readFile = (path) => {
    const text = readFile(path);
    if (text !== undefined) files[toVirtual(path)] = text;
    return text;
  };
  const realpath = host.realpath?.bind(host);
  if (realpath) {
    host.realpath = (path) => {
      const real = realpath(path);
      // Compared as virtual paths: a repository reached through a link has two real names for one pack path.
      const from = toVirtual(path);
      const to = toVirtual(real);
      if (from !== to) realpaths[from] = to;
      return real;
    };
  }
  const program = ts.createProgram({
    rootNames: examplePaths.map((path) => join(repoRoot, path)),
    options,
    host,
  });
  const errors = ts
    .getPreEmitDiagnostics(program)
    .filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
  if (errors.length > 0) {
    throw new Error(`TypeScript 6 finds errors the editor would show: ${ts.formatDiagnostics(errors, host)}`);
  }
  // The editor loads the ambient types before an example (editor/pack-project.ts), and the check above after it. Where
  // two folders hold one version of a package, TypeScript reads whichever it meets first, so the pack records what the
  // editor's order reads too.
  const ambient = (options.types ?? []).flatMap((name) => {
    const found = ts.resolveTypeReferenceDirective(name, join(repoRoot, harnessDir, "index.ts"), options, host);
    return found.resolvedTypeReferenceDirective?.resolvedFileName ?? [];
  });
  ts.createProgram({
    rootNames: [...ambient, ...examplePaths.map((path) => join(repoRoot, path))],
    options: { ...options, types: [] },
    host,
  }).getTypeChecker();
  const outside = linksOutsideModules(realpaths);
  if (outside.length > 0) throw new Error(`the editor cannot follow links outside node_modules: ${outside.join(", ")}`);
  // Source files TypeScript parsed without a readFile call, such as the lib files it caches, are added from the
  // program itself.
  for (const file of program.getSourceFiles()) files[toVirtual(file.fileName)] ??= file.text;
  const absolute = (text: string) => text.startsWith(realpathSync(repoRoot)) || text.startsWith(repoRoot);
  return { files, realpaths, options: mapOptionPaths(options, absolute, toVirtual) as TypesPack["options"] };
}

/** A metafile input's virtual key: a file's virtual path, or `<namespace>:<path>` for a plugin's stand-in. */
function inputKey(input: string, repoRoot: string, toVirtual: (path: string) => string): string {
  const colon = input.indexOf(":");
  if (colon > 0 && !input.startsWith("/")) return input;
  return toVirtual(join(repoRoot, input));
}

/**
 * Bundles a harness's examples the way bundle.ts does and records every input and every import's resolution. A
 * stand-in a plugin loads from a namespace has no file, so its text is the empty module the playground gives it.
 */
export async function runtimePack(
  repoRoot: string,
  harnessDir: string,
  examplePaths: readonly string[],
): Promise<RuntimePack> {
  const harness = harnessOf(harnessDir);
  const result = await build({
    ...buildOptions(repoRoot, harnessDir, harness),
    entryPoints: examplePaths.map((path) => join(repoRoot, path)),
    outdir: join(repoRoot, ".playground-pack"),
    splitting: true,
  });
  const toVirtual = (path: string) => `${VIRTUAL_ROOT}/${relative(repoRoot, path).split(sep).join("/")}`;
  return packFromMetafile(result.metafile, repoRoot, toVirtual);
}

/** The `sideEffects` field of the package.json nearest `file`, and that package's folder; undefined when none says. */
function sideEffectsOf(file: string, repoRoot: string): { dir: string; value: unknown } | undefined {
  for (let dir = dirname(file); !relative(repoRoot, dir).startsWith(".."); dir = dirname(dir)) {
    try {
      const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { sideEffects?: unknown };
      return { dir, value: manifest.sideEffects };
    } catch {
      // No package.json here; look one folder up.
    }
    if (dir === dirname(dir)) break;
  }
  return undefined;
}

/** Whether a package's `sideEffects` lets esbuild drop `file`: `false`, or a list of patterns that misses it. */
export function freeOfSideEffects(file: string, packageDir: string, value: unknown): boolean {
  if (value === false) return true;
  if (!Array.isArray(value)) return false;
  const path = relative(packageDir, file).split(sep).join("/");
  return !value.some((pattern) => {
    // `**` matches across folders and `*` within one; everything else matches itself.
    const source = String(pattern)
      .replace(/^\.\//, "")
      .split("**")
      .map((part) => part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*"))
      .join(".*");
    return new RegExp(`^(.*/)?${source}$`).test(path);
  });
}

/** The runtime pack a metafile describes: each input's text and each import's resolution. */
export function packFromMetafile(
  metafile: Metafile,
  repoRoot: string,
  toVirtual: (path: string) => string,
): RuntimePack {
  const files: Record<string, string> = {};
  const resolve: Record<string, Record<string, string>> = {};
  const sideEffectFree: string[] = [];
  for (const [input, meta] of Object.entries(metafile.inputs)) {
    const key = inputKey(input, repoRoot, toVirtual);
    files[key] = key.startsWith("/") ? readFileSync(join(repoRoot, input), "utf8") : "";
    const found = key.startsWith("/") ? sideEffectsOf(join(repoRoot, input), repoRoot) : undefined;
    if (found !== undefined && freeOfSideEffects(join(repoRoot, input), found.dir, found.value)) {
      sideEffectFree.push(key);
    }
    const imports: Record<string, string> = {};
    for (const item of meta.imports) {
      if (item.external || item.original === undefined) continue;
      imports[item.original] = inputKey(item.path, repoRoot, toVirtual);
    }
    if (Object.keys(imports).length > 0) resolve[key] = imports;
  }
  return { files, resolve, sideEffectFree };
}
