// Removing a model from the browser's cache (book plan BK25). WebLLM 0.2.89 keeps a model in three Cache API caches,
// named by scope: `webllm/model` for the weight shards, `tensor-cache.json` and the tokenizer, `webllm/config` for
// `mlc-chat-config.json`, and `webllm/wasm` for the compiled library, each file keyed by the URL it came from
// (lib/index.js, ArtifactCache). Its deleteModelAllInfoInCache() removes them, but it reads `tensor-cache.json`
// through fetchWithCache() to list the shards, which downloads that file when the cache lacks it, as it does after a
// download that stopped early. removeCachedModel() therefore calls it only when the list is cached, and then sweeps
// every scope for keys still under the model's own address, such as the shards of an interrupted download, so a
// removal never fetches anything and leaves nothing of the model behind.
import type { PrebuiltRecord } from "./hosting.js";

/** WebLLM's three cache scopes. */
export const CACHE_SCOPES = ["webllm/model", "webllm/config", "webllm/wasm"] as const;

/** The parts of the Cache API a removal uses, so a test can pass a fake one. */
export interface CacheStorageLike {
  open(name: string): Promise<{
    match(request: string): Promise<unknown>;
    keys(): Promise<readonly { readonly url: string }[]>;
    delete(request: string): Promise<boolean>;
  }>;
}

/** The base URL WebLLM keys a model's files under: the record's `model`, ending in a slash. */
export const modelBase = (record: PrebuiltRecord): string =>
  new URL(record.model.endsWith("/") ? record.model : `${record.model}/`).href;

/** Whether `key` belongs to the model of `record`: a file under its base URL, or its library. */
export const belongsTo = (key: string, record: PrebuiltRecord): boolean =>
  key.startsWith(modelBase(record)) || key === record.model_lib;

/**
 * Deletes every cached file of the model `record` describes. `deleteAll` is WebLLM's deleteModelAllInfoInCache for
 * this record; it runs only when the shard list is cached, and the sweep after it removes whatever it left.
 */
export async function removeCachedModel(
  record: PrebuiltRecord,
  storage: CacheStorageLike,
  deleteAll: () => Promise<void>,
): Promise<void> {
  const models = await storage.open("webllm/model");
  if ((await models.match(new URL("tensor-cache.json", modelBase(record)).href)) !== undefined) await deleteAll();
  for (const scope of CACHE_SCOPES) {
    const cache = await storage.open(scope);
    for (const request of await cache.keys()) {
      if (belongsTo(request.url, record)) await cache.delete(request.url);
    }
  }
}
