// Starts headless Chrome for the browser checks and talks to it over the DevTools protocol on a pipe, so no debugging
// port opens and no browser library is needed. Chrome runs in its own process group with an allowlisted environment, a
// temporary profile and a proxy that points at a discard port, so it reaches only the loopback server the checks start.
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";

/** Where to look for a browser, in order: the two variables a caller can set, then the usual install paths. */
export function chromeCandidates(env: NodeJS.ProcessEnv): string[] {
  return [
    env.CHROME_PATH,
    env.CHROME,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter((path): path is string => path !== undefined && path !== "");
}

/** What to do about the browser: run it, or stop with a reason, failing or skipping. */
export type ChromeChoice =
  | { readonly kind: "run"; readonly path: string }
  | { readonly kind: "fail" | "skip"; readonly reason: string };

/**
 * Picks the browser. A path named in `CHROME_PATH` or `CHROME` that does not exist is a mistake, so it fails. A machine
 * with no browser skips, except in CI (`CI` set, as GitHub Actions sets it), where a skip would pass a check that never
 * ran.
 */
export function chooseChrome(env: NodeJS.ProcessEnv, exists: (path: string) => boolean = existsSync): ChromeChoice {
  for (const name of ["CHROME_PATH", "CHROME"] as const) {
    const named = env[name];
    if (named !== undefined && named !== "" && !exists(named)) {
      return { kind: "fail", reason: `${name} names ${named}, which does not exist` };
    }
  }
  const path = chromeCandidates(env).find((candidate) => exists(candidate));
  if (path !== undefined) return { kind: "run", path };
  const reason = "no Chrome or Chromium found: set CHROME_PATH to the browser's binary";
  return env.CI !== undefined && env.CI !== "" && env.CI !== "false"
    ? { kind: "fail", reason }
    : { kind: "skip", reason };
}

/** A DevTools protocol message from Chrome: a reply carries `id`, an event carries `method`. */
interface Message {
  readonly id?: number;
  readonly method?: string;
  readonly sessionId?: string;
  readonly params?: Record<string, unknown>;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly message: string };
}

type Listener = (message: Message) => void;

const COMMAND_TIMEOUT_MS = 30_000;

/** One browser, its profile folder and the pipe to it. */
export class Chrome {
  readonly #child: ChildProcess;
  readonly #profile: string;
  readonly #pending = new Map<number, { resolve(result: Record<string, unknown>): void; reject(error: Error): void }>();
  readonly #listeners = new Set<Listener>();
  #next = 0;
  #closed = false;
  #stderr = "";

  private constructor(child: ChildProcess, profile: string) {
    this.#child = child;
    this.#profile = profile;
    const input = child.stdio[4] as Readable;
    let buffer = "";
    input.setEncoding("utf8");
    input.on("data", (chunk: string) => {
      buffer += chunk;
      // Each message ends with a NUL byte on the pipe.
      for (let end = buffer.indexOf("\0"); end !== -1; end = buffer.indexOf("\0")) {
        this.#receive(JSON.parse(buffer.slice(0, end)) as Message);
        buffer = buffer.slice(end + 1);
      }
    });
    // Chrome's own log, kept short, explains a crash.
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      this.#stderr = (this.#stderr + chunk).slice(-4000);
    });
    child.on("exit", () => {
      this.#closed = true;
      for (const { reject } of this.#pending.values()) reject(new Error(`Chrome exited:\n${this.#stderr}`));
      this.#pending.clear();
    });
  }

  /**
   * Starts Chrome. `hostRules` maps names to the loopback address inside the browser, so a check can load the site from
   * `next.localhost` without touching the machine's resolver.
   */
  static launch(path: string, hostRules: readonly string[]): Chrome {
    const profile = mkdtempSync(join(tmpdir(), "docs-browser-check-"));
    const args = [
      "--headless=new",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--hide-scrollbars",
      "--mute-audio",
      "--force-device-scale-factor=1",
      // Every request goes to a discard port, except loopback ones, which Chrome never proxies.
      "--proxy-server=127.0.0.1:9",
      // On macOS the network service otherwise waits on the login keychain, which a temporary HOME cannot open, and
      // every navigation hangs.
      "--use-mock-keychain",
      `--host-resolver-rules=${hostRules.map((host) => `MAP ${host} 127.0.0.1`).join(", ")}`,
      `--user-data-dir=${join(profile, "profile")}`,
      "--remote-debugging-pipe",
      // Ubuntu 24.04 lets no unprivileged process make the user namespace Chrome's sandbox needs. The browser loads only
      // our own built site from loopback, with the network blocked above.
      ...(process.platform === "linux" ? ["--no-sandbox"] : []),
      "about:blank",
    ];
    const env = { PATH: process.env.PATH ?? "", HOME: profile, TMPDIR: profile, LANG: "C.UTF-8" };
    // The pipe is file descriptors 3 (to Chrome) and 4 (from Chrome).
    const child = spawn(path, args, { env, detached: true, stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
    return new Chrome(child, profile);
  }

  #receive(message: Message): void {
    if (message.id !== undefined) {
      const waiter = this.#pending.get(message.id);
      this.#pending.delete(message.id);
      if (message.error !== undefined) waiter?.reject(new Error(message.error.message));
      else waiter?.resolve(message.result ?? {});
      return;
    }
    for (const listener of this.#listeners) listener(message);
  }

  /** Sends one command, to the browser or, with `sessionId`, to one page, and resolves with its result. */
  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    if (this.#closed) return Promise.reject(new Error(`Chrome has exited, so ${method} cannot run`));
    const id = ++this.#next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`Chrome did not answer ${method} within ${COMMAND_TIMEOUT_MS / 1000} s`));
      }, COMMAND_TIMEOUT_MS);
      this.#pending.set(id, {
        resolve: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      (this.#child.stdio[3] as Writable).write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });
  }

  /** Calls `listener` with every event until the returned function is called. */
  listen(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Opens a blank tab and returns its page. */
  async newPage(): Promise<Page> {
    const { targetId } = (await this.send("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    const { sessionId } = (await this.send("Target.attachToTarget", { targetId, flatten: true })) as {
      sessionId: string;
    };
    const page = new Page(this, sessionId);
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Network.enable");
    return page;
  }

  /**
   * Kills Chrome's whole process group, helpers included, and deletes the profile. It is safe to call twice and from a
   * signal handler, so it uses no `await`.
   */
  kill(): void {
    if (this.#child.pid !== undefined) {
      try {
        process.kill(-this.#child.pid, "SIGKILL");
      } catch {
        // The group has already gone, which is the state this wants.
      }
    }
    rmSync(this.#profile, { recursive: true, force: true });
  }
}

/** One tab. Its commands go to its own session. */
export class Page {
  readonly #chrome: Chrome;
  readonly sessionId: string;

  constructor(chrome: Chrome, sessionId: string) {
    this.#chrome = chrome;
    this.sessionId = sessionId;
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return this.#chrome.send(method, params, this.sessionId);
  }

  /** Calls `listener` with this page's events until the returned function is called. */
  listen(listener: (method: string, params: Record<string, unknown>) => void): () => void {
    return this.#chrome.listen((message) => {
      if (message.sessionId === this.sessionId && message.method !== undefined) {
        listener(message.method, message.params ?? {});
      }
    });
  }

  /** Runs `expression` in the page, awaits it and returns its value as JSON. A thrown error rejects. */
  async evaluate<T>(expression: string): Promise<T> {
    const reply = (await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: false,
    })) as { result: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } };
    if (reply.exceptionDetails !== undefined) {
      const { exception, text } = reply.exceptionDetails;
      throw new Error(`the page threw: ${exception?.description ?? text}`);
    }
    return reply.result.value as T;
  }

  /**
   * Loads `url` and resolves with the HTTP status of its document once its load event has fired and its fonts are
   * ready. The status is `undefined` when no response came, as for a page served from no network.
   */
  async goto(url: string): Promise<number | undefined> {
    let stop = (): void => {};
    // Responses can arrive before Page.navigate answers with the navigation's loader, so all are kept until then.
    const statuses = new Map<string, number>();
    const loaded = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${url} did not load within 30 s`)), 30_000);
      stop = this.listen((method, params) => {
        if (method === "Network.responseReceived" && params.type === "Document") {
          statuses.set(params.loaderId as string, (params.response as { status: number }).status);
        }
        if (method === "Page.loadEventFired") {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    // A navigation that fails first leaves `loaded` unawaited, and its later timeout must not crash the run.
    loaded.catch(() => {});
    let loaderId: string | undefined;
    try {
      const reply = (await this.send("Page.navigate", { url })) as { errorText?: string; loaderId?: string };
      if (reply.errorText !== undefined) throw new Error(`${url} failed to load: ${reply.errorText}`);
      loaderId = reply.loaderId;
      await loaded;
    } finally {
      stop();
    }
    await this.evaluate("document.fonts.ready.then(() => true)");
    return loaderId === undefined ? undefined : statuses.get(loaderId);
  }

  /** Polls `expression` every 100 ms until it is truthy, and returns its value; rejects after `timeoutMs`. */
  async waitFor<T>(expression: string, what: string, timeoutMs = 10_000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = await this.evaluate<T>(expression);
      if (value) return value;
      if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs / 1000} s waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}
