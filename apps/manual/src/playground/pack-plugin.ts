// How the playground's compiler resolves and loads files from a runtime pack (source-pack.ts), shared by the browser
// worker (editor/compile-worker.ts) and the test that compiles every example from its pack in Node. It imports
// esbuild's types only, so either esbuild's native build or its WebAssembly build can run it.
import type { BuildOptions, Loader, Plugin } from "esbuild";
import type { RuntimePack } from "./pack-types.js";

const LOADERS: Record<string, Loader> = { ts: "ts", tsx: "tsx", mts: "ts", cts: "ts", json: "json" };
const loaderOf = (path: string): Loader => LOADERS[path.slice(path.lastIndexOf(".") + 1)] ?? "js";

/**
 * The options of bundle.ts's own build that apply to a single example, so an unedited example compiles to the
 * program its prebuilt bundle runs.
 */
export const PACK_BUILD_OPTIONS = {
  bundle: true,
  write: false,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  legalComments: "none",
  logLevel: "silent",
} as const satisfies BuildOptions;

/** Resolves every import from the pack's record of the build's own resolution, and loads the files from it. */
export function packPlugin(pack: RuntimePack, entry: string, edited: string): Plugin {
  return {
    name: "manual-playground-pack",
    setup(build) {
      const free = new Set(pack.sideEffectFree);
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === "entry-point") return { path: args.path, namespace: "pack" };
        if (args.path.startsWith("node:")) return { path: args.path, external: true };
        const target = pack.resolve[args.importer]?.[args.path];
        if (target === undefined) {
          return {
            errors: [
              {
                text:
                  `The playground cannot import "${args.path}": ` +
                  "it has only the files this harness's examples already import.",
              },
            ],
          };
        }
        return { path: target, namespace: "pack", ...(free.has(target) ? { sideEffects: false } : {}) };
      });
      build.onLoad({ filter: /.*/, namespace: "pack" }, (args) => {
        const contents = args.path === entry ? edited : pack.files[args.path];
        if (contents === undefined)
          return { errors: [{ text: `${args.path} is missing from the playground's files` }] };
        return { contents, loader: loaderOf(args.path) };
      });
    },
  };
}
