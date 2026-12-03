// One @laudebugs/codemirror-ts project over a harness's types pack (source-pack.ts): every file the repository's own
// check reads, the links pnpm made between them and the harness's compiler options. Every editor of the harness opens
// its example in this project, so the supplied files are parsed once.
import { createTypeProject, type FullTypeService, type TypeServiceOptions } from "@laudebugs/codemirror-ts";
import type ts from "typescript-api";
import type { TypesPack } from "../pack-types.js";

// A pack's paths start at "/"; the package takes relative ones.
const relative = (path: string) => path.replace(/^\//, "");

// TypeScript puts globals and keywords at sort key "15", after the names the code declares and the members of a
// value. The list leaves them out, all but these built-ins.
const BUILT_INS = new Set(
  (
    "Array ArrayBuffer Atomics BigInt BigInt64Array BigUint64Array Blob Boolean DataView Date Deno Error " +
    "Float32Array Float64Array FormData Function Infinity Int16Array Int32Array Int8Array Intl JSON Map Math NaN " +
    "Number Object Promise RegExp Request Response Set String Symbol TextDecoder TextEncoder URL URLPattern " +
    "URLSearchParams Uint16Array Uint32Array Uint8Array Uint8ClampedArray WeakMap WeakSet atob btoa clearInterval " +
    "clearTimeout crypto decodeURI decodeURIComponent encodeURI encodeURIComponent escape fetch isFinite isNaN " +
    "parseFloat parseInt performance setInterval setTimeout undefined unescape"
  ).split(" "),
);

function withNearCompletions(service: FullTypeService): FullTypeService {
  return {
    ...service,
    completions(position, options) {
      const found = service.completions(position, options);
      const items = found.items.filter(
        (item) => item.kind !== "warning" && (item.sortText < "15" || BUILT_INS.has(item.label)),
      );
      return { ...found, items };
    },
  };
}

/** What `createTypeProject` takes to check a pack's examples as the repository does. */
function projectOptions(pack: TypesPack, compiler: typeof ts): Omit<TypeServiceOptions, "fileName"> {
  const libs = new Map<string, string>();
  const files = new Map<string, string>();
  for (const [path, text] of Object.entries(pack.files)) {
    // TypeScript's own library files sit at the root of a pack, and everything else in a folder.
    (/^\/lib\.[^/]*\.d\.ts$/.test(path) ? libs : files).set(relative(path), text);
  }
  const links = new Map(
    Object.entries(pack.realpaths)
      // The package follows only links through node_modules, where pnpm makes them.
      .filter(([from]) => from.includes("/node_modules/"))
      .map(([from, to]) => [relative(from), relative(to)]),
  );
  // The package takes its libraries from `libs` and loads no ambient types, so the harness's `types`, such as Node's,
  // come in as references from the globals.
  const { lib, types, typeRoots, ...compilerOptions } = pack.options;
  const globals = ((types ?? []) as string[]).map((name) => {
    const entry = [...files.keys()].find((path) => path.endsWith(`/node_modules/@types/${name}/index.d.ts`));
    if (entry === undefined) throw new Error(`the types pack lacks the types of ${name}`);
    return `/// <reference path="${entry}" />`;
  });
  return {
    ts: compiler as unknown as TypeServiceOptions["ts"],
    libs,
    files,
    links,
    compilerOptions: compilerOptions as TypeServiceOptions["compilerOptions"],
    globals: globals.join("\n"),
  };
}

/** The examples of one pack, each opened by its path in the pack. */
export function packProject(pack: TypesPack, compiler: typeof ts): { file(path: string): FullTypeService } {
  const project = createTypeProject(projectOptions(pack, compiler));
  const open = new Map<string, FullTypeService>();
  return {
    file(path) {
      // The project holds one document for a path. An editor still loading for a tab the panel has removed may hold
      // it, so the newer one takes its place.
      open.get(path)?.dispose();
      const service = withNearCompletions(project.file(relative(path)));
      open.set(path, service);
      return service;
    },
  };
}
