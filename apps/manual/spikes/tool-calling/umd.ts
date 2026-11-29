// Loads one of WebLLM's WebAssembly packages in Node. @mlc-ai/web-xgrammar and @mlc-ai/web-tokenizers ship one UMD
// bundle marked `"type": "module"`, so Node runs it as ESM: the bundle finds no CommonJS `exports` and puts its exports
// on `globalThis` instead, and its Emscripten loader calls `require("url")` and reads `__filename`, both on import and
// again when it first instantiates its WebAssembly. So the two are set on `globalThis` when missing and left there:
// taking them back after the import breaks the first `Tokenizer.fromJSON()`.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

/** The exports a UMD bundle `specifier` puts on `globalThis[globalName]`. */
export async function loadUmd<T>(specifier: "@mlc-ai/web-xgrammar" | "@mlc-ai/web-tokenizers", globalName: string) {
  const host = globalThis as Record<string, unknown>;
  if (host[globalName] === undefined) {
    host.require ??= createRequire(import.meta.url);
    host.__filename ??= fileURLToPath(import.meta.url);
    await import(specifier);
  }
  const loaded = host[globalName];
  if (loaded === undefined) throw new Error(`${specifier} did not define globalThis.${globalName}`);
  return loaded as T;
}
