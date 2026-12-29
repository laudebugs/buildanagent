// The password store on the real keychain of this computer. It runs only when someone switches it on, because it writes
// to that keychain and the system may ask for access:
//
//   BROWSER_BOUNDARY_KEYCHAIN_LIVE=1 pnpm --filter @buildanagent/browser-boundary exec vitest run \
//     test/keyring-store.live.test.ts
//
// Its entries have a service name of their own, "buildanagent keychain test" with a random end, and are removed again.
// It reads no other entry. If it is stopped halfway, search for that name in the keychain and delete what is left.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createKeychainSecretStore, type KeychainSecretStore } from "@buildanagent/browser-boundary/node";
import { afterAll, beforeAll, describe, test } from "vitest";

const HANDLE = "shop";
const FIRST = { site: "https://shop.example", password: ` made-up "päss" one ` };
const SECOND = { site: "https://mall.example:8443", password: "made-up-two" };
/** Long enough for a person to answer a system prompt. */
const TIMEOUT_MS = 120_000;

describe.skipIf(process.env.BROWSER_BOUNDARY_KEYCHAIN_LIVE !== "1")("on the real keychain", () => {
  let store: KeychainSecretStore;

  beforeAll(async () => {
    store = await createKeychainSecretStore({ service: `buildanagent keychain test ${randomUUID()}` });
  }, TIMEOUT_MS);
  afterAll(() => store?.remove(HANDLE), TIMEOUT_MS);

  test("saves, reads, replaces and removes a password", { timeout: TIMEOUT_MS }, async () => {
    assert.equal(await store.siteOf(HANDLE), undefined);

    await store.save(HANDLE, FIRST);
    assert.equal(await store.siteOf(HANDLE), FIRST.site);
    assert.deepEqual(await store.readPassword(HANDLE), FIRST);

    await store.save(HANDLE, SECOND);
    assert.equal(await store.siteOf(HANDLE), SECOND.site);
    assert.deepEqual(await store.readPassword(HANDLE), SECOND);

    await store.remove(HANDLE);
    assert.equal(await store.siteOf(HANDLE), undefined);
    assert.equal(await store.readPassword(HANDLE), undefined);
  });
});
