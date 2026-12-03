// The playground editor's TypeScript worker (book plan BK25). It runs TypeScript 6.0.3, the last release with a
// JavaScript language service (TypeScript 7 is a native binary), over an in-memory copy of the files the repository's
// own check reads: the harness's types pack (source-pack.ts). @laudebugs/codemirror-ts carries the editor's
// questions here for its squiggles, completions and hints. The worker starts only when a reader opens the playground;
// its name is the types pack's address.
import { serve, type TypeService } from "@laudebugs/codemirror-ts";
import { createSystem, createVirtualTypeScriptEnvironment, type VirtualTypeScriptEnvironment } from "@typescript/vfs";
import ts from "typescript-api";
import type { TypesPack } from "../pack-types.js";
import { typeService } from "./type-service.js";

/** Fetches the harness's types pack and builds the environment every example's service shares. */
async function load(url: string): Promise<VirtualTypeScriptEnvironment> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`the types pack did not load: ${response.status}`);
  const pack = (await response.json()) as TypesPack;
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
}

const environment = load(self.name);
// `serve` reports a failed load to the page; this keeps the rejection from also counting as unhandled.
environment.catch(() => {});

/** The service of the page's first client, which holds no example: it only reports whether the pack loaded. */
const idle: TypeService = {
  update() {},
  diagnostics: () => [],
  completions: (position) => ({ from: position, to: position, items: [] }),
  hover: () => null,
  dispose() {},
};

serve(
  self,
  async () => {
    await environment;
    return idle;
  },
  {
    // The package groups documents by name. Here a group is one example, named by its path in the pack.
    createProject: async (path) => {
      const env = await environment;
      const service = typeService(env, ts, path);
      return { file: () => service, dispose: () => service.dispose() };
    },
  },
);
