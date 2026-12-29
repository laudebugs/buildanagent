// The cases for a password store, over the store in memory, which must pass them all, and over broken ones.
import assert from "node:assert/strict";
import type { SecretStore, StoredPassword } from "@buildanagent/browser-boundary";
import { memorySecretStore, secretStoreConformanceCases } from "@buildanagent/browser-boundary/testing";
import { describe, test } from "vitest";

type Entries = Readonly<Record<string, StoredPassword>>;

/** The names of the cases that a store fails. */
async function failuresOf(makeStore: (entries: Entries) => SecretStore): Promise<readonly string[]> {
  const failed: string[] = [];
  for (const { name, run } of secretStoreConformanceCases(makeStore)) {
    await run().catch(() => failed.push(name));
  }
  return failed;
}

test("the store in memory passes every case", async () => {
  assert.deepEqual(await failuresOf(memorySecretStore), []);
});

const withoutSignal = (store: SecretStore): SecretStore => ({
  siteOf: (handle) => store.siteOf(handle),
  readPassword: (handle) => store.readPassword(handle),
});

const BROKEN_STORES: readonly (readonly [
  mistake: string,
  change: (store: SecretStore, entries: Entries) => Partial<SecretStore>,
  failsCase: string,
])[] = [
  [
    "leaves out the port",
    (store) => ({ siteOf: async (handle) => (await store.siteOf(handle))?.replace(/:\d+$/, "") }),
    "siteOf() returns the exact site of each handle",
  ],
  [
    "returns the password alone",
    (store) => ({
      readPassword: async (handle) => (await store.readPassword(handle))?.password as unknown as StoredPassword,
    }),
    "readPassword() returns the password of each handle with its site",
  ],
  [
    "changes a password",
    (store) => ({
      readPassword: async (handle) => {
        const stored = await store.readPassword(handle);
        return stored && { ...stored, password: stored.password.trim() };
      },
    }),
    "readPassword() returns the password of each handle with its site",
  ],
  [
    "throws for an unknown handle",
    (store) => ({
      siteOf: async (handle) => (await store.siteOf(handle)) ?? Promise.reject(new Error("no such entry")),
    }),
    "siteOf() returns undefined for a handle it doesn't know",
  ],
  [
    "looks a handle up on a plain object",
    (_store, entries) => ({ readPassword: async (handle) => entries[handle] }),
    "readPassword() returns undefined for a handle it doesn't know",
  ],
  [
    "ignores the signal for a site",
    (store) => ({ siteOf: withoutSignal(store).siteOf }),
    "siteOf() stops for a signal",
  ],
  [
    "ignores the signal for a password",
    (store) => ({ readPassword: withoutSignal(store).readPassword }),
    "readPassword() stops for a signal",
  ],
  [
    "names the password in its error",
    (store) => ({
      readPassword: async (handle, options) => {
        const stored = await store.readPassword(handle);
        if (options?.signal?.aborted) throw new Error("stopped", { cause: { read: [stored?.password] } });
        return stored;
      },
    }),
    "readPassword() keeps the password out of its error",
  ],
];

describe.each(BROKEN_STORES)("a store that %s", (_mistake, change, failsCase) => {
  test(`fails "${failsCase}"`, async () => {
    const failed = await failuresOf((entries) => {
      const store = memorySecretStore(entries);
      return { ...store, ...change(store, entries) };
    });
    assert.ok(failed.includes(failsCase), `failed only: ${failed.join("; ") || "nothing"}`);
  });
});

test("every case has a broken store that fails it", () => {
  const names = secretStoreConformanceCases(memorySecretStore).map(({ name }) => name);
  assert.deepEqual([...new Set(BROKEN_STORES.map(([, , failsCase]) => failsCase))].sort(), [...names].sort());
});
