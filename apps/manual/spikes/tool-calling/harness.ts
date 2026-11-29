// The T81a spike's harness page. The runner (scripts/tool-calling-spike.mjs) loads one cell's engine with
// `toolSpike.load()`, then calls `toolSpike.runListing()` once per run. Each run imports a fresh copy of the listing's
// bundle, whose stand-ins send every model call through the local fetch shim to the cell's bridge, and resolves with a
// classified record once the measured chain ends, the example fails or the run times out.
import { createLocalFetch, type LocalExchange } from "../../src/playground/local-model/fetch-shim.js";
import { type Classification, classifyRun } from "./classify.js";
import { type CellSpec, type LoadedCell, loadCell } from "./engines.js";
import {
  type ExchangeRecord,
  type LoopEnd,
  type LoopRecord,
  type LoopStart,
  SPIKE_STOP,
  type SpikeRunHandle,
} from "./protocol.js";

/** One run the runner asks for. */
export interface ListingRunSpec {
  readonly listing: string;
  readonly bundle: string;
  readonly id: string;
  readonly timeoutMs: number;
}

/** What one run produced, before the runner adds the cell and the versions. */
export interface ListingRunResult extends Classification {
  readonly durationMs: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly requests: number;
  /**
   * The tool calls the model made. The rule counts a run that never calls a tool as finished when it answers, so the
   * summary also reports the runs that finished without one.
   */
  readonly toolCalls: number;
  readonly loops: readonly LoopRecord[];
  readonly exchanges: readonly ExchangeRecord[];
  readonly checks: { readonly held: number; readonly failed: number };
  readonly exampleError?: string;
}

const RAW_KEPT = 400;
const CHECK_GRACE_MS = 2_000;
// The most continueRun() resumptions the measured chain follows after an approval pause.
const MAX_RESUMES = 4;
const PAUSED = new Set(["awaiting_approval", "clarification_requested"]);

const exchangeRecord = (exchange: LocalExchange): ExchangeRecord => {
  const usage = exchange.result?.reply.usage;
  return {
    ms: Math.round(exchange.ms),
    toolCalls: exchange.result?.reply.toolCalls.length ?? 0,
    ...(exchange.result ? { finishReason: exchange.result.reply.finishReason } : {}),
    ...(usage ? { promptTokens: usage.prompt_tokens, completionTokens: usage.completion_tokens } : {}),
    ...(exchange.result?.diagnostics.parseError ? { parseError: exchange.result.diagnostics.parseError } : {}),
    ...(exchange.error ? { error: exchange.error } : {}),
    ...(exchange.result ? { raw: exchange.result.diagnostics.raw.slice(0, RAW_KEPT) } : {}),
  };
};

/** One run's state: the loops of its measured chain, the model calls and the checks. */
class SpikeRun implements SpikeRunHandle {
  readonly loops: (LoopRecord & { startedAt: number })[] = [];
  readonly exchanges: ExchangeRecord[] = [];
  readonly checks = { held: 0, failed: 0 };
  readonly signal: AbortSignal;
  readonly transport: SpikeRunHandle["transport"];
  readonly ended: Promise<void>;
  #controller = new AbortController();
  #active = 0;
  #awaitingResume = false;
  #resumes = 0;
  #closed = false;
  #end!: () => void;

  readonly modelId: string;

  constructor(modelId: string, cell: LoadedCell) {
    this.modelId = modelId;
    this.signal = this.#controller.signal;
    this.ended = new Promise((resolve) => {
      this.#end = resolve;
    });
    const fetch = createLocalFetch({
      bridge: cell.bridge,
      baseURL: "http://local-model.invalid/v1",
      onExchange: (exchange) => {
        if (!this.#closed) this.exchanges.push(exchangeRecord(exchange));
      },
    });
    this.transport = (request) => (this.#closed ? Promise.reject(new Error(SPIKE_STOP)) : fetch(request));
  }

  get closed() {
    return this.#closed;
  }

  // Checks count after the run closes too: an example makes most of its checks after its first loop.
  check(ok: boolean) {
    if (ok) this.checks.held += 1;
    else this.checks.failed += 1;
  }

  startLoop(start: LoopStart): number | undefined {
    if (this.#closed) return undefined;
    const nested = this.#active > 0;
    if (!nested && this.loops.length > 0) {
      const resumes = this.#awaitingResume && start.kind === "continue" && this.#resumes < MAX_RESUMES;
      if (!resumes) {
        this.close();
        return undefined;
      }
      this.#resumes += 1;
      this.#awaitingResume = false;
    }
    this.#active += 1;
    this.loops.push({ ...start, nested, toolResults: [], startedAt: performance.now() });
    return this.loops.length - 1;
  }

  endLoop(index: number, end: LoopEnd) {
    const loop = this.loops[index];
    if (loop === undefined || this.#closed) return;
    this.loops[index] = { ...loop, ...end, ms: Math.round(performance.now() - loop.startedAt) };
    this.#active -= 1;
    if (loop.nested || this.#active > 0) return;
    if (end.stopReason !== undefined && PAUSED.has(end.stopReason)) this.#awaitingResume = true;
    else this.close();
  }

  /** Ends the run: no more loops, checks or model calls count, and any loop still running is aborted. */
  close() {
    if (this.#closed) return;
    this.#closed = true;
    this.#controller.abort(new Error(SPIKE_STOP));
    this.#end();
  }
}

let cell: LoadedCell | undefined;
let cellSpec: CellSpec | undefined;
const log = (text: string) => console.log(`[spike] ${text}`);

globalThis.__toolSpike = { runs: new Map() };

/** Loads a cell's engine, unloading the previous one. Resolves with what the record says about the model. */
async function load(spec: CellSpec): Promise<Record<string, unknown>> {
  await cell?.unload();
  cell = undefined;
  const started = performance.now();
  cell = await loadCell(spec, log);
  cellSpec = spec;
  return { ...cell.modelInfo, loadMs: Math.round(performance.now() - started) };
}

/** Runs one listing once on the loaded cell. */
async function runListing(spec: ListingRunSpec): Promise<ListingRunResult> {
  if (cell === undefined || cellSpec === undefined) throw new Error("load a cell first");
  const run = new SpikeRun(cellSpec.model, cell);
  const runs = globalThis.__toolSpike?.runs;
  runs?.set(spec.id, run);
  const started = performance.now();
  let timedOut = false;
  let exampleError: string | undefined;
  const timer = setTimeout(() => {
    timedOut = true;
    run.close();
  }, spec.timeoutMs);
  const url = `${new URL(spec.bundle, location.href).href}?run=${encodeURIComponent(spec.id)}`;
  const settled = import(/* @vite-ignore */ url).then(
    () => run.close(),
    (error: unknown) => {
      const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      if (!run.closed && !message.includes(SPIKE_STOP)) exampleError = message;
      run.close();
    },
  );
  await run.ended;
  clearTimeout(timer);
  const durationMs = Math.round(performance.now() - started);
  // The example's checks after its measured chain run until its next loop throws; give them a moment to report.
  if (!timedOut) await Promise.race([settled, new Promise((resolve) => setTimeout(resolve, CHECK_GRACE_MS))]);
  // A copy still running after its run closed reaches a closed run and stops; its id is never reused.
  runs?.delete(spec.id);
  const loops = run.loops.map(({ startedAt: _startedAt, ...loop }) => loop);
  const observation = { timedOut, loops, exchanges: run.exchanges, ...(exampleError ? { exampleError } : {}) };
  const sum = (key: "promptTokens" | "completionTokens") =>
    run.exchanges.reduce((total, exchange) => total + (exchange[key] ?? 0), 0);
  return {
    ...classifyRun(observation),
    durationMs,
    promptTokens: sum("promptTokens"),
    completionTokens: sum("completionTokens"),
    requests: run.exchanges.length,
    toolCalls: run.exchanges.reduce((total, exchange) => total + exchange.toolCalls, 0),
    loops,
    exchanges: run.exchanges,
    checks: { ...run.checks },
    ...(exampleError ? { exampleError } : {}),
  };
}

/** What the runner reads about the page's WebGPU adapter. */
async function gpuInfo(): Promise<Record<string, unknown>> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (gpu === undefined) return { available: false, reason: "navigator.gpu is undefined" };
  const adapter = (await gpu.requestAdapter()) as { info?: Record<string, string> } | null;
  if (adapter === null) return { available: false, reason: "requestAdapter() returned null" };
  const info = adapter.info ?? {};
  return { available: true, vendor: info.vendor, architecture: info.architecture, description: info.description };
}

Object.assign(globalThis, { toolSpike: { load, runListing, gpuInfo } });
log("ready");
