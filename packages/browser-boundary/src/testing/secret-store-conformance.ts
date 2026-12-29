/**
 * The cases for a `SecretStore`: what the broker relies on when it asks one for a password. They import no test runner
 * and no Node module, so any runner can call them.
 */
import type { SecretStore, StoredPassword } from "../secret-store.js";
import { rejectionOf, textIn } from "./checks.js";

/** Makes a fresh password store that holds `entries` by their handles. The passwords are made up. */
export type SecretStoreFactory = (
  entries: Readonly<Record<string, StoredPassword>>,
) => SecretStore | Promise<SecretStore>;

/** One password store case. `run()` rejects when the store breaks the contract. */
export interface SecretStoreCase {
  /** Starts with the method it checks. */
  readonly name: string;
  run(): Promise<void>;
}

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`SecretStore conformance: ${message}`);
}

const ENTRIES = {
  shop: { site: "https://shop.example", password: "correct-horse-battery-staple" },
  // A person can have two accounts on one site.
  "shop for work": { site: "https://shop.example", password: "seven-green-bottles" },
  mall: { site: "https://mall.example:8443", password: ` päss"word\\ with 'quotes' and $HOME ` },
} as const satisfies Readonly<Record<string, StoredPassword>>;

/** A model can write any text as a handle, so some of these are the names of what an object or a folder holds. */
const UNKNOWN_HANDLES = ["unknown", "constructor", "__proto__", "../shop", ""];

async function returnsSites(store: SecretStore): Promise<void> {
  for (const [handle, { site }] of Object.entries(ENTRIES)) {
    const answer: unknown = await store.siteOf(handle);
    check(answer === site, `the site of "${handle}" is ${site}, and siteOf() returned ${String(answer)}`);
  }
}

/** The messages never name what the store returned, because it can be a password. */
async function returnsPasswords(store: SecretStore): Promise<void> {
  for (const [handle, { site, password }] of Object.entries(ENTRIES)) {
    const stored = await store.readPassword(handle);
    check(stored?.site === site, `readPassword() returned "${handle}" without its site`);
    check(stored.password === password, `readPassword() returned another password for "${handle}"`);
  }
}

async function knowsNoOther(method: "siteOf" | "readPassword", store: SecretStore): Promise<void> {
  for (const handle of UNKNOWN_HANDLES) {
    const isUndefined = (await store[method](handle)) === undefined;
    check(isUndefined, `${method}() returned something for the unknown handle "${handle}"`);
  }
}

async function stops(method: "siteOf" | "readPassword", store: SecretStore): Promise<void> {
  const rejection = await rejectionOf(store[method]("shop", { signal: AbortSignal.abort() }));
  check(rejection !== undefined, `${method}() resolved although its signal had aborted`);
}

async function keepsPasswordOutOfError(store: SecretStore): Promise<void> {
  const rejection = await rejectionOf(store.readPassword("shop", { signal: AbortSignal.abort() }));
  check(!textIn(rejection?.reason).includes(ENTRIES.shop.password), "an error of readPassword() holds the password");
}

const CHECKS: readonly (readonly [name: string, check: (store: SecretStore) => Promise<void>])[] = [
  ["siteOf() returns the exact site of each handle", returnsSites],
  ["siteOf() returns undefined for a handle it doesn't know", (store) => knowsNoOther("siteOf", store)],
  ["siteOf() stops for a signal", (store) => stops("siteOf", store)],
  ["readPassword() returns the password of each handle with its site", returnsPasswords],
  ["readPassword() returns undefined for a handle it doesn't know", (store) => knowsNoOther("readPassword", store)],
  ["readPassword() stops for a signal", (store) => stops("readPassword", store)],
  ["readPassword() keeps the password out of its error", keepsPasswordOutOfError],
];

/**
 * The password store cases, for a test runner of your choice. Each makes a store of its own with `factory`. They
 * only pass a signal that has already aborted, so they can't see three things: whether `siteOf()` asks the person or
 * reads the password, what an error holds when the store itself fails, and whether a running call rejects and closes
 * its prompt when the signal aborts, so check these yourself.
 */
export function secretStoreConformanceCases(factory: SecretStoreFactory): readonly SecretStoreCase[] {
  return CHECKS.map(([name, checkStore]) => ({ name, run: async () => checkStore(await factory(ENTRIES)) }));
}
