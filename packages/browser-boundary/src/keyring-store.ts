/**
 * A `SecretStore` on the system keychain, through the optional package `@napi-rs/keyring`. The package is loaded when
 * the app makes the store, so an app without it can still import the `./node` entry.
 *
 * Every handle has two entries: one with the site, which `siteOf()` reads, and one with the password and the site
 * again. Both hold the same id for one save. `readPassword()` compares the sites and the ids, so it never returns a
 * password with a site it wasn't saved for, or an old password after a save that stopped halfway.
 */
import type { AsyncEntry, EntryOptions } from "@napi-rs/keyring";
import { answerUntilAborted } from "./abort.js";
import { problemOf, readSite, readStoredPassword, type SecretStore, type StoredPassword } from "./secret-store.js";
import { isHttpsOrigin } from "./sites.js";

/** Why a keychain call failed. */
export type KeychainErrorCode =
  /** `@napi-rs/keyring` isn't installed in the version that this package needs, or can't be loaded. */
  | "library_missing"
  /** This computer has no keychain that the library can use. */
  | "keychain_unavailable"
  /** The keychain is locked, or the person or the system refused access. */
  | "keychain_refused"
  /**
   * The keychain gave another error, whose code is in the message. A Mac reports a cancelled prompt like this too, with
   * the code `PlatformFailure`.
   */
  | "keychain_failed"
  /** An earlier call still waits for the keychain. */
  | "prompt_open"
  /** Something else changed the entry, and it can't be read. */
  | "entry_unreadable"
  /** A save with another site stopped halfway. */
  | "sites_differ"
  /** A save with the same site stopped halfway. */
  | "save_incomplete"
  /** The keychain finds another handle's entry under this one, such as "shop" for "Shop" on Windows. */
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
   * next to the passwords, under the same name with ` (sites)` at the end, so the name itself can't end like that.
   * Entries saved under one name aren't found under another.
   */
  readonly service: string;
}

interface CallOptions {
  readonly signal?: AbortSignal;
}

/**
 * Passwords in the system keychain. Give the agent neither `save()` nor `remove()`: they are for the app.
 *
 * All stores in one process make one keychain call at a time. A call without a `signal` waits up to a minute for its
 * turn, and one with a `signal` waits until that aborts. The library can't close a system prompt, so a stopped call
 * leaves its prompt open. The prompt stays in the way of later calls until the person answers it.
 */
export interface KeychainSecretStore extends SecretStore {
  /**
   * Saves a password under a handle, and replaces what was there, the site included. Rejects with a `TypeError` for a
   * password that is empty or holds a line break, for a site that is no `https` origin, and for an entry that is too
   * long for Windows, on every system. The same holds for a handle that is empty, holds a NUL character or takes more
   * than 513 bytes, which the other methods treat as unknown. Then nothing has changed. If a save stops between its two
   * entries, the handle gives no password until a later save succeeds.
   */
  readonly save: (handle: string, entry: StoredPassword, options?: CallOptions) => Promise<void>;
  /**
   * Deletes the password and the site of a handle. Does nothing when the keychain holds neither entry, or when the
   * handle is one that `save()` refuses. Rejects with `handle_taken` when the keychain finds another handle's entry.
   * After any other error, call it again.
   */
  readonly remove: (handle: string, options?: CallOptions) => Promise<void>;
}

/** Without this option, the library would silently use the Linux kernel's store, which forgets everything on a restart. */
const ENTRY_OPTIONS = { linux: { store: "secret-service" } } as const satisfies EntryOptions;

/** The only version that this store was built for. The Linux option exists since 2.1.0, and older ones ignore it. */
const LIBRARY_VERSION = "2.1.3";

/** Windows stores 2,560 bytes in an entry, two for each UTF-16 unit. The limit is the same on every system. */
const MAX_ENTRY_LENGTH = 1280;
/** The library's limit for a name on Windows, counted in UTF-8. */
const MAX_HANDLE_BYTES = 513;

const SITES_SUFFIX = " (sites)";

const MAX_WAIT_WITHOUT_SIGNAL_MS = 60_000;

const SAVE_AGAIN = "Save the password again with save().";
const AFTER_FAILED_SAVE = `The handle may give no password now. ${SAVE_AGAIN}`;
const AFTER_FAILED_REMOVE = "The password may still be there. Call remove() again.";

const unreadable = () =>
  new KeychainError("entry_unreadable", `This keychain entry can't be read, so it gives no password. ${SAVE_AGAIN}`);

/**
 * The library's own code for an error. Its text is left out, because it can name the entry. For the same reason, a code
 * counts only when it is one short word.
 */
function libraryCodeOf(error: unknown): string {
  const code = (error as { readonly code?: unknown } | null | undefined)?.code;
  return typeof code === "string" && /^[A-Z][A-Za-z]{1,30}$/.test(code) ? code : "unknown";
}

const sentences = (...parts: readonly (string | undefined)[]): string =>
  parts.filter((part) => part !== undefined).join(" ");

/** The error for the app. `advice` says what it can do now. An entry that can't be read has advice of its own. */
function keychainErrorFor(error: unknown, advice: string | undefined): KeychainError {
  const code = libraryCodeOf(error);
  if (code === "BadEncoding" || code === "BadDataFormat") return unreadable();
  if (code === "NoStorageAccess") {
    return new KeychainError(
      "keychain_refused",
      sentences("The keychain is locked, or access to it was refused.", advice),
    );
  }
  const hint = code === "PlatformFailure" ? "It may be locked, or access to it was refused." : undefined;
  return new KeychainError("keychain_failed", sentences(`The keychain failed with the code ${code}.`, hint, advice));
}

/** Waits for a turn: with a signal until that aborts, and without one for a minute. */
async function waitForTurn(turn: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
  if (signal !== undefined) return answerUntilAborted(() => turn, signal);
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
      // Leaves the queue. Later turns still wait for `before`.
      over.resolve();
      throw error;
    }
    const working = work();
    const endTurn = () => over.resolve();
    working.then(endTurn, endTurn);
    return signal === undefined ? working : answerUntilAborted(() => working, signal);
  }
}

/** The keychain takes no empty name, and a NUL character could cut a name short. */
const isUsableHandle = (handle: unknown): handle is string =>
  typeof handle === "string" &&
  handle !== "" &&
  !handle.includes("\0") &&
  new TextEncoder().encode(handle).length <= MAX_HANDLE_BYTES;

function requireStorable(handle: unknown, entry: StoredPassword): void {
  if (!isUsableHandle(handle)) {
    throw new TypeError(`the handle must be a text of 1 to ${MAX_HANDLE_BYTES} bytes without a NUL character`);
  }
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
function requireUsable<T>(check: () => T | undefined): T {
  let value: T | undefined;
  try {
    value = check();
  } catch {
    throw unreadable();
  }
  if (value === undefined) throw unreadable();
  return value;
}

/** What the site's entry says about its handle. */
interface SavedSite {
  readonly site: string;
  /** The id of the save, which the password's entry holds too. */
  readonly saveId: string;
}

/** Reads the site's entry, or gives `undefined` when there is none or it belongs to another handle. */
function parseSavedSite(text: string | null, handle: string): SavedSite | undefined {
  if (text === null) return undefined;
  const entry = parseEntry(text);
  if (typeof entry.handle !== "string") throw unreadable();
  // Windows ignores the case of a name, so "Shop" can find the entry of "shop".
  if (entry.handle !== handle) return undefined;
  if (typeof entry.saveId !== "string") throw unreadable();
  return { site: requireUsable(() => readSite(entry.site)), saveId: entry.saveId };
}

/**
 * Makes library calls for one operation: none starts after `signal` has aborted, and errors become a `KeychainError`,
 * with `advice` for the app when there is some.
 */
class KeychainCalls {
  readonly #signal: AbortSignal | undefined;
  readonly #advice: string | undefined;

  constructor(signal: AbortSignal | undefined, advice?: string) {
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
      const saved = await this.#readSavedSite(handle, new KeychainCalls(signal));
      return saved?.site;
    });
  };

  readonly readPassword: SecretStore["readPassword"] = async (handle, { signal } = {}) => {
    signal?.throwIfAborted();
    if (!isUsableHandle(handle)) return undefined;
    return turns.run(signal, async () => {
      const calls = new KeychainCalls(signal);
      const saved = await this.#readSavedSite(handle, calls);
      if (saved === undefined) return undefined;
      const text = await calls.make(() => this.#passwordItem(handle).getPassword());
      if (text === null) return undefined;
      const entry = parseEntry(text);
      if (entry.handle !== handle || typeof entry.saveId !== "string") throw unreadable();
      const stored = requireUsable(() => readStoredPassword(entry));
      if (stored.site !== saved.site) {
        const message = `The two keychain entries name different sites, so they give no password. ${SAVE_AGAIN}`;
        throw new KeychainError("sites_differ", message);
      }
      if (entry.saveId !== saved.saveId) {
        const message = `The last save stopped halfway, so this handle gives no password. ${SAVE_AGAIN}`;
        throw new KeychainError("save_incomplete", message);
      }
      return stored;
    });
  };

  readonly save: KeychainSecretStore["save"] = async (handle, entry, { signal } = {}) => {
    signal?.throwIfAborted();
    requireStorable(handle, entry);
    const saveId = crypto.randomUUID();
    // Written down before the wait, because the app could change its object meanwhile.
    const siteText = JSON.stringify({ handle, site: entry.site, saveId });
    const passwordText = JSON.stringify({ handle, site: entry.site, saveId, password: entry.password });
    if (passwordText.length > MAX_ENTRY_LENGTH) {
      throw new TypeError(
        `the handle, the site and the password are too long together (at most ${MAX_ENTRY_LENGTH} characters as stored)`,
      );
    }
    await turns.run(signal, async () => {
      const calls = new KeychainCalls(signal, AFTER_FAILED_SAVE);
      await this.#requireOwnEntries(handle, calls);
      // The site goes first: a save that stops here leaves a known handle, and no password that nobody can see.
      await calls.make(() => this.#siteItem(handle).setPassword(siteText));
      await calls.make(() => this.#passwordItem(handle).setPassword(passwordText));
    });
  };

  readonly remove: KeychainSecretStore["remove"] = async (handle, { signal } = {}) => {
    signal?.throwIfAborted();
    if (!isUsableHandle(handle)) return;
    await turns.run(signal, async () => {
      const calls = new KeychainCalls(signal, AFTER_FAILED_REMOVE);
      await this.#requireOwnEntries(handle, calls);
      // The password goes first, so the handle stays known until its password is gone.
      await calls.make(() => this.#passwordItem(handle).deleteCredential());
      await calls.make(() => this.#siteItem(handle).deleteCredential());
    });
  };

  #siteItem(handle: string): AsyncEntry {
    return new this.#Entry(`${this.#service}${SITES_SUFFIX}`, handle, ENTRY_OPTIONS);
  }

  #passwordItem(handle: string): AsyncEntry {
    return new this.#Entry(this.#service, handle, ENTRY_OPTIONS);
  }

  async #readSavedSite(handle: string, calls: KeychainCalls): Promise<SavedSite | undefined> {
    return parseSavedSite(await calls.make(() => this.#siteItem(handle).getPassword()), handle);
  }

  /** Throws `handle_taken` when the keychain finds another handle's entry under this one. */
  async #requireOwnEntries(handle: string, calls: KeychainCalls): Promise<void> {
    // The password is opened only when the site's entry can't say whose it is.
    const owner =
      (await this.#ownerOf(() => this.#siteItem(handle), calls)) ??
      (await this.#ownerOf(() => this.#passwordItem(handle), calls));
    if (owner === undefined || owner === handle) return;
    const message = "The keychain finds the entry of another handle under this one, so nothing was changed.";
    throw new KeychainError("handle_taken", `${message} Windows doesn't tell upper case from lower case.`);
  }

  /** The handle that an entry was saved under, or `undefined` when there is no entry or it can't be read. */
  async #ownerOf(item: () => AsyncEntry, calls: KeychainCalls): Promise<string | undefined> {
    try {
      const text = await calls.make(() => item().getPassword());
      if (text === null) return undefined;
      const { handle } = parseEntry(text);
      return typeof handle === "string" ? handle : undefined;
    } catch (error) {
      if (error instanceof KeychainError && error.code === "entry_unreadable") return undefined;
      throw error;
    }
  }
}

async function loadEntryClass(): Promise<EntryClass> {
  const install = `npm install --save-exact @napi-rs/keyring@${LIBRARY_VERSION}`;
  const needed = `The keychain store needs the package @napi-rs/keyring in version ${LIBRARY_VERSION}`;
  let version: string;
  try {
    const manifest = await import("@napi-rs/keyring/package.json", { with: { type: "json" } });
    version = manifest.default.version;
    if (version === LIBRARY_VERSION) return (await import("@napi-rs/keyring")).AsyncEntry;
  } catch (cause) {
    const message = `${needed}, and it can't be loaded. Install it with: ${install}. If it is installed, \`cause\` says why.`;
    throw new KeychainError("library_missing", message, { cause });
  }
  throw new KeychainError("library_missing", `${needed}, and found ${version}. Install it with: ${install}`);
}

/**
 * Makes a password store on the system keychain: the login keychain on a Mac, the Credential Manager on Windows, and
 * the Secret Service on Linux. Install `@napi-rs/keyring` first, in exactly version 2.1.3. Rejects for any other
 * version, and when a Linux computer runs no Secret Service.
 *
 * The keychain may not ask the person before it gives a password. So let your approval rules decide whether to ask.
 */
export async function createKeychainSecretStore({ service }: KeychainSecretStoreOptions): Promise<KeychainSecretStore> {
  if (typeof service !== "string" || service.trim() === "" || service.includes("\0")) {
    throw new TypeError("service must be a name that is not empty and holds no NUL character");
  }
  // Windows ignores the case of a name.
  if (service.toLowerCase().endsWith(SITES_SUFFIX)) {
    throw new TypeError(`service must not end in "${SITES_SUFFIX}", where another store keeps its sites`);
  }
  const Entry = await loadEntryClass();
  try {
    // On Linux, the library looks for the Secret Service when it makes an entry. It reads nothing yet.
    new Entry(service, "probe", ENTRY_OPTIONS);
  } catch (error) {
    // No `cause`, because the library's text can name the entry.
    const message = `This computer has no keychain that can be used (${libraryCodeOf(error)}). On Linux, a Secret Service such as GNOME Keyring or KWallet must run.`;
    throw new KeychainError("keychain_unavailable", message);
  }
  return new KeyringStore(Entry, service);
}
