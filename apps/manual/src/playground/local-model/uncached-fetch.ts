// A `fetch` for the engine worker that skips the browser's HTTP cache for model files (book plan BK25). WebLLM stores
// each file it downloads in the Cache API, so the HTTP cache adds nothing for them. It can do harm: Hugging Face's CDN
// once answered a request with a CORS header for the wrong origin, the browser kept that answer, and every retry
// reused it and failed the same way until the entry expired. `cache: "reload"` fetches from the network and stores the
// fresh answer, so a retry replaces a bad one.

/** The `fetch` this wraps, as the engine worker has it. */
export type FetchLike = (input: Request | string | URL, init?: RequestInit) => Promise<Response>;

/** `fetchLike`, with every request that names no cache mode sent as `cache: "reload"`. */
export function withoutHttpCache(fetchLike: FetchLike): FetchLike {
  return (input, init) => {
    if (init?.cache !== undefined) return fetchLike(input, init);
    if (input instanceof Request && init === undefined) {
      return fetchLike(input.cache === "default" ? new Request(input, { cache: "reload" }) : input);
    }
    return fetchLike(input, { ...init, cache: "reload" });
  };
}
