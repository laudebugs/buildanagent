// One @laudebugs/codemirror-ts project over a harness's types pack (source-pack.ts): every file the repository's own
// check reads, the links pnpm made between them and the harness's compiler options. Every editor of the harness opens
// its example in this project, so the supplied files are parsed once.
import { createTypeProject, type FullTypeService, type TypeServiceOptions } from "@laudebugs/codemirror-ts";
import type ts from "typescript-api";
import type { TypesPack } from "../pack-types.js";

// A pack's paths start at "/"; the package takes relative ones.
const withoutRootSlash = (path: string) => path.replace(/^\//, "");

// TypeScript sorts globals and keywords at "15", after the names the code declares and the members of a value.
const GLOBAL_OR_KEYWORD_SORT_KEY = "15";

// The completion list leaves out TypeScript's globals and keywords, except these built-ins.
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

function withoutGlobalsAndKeywords(service: FullTypeService): FullTypeService {
  return {
    ...service,
    completions(position, options) {
      const found = service.completions(position, options);
      const items = found.items.filter(
        // TypeScript marks as a "warning" a name it only found written elsewhere in the file.
        (item) => item.kind !== "warning" && (item.sortText < GLOBAL_OR_KEYWORD_SORT_KEY || BUILT_INS.has(item.label)),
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
    (/^\/lib\.[^/]*\.d\.ts$/.test(path) ? libs : files).set(withoutRootSlash(path), text);
  }
  const links = new Map(
    Object.entries(pack.realpaths).map(([from, to]) => [withoutRootSlash(from), withoutRootSlash(to)]),
  );
  // `pack.options` holds the harness's compiler options as TypeScript 6 parsed them. The package takes libraries from
  // `libs` and loads no ambient types, so `lib` goes, and the harness's `types`, such as Node's, come in as references
  // from the globals, which leaves `typeRoots` no use. A pack holds one copy of each of those type packages.
  const { lib, types, typeRoots, ...compilerOptions } = pack.options;
  const globals = ((types ?? []) as string[]).map((name) => {
    const entry = [...files.keys()].find((path) => path.endsWith(`/node_modules/@types/${name}/index.d.ts`));
    if (entry === undefined) throw new Error(`the types pack lacks the types of ${name}`);
    return `/// <reference path="${entry}" />`;
  });
  return {
    // The package's declarations name the repository's TypeScript 7; the worker passes it 6.0.3, whose JavaScript API
    // it runs on.
    ts: compiler as unknown as TypeServiceOptions["ts"],
    libs,
    files,
    links,
    compilerOptions: compilerOptions as TypeServiceOptions["compilerOptions"],
    globals: globals.join("\n"),
  };
}

/** The examples of one pack, each opened by its path in the pack. */
export interface PackProject {
  /** A document for the example at `path`. Documents of one path share its text, until the last one is disposed of. */
  file(path: string): FullTypeService;
}

/** Builds the one project of a pack, which parses the supplied files once for all its documents. */
export function packProject(pack: TypesPack, compiler: typeof ts): PackProject {
  const project = createTypeProject(projectOptions(pack, compiler));
  // The project holds one file for a path, so documents of one example count themselves in and out of it.
  const openByPath = new Map<string, { service: FullTypeService; documents: number }>();
  return {
    file(path) {
      const shared = openByPath.get(path) ?? {
        service: withoutGlobalsAndKeywords(project.file(withoutRootSlash(path))),
        documents: 0,
      };
      openByPath.set(path, shared);
      shared.documents += 1;
      let disposed = false;
      return {
        ...shared.service,
        dispose() {
          if (disposed) return;
          disposed = true;
          shared.documents -= 1;
          if (shared.documents > 0) return;
          openByPath.delete(path);
          shared.service.dispose();
        },
      };
    },
  };
}
