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
// Comlink never settles a call to a worker that has been ended, so each call races this: cancelCompiler() rejects it.
let cancelled: { promise: Promise<never>; reject: (error: Error) => void } | undefined;

/** A promise that cancelCompiler() rejects, made once per worker. */
function cancellation(): Promise<never> {
  if (cancelled === undefined) {
    let reject: (error: Error) => void = () => {};
    const promise = new Promise<never>((_, rejectWith) => {
      reject = rejectWith;
    });
    // A cancellation nobody awaits must not surface as an unhandled rejection.
    promise.catch(() => {});
    cancelled = { promise, reject };
  }
  return cancelled.promise;
}

/** The error a cancelled download or compile rejects with. */
export class CompilerCancelled extends Error {
  constructor() {
    super("cancelled");
    this.name = "CompilerCancelled";
  }
}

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
  await Promise.race([connect().start(wasmURL, bytes, Comlink.proxy(onProgress)), cancellation()]);
  ready = true;
}

/** Stops a download or a compile under way; the next run starts a fresh worker. */
export function cancelCompiler(): void {
  cancelled?.reject(new CompilerCancelled());
  cancelled = undefined;
  worker?.terminate();
  worker = undefined;
  remote = undefined;
  ready = false;
}

/** Compiles the reader's edit of the example at `entry`, a virtual path in the runtime pack at `packUrl`. */
export function compileEdit(packUrl: string, entry: string, edited: string): Promise<CompileResult> {
  return Promise.race([connect().compile(packUrl, entry, edited), cancellation()]);
}
