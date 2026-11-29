// The page's side of the engine worker (book plan BK25). The client starts the worker the first time the reader runs
// an example with a local model, asks it to load the model, and then sends it each request a frame makes. It accepts
// only events of the protocol (protocol.ts) and drops the rest, so the frame gets nothing from the worker that is not
// a reply of the right shape.
//
// The worker lives as long as the page, so the model loads once per page. A load that fails leaves the worker running
// and the next load tries again: WebLLM keeps every weight shard it finished downloading in the browser's cache, so a
// second try fetches only the shards the first one did not finish.
import { classifyFailure } from "./failures.js";
import { type Failure, isWorkerEvent, type WorkerCommand, type WorkerEvent } from "./protocol.js";
import type { BridgeResult, ChatRequest } from "./types.js";

/** The worker as the client uses it, so a test can pass a stand-in. */
export interface WorkerLike {
  postMessage(command: WorkerCommand): void;
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  addEventListener(type: "error", listener: (event: Event) => void): void;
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
  #load:
    | { resolve: () => void; reject: (error: LocalModelError) => void; progress: (p: number, t: string) => void }
    | undefined;
  readonly #pending = new Map<number, { resolve: (result: BridgeResult) => void; reject: (error: Error) => void }>();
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
    worker.addEventListener("message", (event: MessageEvent) => {
      if (isWorkerEvent(event.data)) this.#receive(event.data);
    });
    // A worker that fails to start, such as one whose script could not load, fails what is waiting on it.
    worker.addEventListener("error", (event: Event) => {
      const message = "message" in event && typeof event.message === "string" ? event.message : "the worker failed";
      this.#failAll(classifyFailure(new TypeError(`the model's engine did not start: ${message}`)));
      this.#worker = undefined;
    });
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
    }
  }

  #failAll(failure: Failure): void {
    this.#load?.reject(new LocalModelError(failure));
    this.#load = undefined;
    for (const waiting of this.#pending.values()) waiting.reject(new LocalModelError(failure));
    this.#pending.clear();
  }

  /** Loads the model, reporting progress from 0 to 1; resolves at once when it has loaded. */
  load(onProgress: (progress: number, text: string) => void = () => {}): Promise<void> {
    if (this.#ready) return Promise.resolve();
    if (this.#load !== undefined) return Promise.reject(new Error("the model is already loading"));
    const worker = this.#connect();
    return new Promise((resolve, reject) => {
      this.#load = { resolve, reject, progress: onProgress };
      worker.postMessage({ type: "load", model: this.model });
    });
  }

  /** Answers one request from the loaded model; an aborted signal rejects with an AbortError, as fetch does. */
  complete(request: ChatRequest, signal?: AbortSignal): Promise<BridgeResult> {
    if (signal?.aborted) return Promise.reject(abortError());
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
