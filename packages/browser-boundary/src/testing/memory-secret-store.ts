/** A password store in memory, for tests. */
import { problemOf, type SecretStore, type StoredPassword } from "../secret-store.js";
import { isHttpsOrigin } from "../sites.js";

/**
 * Makes a `SecretStore` that holds `entries` by their handles, such as
 * `{ shop: { site: "https://shop.example", password: "made-up" } }`. It throws a `TypeError` for a site that isn't an
 * `https` origin and for a password that is empty or holds a line break. Use made-up passwords,
 * because anything in the process can read them.
 */
export function memorySecretStore(entries: Readonly<Record<string, StoredPassword>>): SecretStore {
  for (const [handle, { site, password }] of Object.entries(entries)) {
    if (!isHttpsOrigin(site)) {
      throw new TypeError(`the site of "${handle}" is not an https origin such as https://shop.example`);
    }
    const problem = problemOf(password);
    if (problem !== undefined) throw new TypeError(`the password of "${handle}" ${problem}`);
  }
  const byHandle = new Map(Object.entries(entries));
  const find = async (handle: string, signal: AbortSignal | undefined) => {
    signal?.throwIfAborted();
    // The caller gets the promise before the answer is there, and can still stop the call then.
    await Promise.resolve();
    signal?.throwIfAborted();
    return byHandle.get(handle);
  };
  return {
    siteOf: async (handle, { signal } = {}) => (await find(handle, signal))?.site,
    readPassword: (handle, { signal } = {}) => find(handle, signal),
  };
}
