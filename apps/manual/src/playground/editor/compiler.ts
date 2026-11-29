// The page's side of the playground compiler (compile-worker.ts). The worker starts on the first run of an edit,
// downloads esbuild's binary with progress, and stays for later runs; Cancel ends it, and the next run starts again.
import * as Comlink from "comlink";
import type { CompileResult } from "./compile-worker.js";

interface CompilerWorker {
  start(wasmURL: string, bytes: number, onProgress: (share: number) => void): Promise<void>;
  compile(packUrl: string, entry: string, edited: string): Promise<CompileResult>;
}

let worker: Worker | undefined;
let remote: Comlink.Remote<CompilerWorker> | undefined;
let ready = false;

function connect(): Comlink.Remote<CompilerWorker> {
  if (remote === undefined) {
    worker = new Worker(new URL("./compile-worker.ts", import.meta.url), {
      type: "module",
      name: "playground-esbuild",
    });
    remote = Comlink.wrap<CompilerWorker>(worker);
  }
  return remote;
}

/** Whether esbuild has downloaded and started in this page. */
export const compilerReady = (): boolean => ready;

/** Downloads and starts esbuild, reporting the share received; resolves when it can compile. */
export async function startCompiler(wasmURL: string, bytes: number, onProgress: (share: number) => void) {
  await connect().start(wasmURL, bytes, Comlink.proxy(onProgress));
  ready = true;
}

/** Stops a download or a compile under way; the next run starts a fresh worker. */
export function cancelCompiler(): void {
  worker?.terminate();
  worker = undefined;
  remote = undefined;
  ready = false;
}

/** Compiles the reader's edit of the example at `entry`, a virtual path in the runtime pack at `packUrl`. */
export function compileEdit(packUrl: string, entry: string, edited: string): Promise<CompileResult> {
  return connect().compile(packUrl, entry, edited);
}
