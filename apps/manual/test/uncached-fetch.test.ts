import { describe, expect, it } from "vitest";
import { withoutHttpCache } from "../src/playground/local-model/uncached-fetch.js";

/** A fetch that records the cache mode each call asked for. */
function recorder() {
  const modes: (string | undefined)[] = [];
  const fetchLike = async (input: Request | string | URL, init?: RequestInit) => {
    modes.push(input instanceof Request ? input.cache : init?.cache);
    return new Response("ok");
  };
  return { modes, fetchLike };
}

describe("withoutHttpCache", () => {
  it("sends a URL with cache: reload", async () => {
    const { modes, fetchLike } = recorder();
    await withoutHttpCache(fetchLike)("https://example.test/a");
    expect(modes).toEqual(["reload"]);
  });

  it("sends a Request with cache: reload, as WebLLM does", async () => {
    const { modes, fetchLike } = recorder();
    await withoutHttpCache(fetchLike)(new Request("https://example.test/a", { method: "GET" }));
    expect(modes).toEqual(["reload"]);
  });

  it("keeps a cache mode the caller chose", async () => {
    const { modes, fetchLike } = recorder();
    const wrapped = withoutHttpCache(fetchLike);
    await wrapped("https://example.test/a", { cache: "force-cache" });
    await wrapped(new Request("https://example.test/a", { cache: "no-store" }));
    expect(modes).toEqual(["force-cache", "no-store"]);
  });
});
