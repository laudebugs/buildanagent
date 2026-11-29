import assert from "node:assert/strict";
import { test } from "vitest";
import { type FetchLike, OfflineWorker } from "../src/offline/worker.js";
import { buildOf, FakeCaches, FakeNetwork, ORIGIN, ok, request } from "./offline-fakes.js";

// The offline worker against the playground's local model (book plan BK25, ADR 0059). WebLLM keeps the model in the
// Cache API under its own names, and the engine worker fetches the weights and the model library from other origins,
// through redirects to a CDN. The offline worker must leave all of it alone: it never stores or serves a cross-origin
// request, and an update's cleanup deletes only caches whose names start with `manual-`.

// The caches WebLLM 0.2.89 opens (lib/index.js): its model, config and library scopes, and tvmjs's hash metadata.
const MODEL_CACHES = ["webllm/model", "webllm/config", "webllm/wasm", "tvmjs-cos-hash-meta"];

const REVISION = "80b3abcec6c3b3f5355dc0cc99cc4fb578f192bc";
const WEIGHTS = `https://huggingface.co/mlc-ai/Qwen3-1.7B-q4f16_1-MLC/resolve/${REVISION}/params_shard_0.bin`;
const CDN = "https://us.aws.cdn.hf.co/xet-bridge-us/6813257d6d5c6d53fc306cfc/bc269b75";
const LIBRARY =
  "https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/base/Qwen3-1.7B-q4f16_1_cs1k-webgpu.wasm";
// A cross-origin URL whose path is a file of the build: only the origin check keeps the worker from answering it.
const LOOKALIKE = "https://huggingface.co/tools/";

const TEXTS = {
  "/": '<meta name="manual-build" content="b1"><h1>Contents</h1>',
  "/offline/": "<h1>You're offline</h1>",
  "/tools/": "<h1>Tools</h1>",
  "/_astro/BaseLayout.abc.css": "body{}",
};
const SHELL = ["/", "/offline/", "/_astro/BaseLayout.abc.css"];

async function setup() {
  const caches = new FakeCaches();
  for (const name of MODEL_CACHES) {
    await (await caches.open(name)).put(name === "webllm/wasm" ? LIBRARY : WEIGHTS, ok("model bytes"));
  }
  await (await caches.open("manual-b0")).put(`${ORIGIN}/tools/`, ok("<h1>An older build</h1>"));
  const network = new FakeNetwork(
    Object.fromEntries(Object.entries(TEXTS).map(([path, text]) => [path, () => ok(text)])),
  );
  const worker = new OfflineWorker(buildOf("b1", TEXTS, SHELL), {
    origin: ORIGIN,
    caches,
    fetch: network.fetch,
    delay: () => new Promise(() => undefined),
  });
  const pending: Promise<unknown>[] = [];
  const event = (req: Request, clientId = "engine-worker"): FetchLike => ({
    request: req,
    clientId,
    waitUntil: (promise) => pending.push(promise),
  });
  const settle = async () => {
    while (pending.length) await pending.shift();
  };
  /** Every cache that holds `url`, by name. */
  const holders = async (url: string) => {
    const found: string[] = [];
    for (const name of await caches.keys())
      if ((await (await caches.open(name)).match(url)) !== undefined) found.push(name);
    return found.sort();
  };
  return { caches, network, worker, event, settle, holders };
}

test("a fetch for cross-origin weights, their CDN or the model library is left to the browser and never stored", async () => {
  const { worker, network, event, settle, holders } = await setup();
  await worker.install();
  await worker.activate();
  const before = network.requests.length;
  for (const url of [WEIGHTS, CDN, LIBRARY, LOOKALIKE]) {
    assert.equal(worker.handleFetch(event(request(url))), null, url);
    assert.equal(worker.handleFetch(event(request(url, { navigate: true }), "")), null, `${url} as a page`);
  }
  await settle();
  assert.equal(network.requests.length, before, "the worker fetched nothing itself");
  assert.deepEqual(await holders(WEIGHTS), ["tvmjs-cos-hash-meta", "webllm/config", "webllm/model"]);
  assert.deepEqual(await holders(LIBRARY), ["webllm/wasm"]);
  assert.deepEqual(await holders(CDN), [], "nothing stored the CDN's bytes");
  assert.deepEqual(await holders(LOOKALIKE), [], "nothing stored the lookalike page");
  assert.equal(worker.keyFor(LOOKALIKE), null, "a listed path on another origin has no key");
});

test("an update's cleanup deletes the older manual- cache and leaves every model cache and its bytes", async () => {
  const { caches, worker } = await setup();
  await worker.install();
  await worker.activate();
  assert.deepEqual([...caches.stores.keys()].sort(), ["manual-b1", ...MODEL_CACHES].sort());
  for (const name of MODEL_CACHES) {
    const cache = caches.stores.get(name);
    const url = name === "webllm/wasm" ? LIBRARY : WEIGHTS;
    assert.equal(await (await cache?.match(url))?.text(), "model bytes", name);
  }
  assert.deepEqual(await (await caches.open("manual-b1")).match(WEIGHTS), undefined, "no weights were carried over");
});
