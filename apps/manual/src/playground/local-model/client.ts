// The page's side of the engine worker (book plan BK25). The client starts the worker the first time the reader runs
// an example with a local model, asks it to load the model, and then sends it each request a frame makes. It accepts
// only events of the protocol (protocol.ts) and drops the rest, so the frame gets nothing from the worker that is not
// a reply of the right shape.
//
// The worker lives as long as the page, so the model loads once per page. A load that fails leaves the worker running
// and the next load tries again: WebLLM keeps every weight shard it finished downloading in the browser's cache, so a
// second try fetches only the shards the first one did not finish. A worker that fails outright, by an error event,
// is ended and forgotten, and the next load or request starts a new one, which loads the model again from that cache.
import { workerFailure } from "./failures.js";
import { type Failure, isWorkerEvent, type WorkerCommand, type WorkerEvent } from "./protocol.js";
import type { BridgeResult, ChatRequest } from "./types.js";

/** The worker as the client uses it, so a test can pass a stand-in. */
export interface WorkerLike {
  postMessage(command: WorkerCommand): void;
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  addEventListener(type: "error", listener: (event: Event) => void): void;
  removeEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  removeEventListener(type: "error", listener: (event: Event) => void): void;
  terminate(): void;
}

/** Thrown, or rejected with, when the model cannot load or a request fails. */
export class LocalModelError extends Error {
  override readonly name = "LocalModelError";
  readonly failure: Failure;
  constructor(failure: Failure) {
    super(failure.detail);
    this.failure = failure;
  }
}

const abortError = () => new DOMException("the request was aborted", "AbortError");

/** Talks to one engine worker for one model. */
export class LocalModelClient {
  readonly model: string;
  readonly #makeWorker: () => WorkerLike;
  #worker: WorkerLike | undefined;
  #ready = false;
  // Whether the model ever loaded, so a request after a failed worker loads it again instead of failing as unloaded.
  #loaded = false;
  // The load in flight, which a request waits on instead of starting a second one.
  #loading: Promise<void> | undefined;
  #load:
    | { resolve: () => void; reject: (error: LocalModelError) => void; progress: (p: number, t: string) => void }
    | undefined;
  readonly #pending = new Map<number, { resolve: (result: BridgeResult) => void; reject: (error: Error) => void }>();
  // The cache questions in flight, answered in the order they were sent, since the worker runs one command at a time.
  readonly #asks: { resolve: (cached: boolean) => void; reject: (error: LocalModelError) => void }[] = [];
  readonly #removals: { resolve: () => void; reject: (error: LocalModelError) => void }[] = [];
  #nextId = 0;

  constructor(model: string, makeWorker: () => WorkerLike) {
    this.model = model;
    this.#makeWorker = makeWorker;
  }

  /** Whether the model has loaded. */
  get ready(): boolean {
    return this.#ready;
  }

  #connect(): WorkerLike {
    if (this.#worker !== undefined) return this.#worker;
    const worker = this.#makeWorker();
    const onMessage = (event: MessageEvent) => {
      if (this.#worker === worker && isWorkerEvent(event.data)) this.#receive(event.data);
    };
    // A worker that fails, such as one whose script could not load or one that threw outside a request, holds no
    // model the client can trust. The client ends it, forgets the model, and fails what is waiting on it, so the next
    // load or request starts a new worker.
    const onError = (event: Event) => {
      const message = "message" in event && typeof event.message === "string" ? event.message : "no reason given";
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      worker.terminate();
      this.#worker = undefined;
      this.#ready = false;
      this.#failAll(workerFailure(message));
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    this.#worker = worker;
    return worker;
  }

  #receive(event: WorkerEvent): void {
    switch (event.type) {
      case "progress":
        this.#load?.progress(event.progress, event.text);
        return;
      case "ready":
        if (event.model !== this.model) return;
        this.#ready = true;
        this.#loaded = true;
        this.#load?.resolve();
        this.#load = undefined;
        return;
      case "load-failed":
        this.#load?.reject(new LocalModelError(event.failure));
        this.#load = undefined;
        return;
      case "reply":
        this.#pending.get(event.id)?.resolve(event.result);
        this.#pending.delete(event.id);
        return;
      case "failed":
        this.#pending.get(event.id)?.reject(new LocalModelError(event.failure));
        this.#pending.delete(event.id);
        return;
      case "cached":
        if (event.model === this.model) this.#asks.shift()?.resolve(event.cached);
        return;
      case "removed":
        if (event.model === this.model) this.#removals.shift()?.resolve();
        return;
      case "remove-failed":
        if (event.model === this.model) this.#removals.shift()?.reject(new LocalModelError(event.failure));
        return;
    }
  }

  #failAll(failure: Failure): void {
    this.#load?.reject(new LocalModelError(failure));
    this.#load = undefined;
    for (const waiting of this.#pending.values()) waiting.reject(new LocalModelError(failure));
    this.#pending.clear();
    for (const waiting of this.#asks.splice(0)) waiting.reject(new LocalModelError(failure));
    for (const waiting of this.#removals.splice(0)) waiting.reject(new LocalModelError(failure));
  }

  /** Whether the browser's cache holds all of the model's weights; asking fetches nothing. */
  cached(): Promise<boolean> {
    const worker = this.#connect();
    return new Promise((resolve, reject) => {
      this.#asks.push({ resolve, reject });
      worker.postMessage({ type: "has", model: this.model });
    });
  }

  /** Deletes every file of the model from the browser's cache, unloading it first, so the next load downloads it. */
  remove(): Promise<void> {
    const worker = this.#connect();
    this.#ready = false;
    this.#loaded = false;
    return new Promise((resolve, reject) => {
      this.#removals.push({ resolve, reject });
      worker.postMessage({ type: "remove", model: this.model });
    });
  }

  /** Ends the worker and fails whatever waits on it, so another model can have the GPU. */
  dispose(): void {
    const worker = this.#worker;
    if (worker === undefined) return;
    this.#worker = undefined;
    this.#ready = false;
    this.#loaded = false;
    worker.terminate();
    this.#failAll({ kind: "engine", detail: "the playground switched to another model" });
  }

  /** Loads the model, reporting progress from 0 to 1; resolves at once when it has loaded. */
  load(onProgress: (progress: number, text: string) => void = () => {}): Promise<void> {
    if (this.#ready) return Promise.resolve();
    if (this.#load !== undefined) return Promise.reject(new Error("the model is already loading"));
    const worker = this.#connect();
    const loading = new Promise<void>((resolve, reject) => {
      this.#load = { resolve, reject, progress: onProgress };
      worker.postMessage({ type: "load", model: this.model });
    }).finally(() => {
      if (this.#loading === loading) this.#loading = undefined;
    });
    this.#loading = loading;
    return loading;
  }

  /**
   * Waits for the load in flight, or starts one, and gives up at once when `signal` aborts: the load goes on for the
   * next request, but this one fails without waiting for it.
   */
  #untilLoaded(signal?: AbortSignal): Promise<void> {
    const loading = this.#loading ?? this.load();
    if (signal === undefined) return loading;
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(abortError());
      signal.addEventListener("abort", onAbort, { once: true });
      loading.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
    });
  }

  /**
   * Answers one request from the model. It waits for a load in flight, and loads the model again when a failed worker
   * took it away. A signal that aborts during that wait rejects at once with a LocalModelError; one that aborts before
   * or after it rejects with an AbortError, as fetch does.
   */
  async complete(request: ChatRequest, signal?: AbortSignal): Promise<BridgeResult> {
    if (signal?.aborted) throw abortError();
    if (!this.#ready && (this.#loaded || this.#loading !== undefined)) await this.#untilLoaded(signal);
    if (signal?.aborted) throw abortError();
    const worker = this.#connect();
    this.#nextId += 1;
    const id = this.#nextId;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        worker.postMessage({ type: "abort", id });
        this.#pending.delete(id);
        reject(abortError());
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      const settle =
        <T>(fn: (value: T) => void) =>
        (value: T) => {
          signal?.removeEventListener("abort", onAbort);
          fn(value);
        };
      this.#pending.set(id, { resolve: settle(resolve), reject: settle(reject) });
      worker.postMessage({ type: "complete", id, request });
    });
  }
}

/** Why this browser cannot run a local model, or undefined when it can: WebGPU with 16-bit floats, which q4f16 needs. */
export async function webgpuProblem(gpu: unknown = (globalThis.navigator as { gpu?: unknown } | undefined)?.gpu) {
  const api = gpu as
    | { requestAdapter?: () => Promise<{ features?: { has(name: string): boolean } } | null> }
    | undefined;
  if (typeof api?.requestAdapter !== "function") return "this browser has no WebGPU";
  let adapter: Awaited<ReturnType<NonNullable<typeof api.requestAdapter>>>;
  try {
    adapter = await api.requestAdapter();
  } catch {
    adapter = null;
  }
  if (adapter === null) return "WebGPU found no GPU to use";
  if (adapter.features?.has("shader-f16") !== true) return "the GPU has no 16-bit float support (shader-f16)";
  return undefined;
}
