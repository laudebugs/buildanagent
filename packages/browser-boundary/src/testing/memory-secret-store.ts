/** A password store in memory, for tests. */
import type { SecretStore, StoredPassword } from "../secret-store.js";
import { isHttpsOrigin } from "../sites.js";

/**
 * Makes a `SecretStore` that holds `entries` by their handles, such as
 * `{ shop: { site: "https://shop.example", password: "made-up" } }`. It throws a `TypeError` for a site that isn't an
 * `https` origin and for an empty password. Use made-up passwords, because anything in the process can read them.
 */
export function memorySecretStore(entries: Readonly<Record<string, StoredPassword>>): SecretStore {
  for (const [handle, { site, password }] of Object.entries(entries)) {
    if (!isHttpsOrigin(site)) {
      throw new TypeError(`the site of "${handle}" is not an https origin such as https://shop.example`);
    }
    if (password === "") throw new TypeError(`the password of "${handle}" is empty`);
  }
  const byHandle = new Map(Object.entries(entries));
  return {
    siteOf: async (handle, { signal } = {}) => {
      signal?.throwIfAborted();
      return byHandle.get(handle)?.site;
    },
    readPassword: async (handle, { signal } = {}) => {
      signal?.throwIfAborted();
      return byHandle.get(handle);
    },
  };
}
