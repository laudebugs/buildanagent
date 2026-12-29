/**
 * `SecretStore`, where the broker finds a password and the site it belongs to, and how the broker reads its answers.
 */

import { isHttpsOrigin } from "./sites.js";

/** A password with the one site that may get it. */
export interface StoredPassword {
  /**
   * An `https` origin such as `https://shop.example` or `https://shop.example:8443`, as `new URL(address).origin`
   * writes it. Host and port must match in full, so a sign-in on a second host needs an entry of its own.
   */
  readonly site: string;
  /** The password as a person types it: not empty, and without a line break. */
  readonly password: string;
}

/**
 * An app's store for the passwords of websites, each under a handle such as `shop`. The agent names a handle and never
 * reads what is behind it. A handle can be any text that the model wrote, so never make it part of a path or a command.
 *
 * Both methods return `undefined` for a handle that the store doesn't know. No error of either holds a password.
 *
 * Both stop when their `signal` says so. A call whose signal has aborted before it starts asks nobody and rejects. When
 * the signal aborts later, the call rejects and closes any prompt that it opened, if it can.
 */
export interface SecretStore {
  /**
   * The site that a password belongs to. The broker compares it with the form before it asks for the password. Answer
   * without asking the person and without reading the password. So keep the site where it can be read by itself.
   */
  readonly siteOf: (handle: string, options?: { readonly signal?: AbortSignal }) => Promise<string | undefined>;
  /**
   * The password, with its site as the entry names it now. The store may ask the person first, for example for a
   * fingerprint. One time limit covers this answer and the one of `siteOf()`. The signal aborts when the broker stops
   * waiting, for example because the person cancelled. The broker ignores what comes later.
   */
  readonly readPassword: (
    handle: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<StoredPassword | undefined>;
}

/** The answer of `siteOf()`. A `TypeError` never repeats the answer. */
export function readSite(value: unknown): string | undefined {
  if (value === undefined || isHttpsOrigin(value)) return value;
  throw new TypeError("the store's site is not an https origin such as https://shop.example");
}

/** Why no fill takes this password, as the end of a sentence that never repeats it, or `undefined` for a good one. */
export function problemOf(password: string): string | undefined {
  if (password === "") return "is empty";
  // A browser drops it from the field, so the page would show a text that the broker doesn't know as a password.
  if (/[\r\n]/.test(password)) return "holds a line break, which no password field keeps";
  return undefined;
}

/** The answer of `readPassword()`. A `TypeError` never repeats the answer. */
export function readStoredPassword(value: unknown): StoredPassword | undefined {
  if (value === undefined) return undefined;
  const { site, password } = (value ?? {}) as Partial<Record<keyof StoredPassword, unknown>>;
  const checkedSite = readSite(site);
  if (checkedSite === undefined) throw new TypeError("the store's entry names no site");
  if (typeof password !== "string") throw new TypeError("the store's entry holds no password");
  const problem = problemOf(password);
  if (problem !== undefined) throw new TypeError(`the store's password ${problem}`);
  return { site: checkedSite, password };
}
