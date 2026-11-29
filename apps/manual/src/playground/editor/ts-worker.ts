// The playground editor's TypeScript worker (book plan BK25, T80b). It runs TypeScript 6.0.3, the last release with a
// JavaScript language service (TypeScript 7 is a native binary), over an in-memory copy of the files the repository's
// own check reads: the harness's types pack (source-pack.ts). @valtown/codemirror-ts drives it through Comlink for
// the editor's squiggles, completions and hints. The worker starts only when a reader opens the playground.
import { createSystem, createVirtualTypeScriptEnvironment } from "@typescript/vfs";
import { createWorker } from "@valtown/codemirror-ts/worker";
import * as Comlink from "comlink";
import ts from "typescript-browser";
import type { TypesPack } from "../pack-types.js";

let provide: (pack: TypesPack) => void = () => {};
const packReady = new Promise<TypesPack>((resolve) => {
  provide = resolve;
});

const api = createWorker(async () => {
  const pack = await packReady;
  const system = createSystem(new Map(Object.entries(pack.files)));
  // pnpm links each workspace package into node_modules; TypeScript follows the same links it followed on disk.
  // TypeScript finds a package's files through those links (fileExists at the linked path), then reads them at the
  // real path, which is the only one the pack holds; so a linked path answers with its real file.
  const real = (path: string) => pack.realpaths[path] ?? path;
  const { fileExists, readFile } = system;
  system.realpath = real;
  system.fileExists = (path: string) => fileExists(path) || fileExists(real(path));
  system.readFile = (path: string, encoding?: string) => readFile(path, encoding) ?? readFile(real(path), encoding);
  // @typescript/vfs is typed against the repository's TypeScript 7, whose package has no JavaScript API; the worker
  // passes it 6.0.3, whose API it was written for.
  const typescript = ts as unknown as Parameters<typeof createVirtualTypeScriptEnvironment>[2];
  const options = pack.options as Parameters<typeof createVirtualTypeScriptEnvironment>[3];
  return createVirtualTypeScriptEnvironment(system, [], typescript, options);
});

Comlink.expose({
  ...api,
  /** Fetches the harness's types pack and builds the environment; the editor calls it once, before the rest. */
  async load(url: string): Promise<void> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`the types pack did not load: ${response.status}`);
    provide((await response.json()) as TypesPack);
    await api.initialize();
  },
});
