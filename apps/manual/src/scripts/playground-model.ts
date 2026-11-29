// The playground's local model on the page (book plan BK25). Until the playground has a model picker, the reader
// chooses a local model with one switch, the query parameter `local-model` on the chapter's address:
// `?local-model=1.7b` for Qwen3 1.7B, `?local-model=4b` for Qwen3 4B, and a bare `?local-model` for the default,
// 1.7B. Without it, the playground runs every example against its scripted model, as before.
//
// With it, only our own SDK's listings (packages/sdk) run against the local model; the other harnesses keep their
// scripted models. The first Run checks for WebGPU, starts the engine worker from the playground's manifest and loads
// the model, showing the download's progress in a status line in each of those listings' tabs. Nothing of WebLLM and
// none of the weights load before that Run. A browser without WebGPU gets the scripted model and a sentence that says
// why; any other failure is said in words, and the next Run tries again, downloading only what is missing.

import {
  type PlaygroundProgram,
  type PlaygroundRun,
  type RunModel,
  type RunOptions,
  runInFrame,
} from "../playground/host.js";
import { LocalModelClient, LocalModelError, webgpuProblem } from "../playground/local-model/client.js";
import { failureMessage } from "../playground/local-model/failures.js";
import { DEFAULT_LOCAL_MODEL, type LocalModelSpec, localModelOf } from "../playground/local-model/hosting.js";
import type { Failure } from "../playground/local-model/protocol.js";
import { megabytes, type PanelManifest } from "../playground/panel-state.js";
import { element } from "./playground-dom.js";

/** The query parameter that chooses a local model. */
export const MODEL_PARAMETER = "local-model";

/** The only harness whose listings use the local model so far. */
export const LOCAL_HARNESS = "packages/sdk";

/** How long a run against the local model may take, once the model has loaded. */
const LOCAL_TIMEOUT_MS = 300_000;

/** The local model the page's address chooses, or undefined when it chooses none or names one we do not offer. */
export function chosenModel(search: string): LocalModelSpec | undefined {
  const params = new URLSearchParams(search);
  if (!params.has(MODEL_PARAMETER)) return undefined;
  return localModelOf(params.get(MODEL_PARAMETER) || DEFAULT_LOCAL_MODEL);
}

type State =
  | { readonly kind: "idle" }
  | { readonly kind: "checking" }
  | { readonly kind: "loading"; readonly progress: number }
  | { readonly kind: "ready" }
  | { readonly kind: "scripted"; readonly why: string }
  | { readonly kind: "failed"; readonly failure: Failure };

/** The page's one local model: its state, the status lines that show it, and its worker once it starts. */
export class LocalModelSession {
  readonly spec: LocalModelSpec;
  readonly #workerUrl: string;
  readonly #lines = new Set<HTMLElement>();
  #state: State = { kind: "idle" };
  #client: LocalModelClient | undefined;
  #preparing: Promise<RunModel | undefined> | undefined;

  constructor(spec: LocalModelSpec, workerUrl: string) {
    this.spec = spec;
    this.#workerUrl = workerUrl;
  }

  /** A status line for one tab, kept up to date with the model's state. */
  statusLine(): HTMLElement {
    const line = element("p", "playground__model");
    line.setAttribute("role", "status");
    this.#lines.add(line);
    this.#render(line);
    return line;
  }

  #set(state: State): void {
    this.#state = state;
    for (const line of this.#lines) {
      if (line.isConnected) this.#render(line);
      else this.#lines.delete(line);
    }
  }

  #render(line: HTMLElement): void {
    const label = this.spec.label;
    const state = this.#state;
    const text = {
      idle: `Model: ${label}, on this device. Run downloads it once, about ${megabytes(this.spec.bytes)}, and keeps it in the browser.`,
      checking: `Model: ${label}. Checking for WebGPU…`,
      loading: `Model: ${label}. Loading: ${Math.round((state.kind === "loading" ? state.progress : 0) * 100)}%`,
      ready: `Model: ${label}, loaded on this device.`,
      scripted: state.kind === "scripted" ? state.why : "",
      failed: state.kind === "failed" ? failureMessage(state.failure, label) : "",
    }[state.kind];
    line.textContent = text;
    line.dataset.state = state.kind === "failed" ? `failed-${state.failure.kind}` : state.kind;
  }

  /**
   * The model to run against, loading it first if it has not loaded; undefined when this browser cannot run it, so
   * the run uses the scripted model. Rejects with a LocalModelError when the load fails.
   */
  prepare(): Promise<RunModel | undefined> {
    this.#preparing ??= this.#prepare().finally(() => {
      this.#preparing = undefined;
    });
    return this.#preparing;
  }

  async #prepare(): Promise<RunModel | undefined> {
    if (this.#state.kind === "scripted") return undefined;
    if (this.#client?.ready !== true) {
      this.#set({ kind: "checking" });
      const problem = await webgpuProblem();
      if (problem !== undefined) {
        this.#set({ kind: "scripted", why: failureMessage({ kind: "no-webgpu", detail: problem }, this.spec.label) });
        return undefined;
      }
      this.#client ??= new LocalModelClient(
        this.spec.key,
        () => new Worker(this.#workerUrl, { type: "module", name: "local-model" }),
      );
      this.#set({ kind: "loading", progress: 0 });
      try {
        await this.#client.load((progress) => this.#set({ kind: "loading", progress }));
      } catch (error) {
        const failure =
          error instanceof LocalModelError ? error.failure : { kind: "engine" as const, detail: String(error) };
        this.#set(
          failure.kind === "no-webgpu"
            ? { kind: "scripted", why: failureMessage(failure, this.spec.label) }
            : { kind: "failed", failure },
        );
        if (failure.kind === "no-webgpu") return undefined;
        throw new LocalModelError(failure);
      }
      this.#set({ kind: "ready" });
    }
    const client = this.#client;
    return {
      id: this.spec.id,
      label: this.spec.label,
      complete: (request, signal) => client.complete(request, signal),
    };
  }
}

/** The page's session, when the address chooses a local model and the build ships the engine. */
export function sessionFor(manifest: PanelManifest, search: string): LocalModelSession | undefined {
  const spec = chosenModel(search);
  const worker = manifest.localModel?.worker.url;
  return spec === undefined || worker === undefined ? undefined : new LocalModelSession(spec, worker);
}

/**
 * Runs `program` as runInFrame() does, against the session's local model when there is one and the listing's harness
 * uses it. A model that fails to load ends the run as an error that says why, without starting the frame.
 */
export async function runListing(
  program: string | PlaygroundProgram,
  options: RunOptions & { readonly harness: string; readonly session?: LocalModelSession | undefined },
): Promise<PlaygroundRun> {
  const { harness, session, ...rest } = options;
  if (session === undefined || harness !== LOCAL_HARNESS) return runInFrame(program, rest);
  let model: RunModel | undefined;
  try {
    model = await session.prepare();
  } catch (error) {
    const message =
      error instanceof LocalModelError ? failureMessage(error.failure, session.spec.label) : String(error);
    return { status: "error", checks: [], logs: [], error: message };
  }
  if (model === undefined) return runInFrame(program, rest);
  return runInFrame(program, { timeoutMs: LOCAL_TIMEOUT_MS, ...rest, model });
}
