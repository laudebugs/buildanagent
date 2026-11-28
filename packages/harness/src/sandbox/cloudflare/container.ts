/**
 * The parts of the Durable Object Container API and of `@cloudflare/sandbox`'s `Files` that the Cloudflare backend
 * uses, as small interfaces. A Durable Object's `ctx.container`, `new Files(ctx.container)` and a `ctx.exports`
 * binding have these shapes, so the backend imports neither Cloudflare's types nor its runtime, and tests pass
 * in-process fakes of the same interfaces.
 */

/** A Worker binding that outbound traffic is sent to, such as `ctx.exports.HarnessEgress({ props })`. */
export interface CloudflareFetcherLike {
  /** Serves one request from the container. */
  fetch(request: Request): Promise<Response>;
}

/** What a command in the container ended with, as `ExecProcess.output()` reports it. */
export interface CloudflareExecOutput {
  readonly stdout: ArrayBuffer;
  readonly stderr: ArrayBuffer;
  readonly exitCode: number;
}

/** A command started in the container with `exec()`. */
export interface CloudflareProcessLike {
  /** The command's standard output, or `null` when it was not piped. */
  readonly stdout: ReadableStream<Uint8Array> | null;
  /** The command's standard error, or `null` when it was not piped. */
  readonly stderr: ReadableStream<Uint8Array> | null;
  /** Resolves with the exit code once the command ends. */
  readonly exitCode: Promise<number>;
  /** Waits for the command and resolves with all of its output. */
  output(): Promise<CloudflareExecOutput>;
  /** Sends the command a signal by number, such as 9 for `SIGKILL`. */
  kill(signal?: number): void;
}

/** The options the backend passes to `exec()`. */
export interface CloudflareExecOptions {
  /** The command's whole environment, besides `PATH` and `HOME`, which the container gives every command. */
  readonly env: Record<string, string>;
  /** The absolute working directory. */
  readonly cwd: string;
  /** Ends the command when aborted. */
  readonly signal?: AbortSignal;
}

/** A container instance type, as the Durable Object Container API names them. */
export type CloudflareInstanceType = "lite" | "basic" | "standard-1" | "standard-2" | "standard-3" | "standard-4";

/**
 * What the backend passes to `start()`: internet off always, and the image and instance type when the options name
 * them. Leaving `image` out starts the container's default image.
 */
export type CloudflareStartOptions = {
  readonly enableInternet: false;
  readonly instance?: CloudflareInstanceType;
} & ({ readonly image: string } | { readonly image?: never });

/** A Durable Object's container, `ctx.container`, as the backend uses it. */
export interface CloudflareContainerLike {
  /** Whether the container is running. */
  readonly running: boolean;
  /** Starts the container. It returns at once, and the container comes up in the background. */
  start(options: CloudflareStartOptions): void;
  /** Resolves or rejects when the container stops. */
  monitor(): Promise<unknown>;
  /** Stops the container and removes it. */
  destroy(reason?: unknown): Promise<void>;
  /** Runs a command, with no shell, and resolves once it has started. */
  exec(command: string[], options: CloudflareExecOptions): Promise<CloudflareProcessLike>;
  /** Sends HTTPS to `target`, after terminating its TLS with the container's own CA, to `binding`. */
  interceptOutboundHttps(target: string, binding: CloudflareFetcherLike): Promise<void>;
  /** Sends plain HTTP to `target` to `binding`. */
  interceptOutboundHttp(target: string, binding: CloudflareFetcherLike): Promise<void>;
  /** Sends every plain-HTTP request to `binding`. */
  interceptAllOutboundHttp(binding: CloudflareFetcherLike): Promise<void>;
}

/**
 * Storage that outlives the Durable Object's memory, as the backend uses it: a Durable Object's `ctx.storage` has this
 * shape. The backend keeps one key in it, the egress policy whose intercepts the container holds.
 */
export interface CloudflareStorageLike {
  /** Resolves with the value stored under `key`, or `undefined`. */
  get(key: string): Promise<unknown>;
  /** Stores `value` under `key`. */
  put(key: string, value: string): Promise<void>;
}

/** `@cloudflare/sandbox`'s `Files`, as the backend uses it: `new Files(ctx.container)` has this shape. */
export interface CloudflareFilesLike {
  /** Resolves with the file's bytes as a response, or rejects with a `SandboxFileError` whose `code` is `ENOENT`. */
  readFile(path: string): Promise<Response>;
  /** Creates or truncates the file and writes `content` to it. */
  writeFile(path: string, content: Uint8Array): Promise<void>;
}
