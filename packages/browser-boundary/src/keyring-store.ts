/**
 * A `SecretStore` on the system keychain, through the optional package `@napi-rs/keyring`. The package is loaded when
 * the app makes the store, so an app without it can still import the `./node` entry.
 *
 * Every handle has two entries: one with the site, which `siteOf()` reads, and one with the password and the site
 * again. `readPassword()` compares the two sites, so a password never goes with a site it wasn't saved for.
 */
import type { AsyncEntry, EntryOptions } from "@napi-rs/keyring";
import { problemOf, readSite, readStoredPassword, type SecretStore, type StoredPassword } from "./secret-store.js";
import { isHttpsOrigin } from "./sites.js";

/**
 * Why a keychain call failed. `library_missing`: `@napi-rs/keyring` can't be loaded. `keychain_unavailable`: this
 * computer has no keychain that the library can use. `keychain_refused`: the keychain is locked, or the person or the
 * system refused access. `keychain_failed`: the keychain gave another error, whose code is in the message.
 * `prompt_open`: an earlier call still waits for the keychain. `entry_unreadable`: something else changed the entry.
 * `sites_differ`: a second save stopped halfway, or something else changed the entry. `handle_taken`: the keychain
 * can't tell this handle from another one.
 */
export type KeychainErrorCode =
  | "library_missing"
  | "keychain_unavailable"
  | "keychain_refused"
  | "keychain_failed"
  | "prompt_open"
  | "entry_unreadable"
  | "sites_differ"
  | "handle_taken";

/** Thrown when the keychain store can't do what it was asked. It never holds a password, a site or a handle. */
export class KeychainError extends Error {
  override readonly name: string = "KeychainError";
  readonly code: KeychainErrorCode;

  constructor(code: KeychainErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

/** What `createKeychainSecretStore()` needs. */
export interface KeychainSecretStoreOptions {
  /**
   * The name under which the person sees the passwords in their keychain, such as the app's own name. The sites are
   * next to it, under the same name with ` (sites)` at the end. Entries saved under one name aren't found under another.
   */
  readonly service: string;
}

interface CallOptions {
  readonly signal?: AbortSignal;
}

/**
 * Passwords in the system keychain. Give the agent neither `save()` nor `remove()`: they are for the app.
 *
 * All stores in one process make one keychain call at a time. A call without a `signal` waits up to a minute for its turn, and one
 * with a `signal` waits until that aborts. The library can't close a system prompt, so a stopped call leaves its
 * prompt open. The next call then waits until the person answers it.
 */
export interface KeychainSecretStore extends SecretStore {
  /**
   * Saves a password under a handle, and replaces what was there, the site included. Rejects with a `TypeError` for a
   * password that no page could be given, and for a site that is no `https` origin. If a save stops halfway, the handle
   * gives no password until a later save succeeds.
   */
  readonly save: (handle: string, entry: StoredPassword, options?: CallOptions) => Promise<void>;
  /** Deletes the password and the site of a handle, and does nothing for an unknown one. After an error, call it again. */
  readonly remove: (handle: string, options?: CallOptions) => Promise<void>;
}

/** Without this option, the library would silently use the Linux kernel's store, which forgets everything on a restart. */
const ENTRY_OPTIONS = { linux: { store: "secret-service" } } as const satisfies EntryOptions;

const MAX_WAIT_WITHOUT_SIGNAL_MS = 60_000;

const SAVE_AGAIN = "Save it again with save().";
const AFTER_FAILED_SAVE = `The handle may give no password now. ${SAVE_AGAIN}`;
const AFTER_FAILED_REMOVE = "The password may still be there. Call remove() again.";

const unreadable = () =>
  new KeychainError("entry_unreadable", `This keychain entry can't be read, so it gives no password. ${SAVE_AGAIN}`);

/** The library's own code for an error. Its text is left out, because it can name the entry. */
function libraryCodeOf(error: unknown): string {
  const code = (error as { readonly code?: unknown } | null | undefined)?.code;
  return typeof code === "string" && /^[A-Z][A-Za-z]{1,30}$/.test(code) ? code : "unknown";
}

/** The error for the app. `advice` says what it can do now. */
function keychainErrorFor(error: unknown, advice: string): KeychainError {
  const code = libraryCodeOf(error);
  if (code === "BadEncoding" || code === "BadDataFormat") return unreadable();
  if (code === "NoStorageAccess") {
    return new KeychainError(
      "keychain_refused",
      `The keychain is locked, or access to it was refused. ${advice}`.trim(),
    );
  }
  return new KeychainError("keychain_failed", `The keychain failed with the code ${code}. ${advice}`.trim());
}

/** Settles as `work` does, or rejects as soon as `signal` aborts. */
async function untilAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return work;
  signal.throwIfAborted();
  const aborted = Promise.withResolvers<never>();
  const giveUp = () => aborted.reject(signal.reason);
  signal.addEventListener("abort", giveUp, { once: true });
  try {
    return await Promise.race([work, aborted.promise]);
  } finally {
    signal.removeEventListener("abort", giveUp);
  }
}

/** Waits for a turn: with a signal until that aborts, and without one for a minute. */
async function waitForTurn(turn: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
  if (signal !== undefined) return untilAborted(turn, signal);
  const timedOut = Promise.withResolvers<never>();
  const message = "An earlier call still waits for the keychain. Answer the system's prompt if one is open.";
  const giveUp = () => timedOut.reject(new KeychainError("prompt_open", message));
  const timer = setTimeout(giveUp, MAX_WAIT_WITHOUT_SIGNAL_MS);
  try {
    await Promise.race([turn, timedOut.promise]);
  } finally {
    clearTimeout(timer);
  }
}

/** Runs one piece of work at a time, in the order they came. */
class Turns {
  #last: Promise<void> = Promise.resolve();

  /**
   * Runs `work` when everything before it is over. When `signal` aborts, the caller gets its answer at once, but the
   * turn ends only with `work`.
   */
  async run<T>(signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> {
    signal?.throwIfAborted();
    const before = this.#last;
    const over = Promise.withResolvers<void>();
    this.#last = before.then(() => over.promise);
    try {
      await waitForTurn(before, signal);
    } catch (error) {
      over.resolve();
      throw error;
    }
    const working = work();
    const endTurn = () => over.resolve();
    working.then(endTurn, endTurn);
    return untilAborted(working, signal);
  }
}

/** The keychain takes no empty name, and a NUL character could cut a name short. */
const isUsableHandle = (handle: unknown): handle is string =>
  typeof handle === "string" && handle !== "" && !handle.includes("\0");

function requireStorable(handle: unknown, entry: StoredPassword): void {
  if (!isUsableHandle(handle)) throw new TypeError("the handle must be a text that isn't empty and holds no NUL");
  // An app in plain JavaScript can leave anything out.
  const { site, password } = (entry ?? {}) as Partial<Record<keyof StoredPassword, unknown>>;
  if (!isHttpsOrigin(site)) throw new TypeError("the site is not an https origin such as https://shop.example");
  if (typeof password !== "string") throw new TypeError("the password is not a text");
  const problem = problemOf(password);
  if (problem !== undefined) throw new TypeError(`the password ${problem}`);
}

/** Reads the JSON of an entry, or throws `entry_unreadable`. */
function parseEntry(text: string): Readonly<Record<string, unknown>> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // The parser's own error repeats the text.
    throw unreadable();
  }
  if (typeof value !== "object" || value === null) throw unreadable();
  return value as Readonly<Record<string, unknown>>;
}

/** Runs a check of `secret-store.ts` on an entry, and throws `entry_unreadable` when it finds nothing usable. */
function readEntry<T>(read: () => T | undefined): T {
  let value: T | undefined;
  try {
    value = read();
  } catch {
    throw unreadable();
  }
  if (value === undefined) throw unreadable();
  return value;
}

/** What the site's entry says about a handle. `other`: the keychain found the entry of another handle. */
type SiteEntry = { readonly kind: "none" | "other" } | { readonly kind: "own"; readonly site: string };

function parseSiteEntry(text: string | null, handle: string): SiteEntry {
  if (text === null) return { kind: "none" };
  const entry = parseEntry(text);
  if (typeof entry.handle !== "string") throw unreadable();
  // Windows ignores the case of a name, so "Shop" can find the entry of "shop".
  if (entry.handle !== handle) return { kind: "other" };
  return { kind: "own", site: readEntry(() => readSite(entry.site)) };
}

/** Makes one call to the library after another, and stops between two of them once `signal` has aborted. */
class KeychainCalls {
  readonly #signal: AbortSignal | undefined;
  readonly #advice: string;

  constructor(signal: AbortSignal | undefined, advice: string) {
    this.#signal = signal;
    this.#advice = advice;
  }

  async make<T>(call: () => Promise<T>): Promise<T> {
    this.#signal?.throwIfAborted();
    try {
      return await call();
    } catch (error) {
      throw keychainErrorFor(error, this.#advice);
    }
  }
}

type EntryClass = typeof AsyncEntry;

/** Shared by every store in this process, because they share the keychain and its prompts. */
const turns = new Turns();

class KeyringStore implements KeychainSecretStore {
  readonly #Entry: EntryClass;
  readonly #service: string;

  constructor(Entry: EntryClass, service: string) {
    this.#Entry = Entry;
    this.#service = service;
  }

  readonly siteOf: SecretStore["siteOf"] = async (handle, { signal } = {}) => {
    signal?.throwIfAborted();
    if (!isUsableHandle(handle)) return undefined;
    return turns.run(signal, async () => {
      const entry = await this.#readSiteEntry(handle, new KeychainCalls(signal, ""));
      return entry.kind === "own" ? entry.site : undefined;
    });
  };

  readonly readPassword: SecretStore["readPassword"] = async (handle, { signal } = {}) => {
    signal?.throwIfAborted();
    if (!isUsableHandle(handle)) return undefined;
    return turns.run(signal, async () => {
      const calls = new KeychainCalls(signal, "");
      const siteEntry = await this.#readSiteEntry(handle, calls);
      if (siteEntry.kind !== "own") return undefined;
      const text = await calls.make(() => this.#passwordEntry(handle).getPassword());
      if (text === null) return undefined;
      const entry = parseEntry(text);
      if (entry.handle !== handle) throw unreadable();
      const stored = readEntry(() => readStoredPassword(entry));
      if (stored.site !== siteEntry.site) {
        const message = `The two keychain entries name different sites, so they give no password. ${SAVE_AGAIN}`;
        throw new KeychainError("sites_differ", message);
      }
      return stored;
    });
  };

  readonly save: KeychainSecretStore["save"] = async (handle, entry, { signal } = {}) => {
    signal?.throwIfAborted();
    requireStorable(handle, entry);
    // The app could change its object while the save waits.
    const { site, password } = entry;
    await turns.run(signal, async () => {
      const calls = new KeychainCalls(signal, AFTER_FAILED_SAVE);
      if (await this.#isTaken(handle, calls)) {
        throw new KeychainError("handle_taken", "The keychain can't tell this handle from another one. Use another.");
      }
      // The site goes first: a save that stops here leaves a known handle, and no password that nobody can see.
      await calls.make(() => this.#siteEntry(handle).setPassword(JSON.stringify({ handle, site })));
      await calls.make(() => this.#passwordEntry(handle).setPassword(JSON.stringify({ handle, site, password })));
    });
  };

  readonly remove: KeychainSecretStore["remove"] = async (handle, { signal } = {}) => {
    signal?.throwIfAborted();
    if (!isUsableHandle(handle)) return;
    await turns.run(signal, async () => {
      const calls = new KeychainCalls(signal, AFTER_FAILED_REMOVE);
      if (await this.#isTaken(handle, calls)) return;
      // The password goes first, so the handle stays known until its password is gone.
      await calls.make(() => this.#passwordEntry(handle).deleteCredential());
      await calls.make(() => this.#siteEntry(handle).deleteCredential());
    });
  };

  #siteEntry(handle: string): AsyncEntry {
    return new this.#Entry(`${this.#service} (sites)`, handle, ENTRY_OPTIONS);
  }

  #passwordEntry(handle: string): AsyncEntry {
    return new this.#Entry(this.#service, handle, ENTRY_OPTIONS);
  }

  async #readSiteEntry(handle: string, calls: KeychainCalls): Promise<SiteEntry> {
    return parseSiteEntry(await calls.make(() => this.#siteEntry(handle).getPassword()), handle);
  }

  /** Whether the keychain finds another handle's entry under this one. An entry that can't be read is nobody's. */
  async #isTaken(handle: string, calls: KeychainCalls): Promise<boolean> {
    try {
      return (await this.#readSiteEntry(handle, calls)).kind === "other";
    } catch (error) {
      if (error instanceof KeychainError && error.code === "entry_unreadable") return false;
      throw error;
    }
  }
}

async function loadEntryClass(): Promise<EntryClass> {
  try {
    return (await import("@napi-rs/keyring")).AsyncEntry;
  } catch (cause) {
    const message =
      "The keychain store needs the package @napi-rs/keyring. Install it with: npm install @napi-rs/keyring@2.1.3";
    throw new KeychainError("library_missing", message, { cause });
  }
}

/**
 * Makes a password store on the system keychain: the login keychain on a Mac, the Credential Manager on Windows, and
 * the Secret Service on Linux. Install `@napi-rs/keyring` first. Rejects when the package can't be loaded, and when a
 * Linux computer runs no Secret Service.
 *
 * The keychain may not ask the person before it gives a password. So let your approval rules decide whether to ask.
 */
export async function createKeychainSecretStore({ service }: KeychainSecretStoreOptions): Promise<KeychainSecretStore> {
  if (typeof service !== "string" || service.trim() === "" || service.includes("\0")) {
    throw new TypeError("service must be the name under which the keychain shows the entries");
  }
  const Entry = await loadEntryClass();
  try {
    // On Linux, the library looks for the Secret Service when it makes an entry. It reads nothing yet.
    new Entry(service, "probe", ENTRY_OPTIONS);
  } catch (error) {
    const message = `This computer has no keychain that can be used (${libraryCodeOf(error)}). On Linux, a Secret Service such as GNOME Keyring or KWallet must run.`;
    throw new KeychainError("keychain_unavailable", message);
  }
  return new KeyringStore(Entry, service);
}
