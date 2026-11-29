// Removing a model from the browser's cache (book plan BK25). WebLLM 0.2.89 keeps a model in three Cache API caches,
// named by scope: `webllm/model` for the weight shards, `tensor-cache.json` and the tokenizer, `webllm/config` for
// `mlc-chat-config.json`, and `webllm/wasm` for the compiled library, each file keyed by the URL it came from
// (lib/index.js, ArtifactCache). Its deleteModelAllInfoInCache() removes them, but it reads `tensor-cache.json`
// through fetchWithCache() to list the shards, which downloads that file when the cache lacks it, as it does after a
// download that stopped early. removeCachedModel() therefore calls it only when the list is cached, and then sweeps
// every scope for keys still under the model's own address, such as the shards of an interrupted download, so a
// removal never fetches anything and leaves nothing of the model behind. The sweep also takes the model's files at any
// other revision and its library at any other commit, which an earlier pin left behind, and nothing else: another
// model's keys and the book's own `manual-` caches stay.
//
// hasCachedModel() answers whether a load would find everything in the cache. WebLLM's hasModelInCache() checks only
// `tensor-cache.json` and the shards, so a download that stopped before the library, the chat config or the tokenizer
// would read as ready, and the next Run would download them without asking. It reads only the Cache API, never the
// network.
import type { PrebuiltRecord } from "./hosting.js";

/** WebLLM's three cache scopes. */
export const CACHE_SCOPES = ["webllm/model", "webllm/config", "webllm/wasm"] as const;

/** The parts of the Cache API a removal uses, so a test can pass a fake one. */
export interface CacheStorageLike {
  open(name: string): Promise<{
    match(request: string): Promise<{ json(): Promise<unknown> } | undefined>;
    keys(): Promise<readonly { readonly url: string }[]>;
    delete(request: string): Promise<boolean>;
  }>;
}

/** The base URL WebLLM keys a model's files under: the record's `model`, ending in a slash. */
export const modelBase = (record: PrebuiltRecord): string =>
  new URL(record.model.endsWith("/") ? record.model : `${record.model}/`).href;

/** The model's repository on its host, at every revision: the base URL up to `resolve/`, as `<weights><id>/`. */
const repositoryOf = (record: PrebuiltRecord): string => {
  const base = modelBase(record);
  const at = base.indexOf("/resolve/");
  return at === -1 ? base : base.slice(0, at + 1);
};

/** Whether `key` is the model's library at any commit: a `web-llm-models/` URL on its host ending in its file name. */
const isLibraryOf = (key: string, record: PrebuiltRecord): boolean => {
  const library = new URL(record.model_lib);
  const name = library.pathname.slice(library.pathname.lastIndexOf("/") + 1);
  let url: URL;
  try {
    url = new URL(key);
  } catch {
    return false;
  }
  return (
    url.origin === library.origin && url.pathname.includes("/web-llm-models/") && url.pathname.endsWith(`/${name}`)
  );
};

/**
 * Whether `key` belongs to the model of `record`: a file of its repository at any revision, or its library at any
 * commit. The repository ends in a slash, so another model whose id starts with this one's never matches.
 */
export const belongsTo = (key: string, record: PrebuiltRecord): boolean =>
  key.startsWith(repositoryOf(record)) || key === record.model_lib || isLibraryOf(key, record);

/** The tokenizer files a load reads for `record`: those its hashes name, else `tokenizer.json`. */
const tokenizerFiles = (record: PrebuiltRecord): string[] => {
  const integrity = record.integrity as { tokenizer?: Record<string, string> } | undefined;
  const names = Object.keys(integrity?.tokenizer ?? {});
  return names.length > 0 ? names : ["tokenizer.json"];
};

/**
 * Whether the cache holds every file a load of `record` reads: the shard list and each shard it names, the tokenizer,
 * the chat config and the library. It reads the shard list from the cache and never fetches.
 */
export async function hasCachedModel(record: PrebuiltRecord, storage: CacheStorageLike): Promise<boolean> {
  const base = modelBase(record);
  const models = await storage.open("webllm/model");
  const list = await models.match(new URL("tensor-cache.json", base).href);
  if (list === undefined) return false;
  const parsed = (await list.json().catch(() => undefined)) as { records?: unknown } | undefined;
  if (!Array.isArray(parsed?.records)) return false;
  const shards = parsed.records.map((entry) => (entry as { dataPath?: unknown }).dataPath);
  if (!shards.every((path): path is string => typeof path === "string")) return false;
  const wanted: [string, string][] = [
    ...shards.map((path): [string, string] => ["webllm/model", new URL(path, base).href]),
    ...tokenizerFiles(record).map((name): [string, string] => ["webllm/model", new URL(name, base).href]),
    ["webllm/config", new URL("mlc-chat-config.json", base).href],
    ["webllm/wasm", record.model_lib],
  ];
  for (const [scope, url] of wanted) {
    if ((await (await storage.open(scope)).match(url)) === undefined) return false;
  }
  return true;
}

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
