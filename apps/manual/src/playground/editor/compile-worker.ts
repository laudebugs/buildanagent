// The playground editor's compiler (book plan BK25, T80b, design 7A). esbuild's WebAssembly build bundles the reader's
// edit with the files of the harness's runtime pack (source-pack.ts): the same inputs, import by import, that the
// build's own bundle read, so an unedited example compiles to the program its prebuilt bundle runs. The worker, the
// binary and the pack load only when a reader first runs an edit.
import * as Comlink from "comlink";
import * as esbuild from "esbuild-wasm";
import type { RuntimePack } from "../pack-types.js";

/** A compile error, with the virtual file and line it points at when esbuild gives one. */
export interface CompileError {
  readonly message: string;
  readonly file?: string;
  readonly line?: number;
}

/** The compiled program, or the errors that stopped it. */
export type CompileResult = { readonly code: string } | { readonly errors: readonly CompileError[] };

let started: Promise<void> | undefined;
const packs = new Map<string, Promise<RuntimePack>>();

const LOADERS: Record<string, esbuild.Loader> = { ts: "ts", tsx: "tsx", mts: "ts", cts: "ts", json: "json" };
const loaderOf = (path: string): esbuild.Loader => LOADERS[path.slice(path.lastIndexOf(".") + 1)] ?? "js";

function packAt(url: string): Promise<RuntimePack> {
  let pack = packs.get(url);
  if (pack === undefined) {
    pack = fetch(url).then(async (response) => {
      if (!response.ok) throw new Error(`the runtime pack did not load: ${response.status}`);
      return (await response.json()) as RuntimePack;
    });
    packs.set(url, pack);
  }
  return pack;
}

/** Resolves every import from the pack's record of the build's own resolution, and loads the files from it. */
function packPlugin(pack: RuntimePack, entry: string, edited: string): esbuild.Plugin {
  return {
    name: "manual-playground-pack",
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === "entry-point") return { path: args.path, namespace: "pack" };
        if (args.path.startsWith("node:")) return { path: args.path, external: true };
        const target = pack.resolve[args.importer]?.[args.path];
        if (target === undefined) {
          return {
            errors: [
              {
                text: `The playground cannot import "${args.path}": it has only the files this harness's examples already import.`,
              },
            ],
          };
        }
        return { path: target, namespace: "pack" };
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

Comlink.expose({
  /**
   * Downloads and starts esbuild once; later calls wait for the first. `onProgress` gets the share of the binary
   * received so far, from 0 to 1, as it arrives. The page cancels a download by ending the worker.
   */
  start(wasmURL: string, bytes: number, onProgress: (share: number) => void): Promise<void> {
    started ??= (async () => {
      const response = await fetch(wasmURL);
      if (!response.ok || response.body === null) throw new Error(`the compiler did not download: ${response.status}`);
      const chunks: Uint8Array[] = [];
      let received = 0;
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        onProgress(Math.min(1, received / bytes));
      }
      const binary = new Uint8Array(received);
      let offset = 0;
      for (const chunk of chunks) {
        binary.set(chunk, offset);
        offset += chunk.length;
      }
      await esbuild.initialize({ wasmModule: await WebAssembly.compile(binary), worker: false });
    })();
    // A failed download may be tried again.
    started.catch(() => {
      started = undefined;
    });
    return started;
  },
  /** Compiles `edited` as the example at `entry`, a virtual path in the pack at `packUrl`. */
  async compile(packUrl: string, entry: string, edited: string): Promise<CompileResult> {
    if (started === undefined) throw new Error("start the compiler before compiling");
    await started;
    const pack = await packAt(packUrl);
    try {
      const result = await esbuild.build({
        entryPoints: [entry],
        bundle: true,
        write: false,
        format: "esm",
        platform: "browser",
        target: "es2022",
        legalComments: "none",
        logLevel: "silent",
        tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
        plugins: [packPlugin(pack, entry, edited)],
      });
      const [output] = result.outputFiles;
      return output === undefined ? { errors: [{ message: "esbuild wrote no output" }] } : { code: output.text };
    } catch (error) {
      const failures = (error as { errors?: esbuild.Message[] }).errors;
      if (failures === undefined) return { errors: [{ message: String(error) }] };
      return {
        errors: failures.map((failure) => ({
          message: failure.text,
          ...(failure.location
            ? { file: failure.location.file.replace(/^pack:/, ""), line: failure.location.line }
            : {}),
        })),
      };
    }
  },
});
