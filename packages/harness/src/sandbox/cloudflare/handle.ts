/**
 * One provisioned Cloudflare sandbox, as a `Sandbox`. Every command runs with only the variables it was given plus the
 * CA variables, because the container's CA is in the system bundle but Node and Python read their own. The file calls
 * resolve each path inside the container and check it against the policy's roots. The read-back reports the hosts the
 * registered intercepts reach, from the backend's own record of each registration, because Cloudflare reports none.
 */
import { HarnessError } from "../../errors.js";
import { ConfirmedSandbox } from "../confirmed.js";
import { SandboxDeniedError } from "../errors.js";
import { checkCommand, checkOptions } from "../exec-checks.js";
import { normalize, parentOf } from "../posix-paths.js";
import { RemoteRoots } from "../remote-roots.js";
import type { ExecOptions, ExecResult, Sandbox, SandboxPolicy } from "../types.js";
import type { CloudflareContainerLike, CloudflareFilesLike } from "./container.js";
import { allowedByIntercepts, type CloudflareIntercept } from "./intercepts.js";
import { type CappedText, readCapped } from "./output.js";

/** The per-container CA the HTTPS intercepts sign with, which appears once an HTTPS intercept is registered. */
export const CLOUDFLARE_CA_PATH = "/etc/cloudflare/certs/cloudflare-containers-ca.crt";
const BUNDLE = "/etc/ssl/certs/ca-certificates.crt";
const SYSTEM = "/etc/ssl/certs/ca-certificates.system.crt";

/**
 * The trust step of Cloudflare's "Move outbound rules" page: keep a copy of the image's bundle once, wait up to 10 s for
 * the container's CA, then write the bundle from the copy and the CA. It rebuilds from the copy, so a container that
 * starts from a snapshot drops the previous container's CA.
 */
export const CLOUDFLARE_TRUST_COMMAND: readonly string[] = [
  "sh",
  "-c",
  `[ -e ${SYSTEM} ] || { cp ${BUNDLE} ${SYSTEM}.tmp && mv ${SYSTEM}.tmp ${SYSTEM}; }
timeout 10 sh -c 'until [ -s ${CLOUDFLARE_CA_PATH} ]; do sleep 0.1; done' && cat ${SYSTEM} ${CLOUDFLARE_CA_PATH} >${BUNDLE}.tmp && mv ${BUNDLE}.tmp ${BUNDLE}`,
];

/** The variables every command gets once the CA is trusted: Node reads only its own list, and Python's `requests` too. */
export const CLOUDFLARE_CA_ENV: Readonly<Record<string, string>> = {
  NODE_EXTRA_CA_CERTS: CLOUDFLARE_CA_PATH,
  REQUESTS_CA_BUNDLE: BUNDLE,
};

const DEFAULT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const SIGKILL = 9;
const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** What a handle is built from. */
export interface CloudflareHandleState {
  readonly container: CloudflareContainerLike;
  readonly files: CloudflareFilesLike;
  /** The workspace root, which relative paths resolve against. */
  readonly root: string;
  readonly requested: SandboxPolicy;
  /** The intercepts that registered, in order. */
  readonly registered: readonly CloudflareIntercept[];
  /** Whether the trust step ran, so every command gets the CA variables. */
  readonly trusted: boolean;
}

/** A command that is still running, which `dispose()` ends. */
interface Running {
  cancel(): void;
}

const disposedError = () => new HarnessError("sandbox_disposed", "the sandbox was disposed");

/** Runs a call to the container, and turns its failure into `sandbox_io_failed`. */
async function call<T>(what: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof HarnessError) throw error;
    throw new HarnessError("sandbox_io_failed", `the Cloudflare container's ${what} failed`, { cause: error });
  }
}

/** Runs a helper program outside the caller's environment and resolves with its standard output, or throws. */
export async function runHelper(container: CloudflareContainerLike, command: string[]): Promise<string> {
  const output = await call(command[0] ?? "command", async () => {
    const started = await container.exec(command, { env: {}, cwd: "/" });
    return started.output();
  });
  if (output.exitCode !== 0) {
    throw new HarnessError("sandbox_io_failed", `the container's ${command[0]} exited with ${output.exitCode}`);
  }
  return new TextDecoder().decode(output.stdout);
}

/** Whether an error from `Files` says the file is missing. */
const isMissing = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === "ENOENT";

/** How a command ended: on its own, at its timeout, by the caller's signal, or by `dispose()` or a lost container. */
type Outcome = "done" | "timeout" | "abort" | "cancelled";

/** Waits for the first of the command's end, its timeout, the caller's signal and `cancelled`, then removes them all. */
async function firstOutcome(
  finished: Promise<unknown>,
  options: ExecOptions,
  cancelled: AbortSignal,
): Promise<Outcome> {
  const cleanups: (() => void)[] = [];
  const outcome = await new Promise<Outcome>((resolve) => {
    finished.then(
      () => resolve("done"),
      () => resolve("done"),
    );
    if (options.timeoutMs !== undefined) {
      const timer = setTimeout(() => resolve("timeout"), options.timeoutMs);
      cleanups.push(() => clearTimeout(timer));
    }
    for (const [signal, kind] of [
      [options.signal, "abort"],
      [cancelled, "cancelled"],
    ] as const) {
      const listener = () => resolve(kind);
      if (signal.aborted) listener();
      signal.addEventListener("abort", listener, { once: true });
      cleanups.push(() => signal.removeEventListener("abort", listener));
    }
  });
  for (const cleanup of cleanups) cleanup();
  return outcome;
}

// How long a killed command's streams may take to end before its timeout result is returned without them.
const KILL_WAIT_MS = 5_000;

/** What a killed command printed, if its streams end soon after the kill, or nothing. */
async function bounded(finished: Promise<readonly [CappedText, CappedText, number]>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const empty = { text: "", truncated: false };
  const late = new Promise<readonly [CappedText, CappedText]>((resolve) => {
    timer = setTimeout(() => resolve([empty, empty]), KILL_WAIT_MS);
  });
  const kept = await Promise.race([finished.catch(() => [empty, empty] as const), late]);
  if (timer !== undefined) clearTimeout(timer);
  return kept;
}

/** A finished command's result. */
function result(exitCode: number, stdout: CappedText, stderr: CappedText): ExecResult {
  const truncated = stdout.truncated || stderr.truncated;
  return { exitCode, stdout: stdout.text, stderr: stderr.text, ...(truncated ? { truncated: true } : {}) };
}

/** The result of a command stopped at its timeout, with what it printed before. */
function timedOut(kept: readonly [CappedText, CappedText, ...unknown[]], timeoutMs: number): ExecResult {
  const [stdout, stderr] = kept;
  const base = result(124, stdout, stderr);
  return { ...base, stderr: `${"stderr" in base ? base.stderr : ""}timed out after ${timeoutMs} ms\n`, timedOut: true };
}

/** A provisioned Cloudflare sandbox. */
export class CloudflareSandbox extends ConfirmedSandbox implements Sandbox {
  readonly #state: CloudflareHandleState;
  #disposed = false;
  #lost = false;
  #disposing: Promise<void> | undefined;
  readonly #running = new Set<Running>();
  readonly #roots: RemoteRoots;

  constructor(state: CloudflareHandleState) {
    super();
    this.#state = state;
    this.#roots = new RemoteRoots({
      root: state.root,
      policy: state.requested,
      realPath: async (path) => {
        const printed = await runHelper(state.container, ["realpath", "-m", "--", path]);
        return normalize(printed.replace(/\n$/, ""));
      },
      live: () => this.#live(),
    });
  }

  /** Marks the container as stopped on its own, so every later call fails instead of starting it again. */
  markLost(): void {
    this.#lost = true;
    for (const running of [...this.#running]) running.cancel();
  }

  #live(): void {
    if (this.#disposed) throw disposedError();
    if (this.#lost) throw new HarnessError("sandbox_io_failed", "the Cloudflare container stopped");
  }

  /** Makes the roots and the workspace, and records their real paths. Run once, before the sandbox is handed out. */
  async prepareRoots(): Promise<void> {
    await runHelper(this.#state.container, ["mkdir", "-p", "--", ...this.#roots.folders()]);
    await this.#roots.prepare();
  }

  async readFile(path: string): Promise<Uint8Array> {
    this.#live();
    const real = await this.#roots.allowed(path, "filesystem_read");
    try {
      const response = await this.#state.files.readFile(real);
      const data = new Uint8Array(await response.arrayBuffer());
      this.#live();
      return data;
    } catch (error) {
      if (isMissing(error)) throw new HarnessError("sandbox_not_found", `no file at ${path}`);
      if (error instanceof HarnessError) throw error;
      throw new HarnessError("sandbox_io_failed", "the Cloudflare container's file read failed", { cause: error });
    }
  }

  async writeFile(path: string, data: Uint8Array): Promise<void> {
    this.#live();
    if (!(data instanceof Uint8Array)) throw new HarnessError("invalid_sandbox_options", "file data is a Uint8Array");
    const real = await this.#roots.allowed(path, "filesystem_write");
    await runHelper(this.#state.container, ["mkdir", "-p", "--", parentOf(real)]);
    this.#live();
    await call("file write", () => this.#state.files.writeFile(real, data));
  }

  /** The command's environment: its own variables, then the CA variables, which no caller may point elsewhere. */
  #environment(env: Readonly<Record<string, string>>): Record<string, string> {
    for (const [name, value] of Object.entries(env ?? {})) {
      if (!VARIABLE_NAME.test(name) || typeof value !== "string" || value.includes("\0")) {
        throw new HarnessError("invalid_sandbox_options", `${JSON.stringify(name)} is not a usable variable`);
      }
    }
    return { ...env, ...(this.#state.trusted ? CLOUDFLARE_CA_ENV : {}) };
  }

  async exec(command: readonly string[], options: ExecOptions): Promise<ExecResult> {
    this.#live();
    checkCommand(command);
    checkOptions(options);
    options.signal.throwIfAborted();
    const env = this.#environment(options.env);
    let cwd: string;
    try {
      cwd =
        options.cwd === undefined
          ? normalize(this.#state.root)
          : await this.#roots.allowed(options.cwd, "filesystem_read");
    } catch (error) {
      if (error instanceof SandboxDeniedError) return { denied: error.denial };
      throw error;
    }
    this.#live();
    options.signal.throwIfAborted();
    return this.#run([...command], env, cwd, options);
  }

  /** Starts the command, and settles at its end, its timeout, the caller's abort or `dispose()`. */
  async #run(command: string[], env: Record<string, string>, cwd: string, options: ExecOptions): Promise<ExecResult> {
    const limit = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
    const cancelled = new AbortController();
    const entry: Running = { cancel: () => cancelled.abort() };
    this.#running.add(entry);
    try {
      const child = await call("command start", () =>
        this.#state.container.exec(command, { env, cwd, signal: cancelled.signal }),
      );
      const finished = Promise.all([readCapped(child.stdout, limit), readCapped(child.stderr, limit), child.exitCode]);
      const outcome = await firstOutcome(finished, options, cancelled.signal);
      if (outcome !== "done") child.kill(SIGKILL);
      if (outcome === "abort") throw options.signal.reason;
      if (outcome === "cancelled") throw disposedError();
      if (outcome === "timeout") return timedOut(await bounded(finished), options.timeoutMs ?? 0);
      const [stdout, stderr, exitCode] = await call("command", () => finished);
      return result(exitCode, stdout, stderr);
    } finally {
      this.#running.delete(entry);
    }
  }

  /**
   * The policy this sandbox applies: the hosts its registered intercepts reach, with internet off, and the roots from
   * the backend's own record, because the container holds neither in a form it can report.
   */
  async readBack(): Promise<SandboxPolicy> {
    this.#live();
    const { requested, registered } = this.#state;
    return {
      readRoots: [...requested.readRoots],
      writeRoots: [...requested.writeRoots],
      network: { allow: allowedByIntercepts(registered), deny: [...requested.network.deny] },
    };
  }

  /** The handle as JSON: nothing of the container, so a serialized session never carries it. */
  toJSON(): { backend: "cloudflare" } {
    return { backend: "cloudflare" };
  }

  /** Ends every running command and destroys the container. Every call gets the first call's promise. */
  dispose(): Promise<void> {
    if (this.#disposing === undefined) {
      this.#disposed = true;
      for (const running of [...this.#running]) running.cancel();
      this.#disposing = call("destroy", () => this.#state.container.destroy());
    }
    return this.#disposing;
  }
}
