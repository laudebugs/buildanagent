// The password store on the system keychain, over a fake of the keychain library. No test here touches a real keychain.
import assert from "node:assert/strict";
import { createBrowserBroker, isBrowserBoundaryError, type SecretStore, type StoredPassword } from "@buildanagent/browser-boundary";
import { createKeychainSecretStore, KeychainError, type KeychainErrorCode } from "@buildanagent/browser-boundary/node";
import { fakeShell, secretStoreConformanceCases } from "@buildanagent/browser-boundary/testing";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import { FakeKeychain, fakeKeyringModule, libraryError } from "./fake-keyring.js";

let keychain = new FakeKeychain();
vi.mock("@napi-rs/keyring", () => fakeKeyringModule(() => keychain));

const SERVICE = "Test Agent";
const SITES = "Test Agent (sites)";
const SHOP: StoredPassword = { site: "https://shop.example", password: "made-up-horse" };
const MALL: StoredPassword = { site: "https://mall.example", password: "made-up-bottle" };

beforeEach(() => {
  keychain = new FakeKeychain();
});
afterEach(() => {
  vi.useRealTimers();
});

const makeStore = () => createKeychainSecretStore({ service: SERVICE });

async function storeWithShop() {
  const store = await makeStore();
  await store.save("shop", SHOP);
  keychain.calls.length = 0;
  return store;
}

/** A broker whose `auth` profile shows a sign-in page of `site`, and the `ref` of its password field. */
async function brokerOnSignInPage(site: string, passwords: SecretStore) {
  const url = `${site}/sign-in`;
  const shell = fakeShell({ pages: [{ url, nodes: [{ role: "textbox", name: "Password", isPassword: true }] }] });
  const sites = { public: [], auth: ["shop.example", "mall.example"] };
  const broker = createBrowserBroker({ shell, sites, secrets: () => [], passwords });
  await broker.navigate({ partition: "auth", url });
  const { nodes } = await broker.readSnapshot({ partition: "auth" });
  return { shell, broker, targetRef: nodes[0]?.ref as string };
}

/** The calls so far, such as `get Test Agent`. */
const callsMade = () => keychain.calls.map(({ kind, service }) => `${kind} ${service}`);

/** Lets everything run that waits for nothing outside. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Checks that a promise rejects with this code, and that the error names no handle, site or password. */
async function rejectsWith(code: KeychainErrorCode, promise: Promise<unknown>): Promise<KeychainError> {
  const error = await promise.then(
    () => assert.fail(`resolved, and should reject with ${code}`),
    (reason: unknown) => reason,
  );
  assert.ok(error instanceof KeychainError, String(error));
  assert.equal(error.code, code);
  const text = `${error.stack} ${JSON.stringify(error)} ${String(error.cause)}`;
  for (const secret of [SHOP.password, MALL.password, "shop.example", "mall.example", '"shop"'])
    assert.ok(!text.includes(secret), `the error holds ${secret}`);
  return error;
}

describe("the keychain store keeps the contract of a password store", () => {
  const cases = secretStoreConformanceCases(async (entries) => {
    keychain = new FakeKeychain();
    const store = await makeStore();
    for (const [handle, entry] of Object.entries(entries)) await store.save(handle, entry);
    return store;
  });
  test.each(cases.map(({ name, run }) => [name, run] as const))("%s", (_name, run) => run());

  test("siteOf() never opens the entry that holds the password", async () => {
    const store = await storeWithShop();
    assert.equal(await store.siteOf("shop"), SHOP.site);
    assert.deepEqual(callsMade(), [`get ${SITES}`]);
  });

  test("the entry that siteOf() reads holds no password", async () => {
    await storeWithShop();
    assert.ok(!keychain.textOf(SITES, "shop")?.includes(SHOP.password));
  });
});

describe("making the store", () => {
  test("requires a Secret Service on Linux for every entry it makes", async () => {
    const store = await storeWithShop();
    await store.readPassword("shop");
    await store.remove("shop");
    assert.ok(keychain.options.length >= 7);
    for (const options of keychain.options) assert.deepEqual(options, { linux: { store: "secret-service" } });
  });

  test("fails at once when Linux runs no Secret Service", async () => {
    keychain.constructorError = libraryError("PlatformFailure");
    const { message } = await rejectsWith("keychain_unavailable", makeStore());
    assert.match(message, /Secret Service/);
  });

  test("makes no keychain call", async () => {
    await makeStore();
    assert.deepEqual(callsMade(), []);
  });

  test("names the package to install when it can't be loaded", async () => {
    vi.doMock("@napi-rs/keyring", () => {
      throw new Error("Cannot find package");
    });
    vi.resetModules();
    try {
      const fresh = await import("@buildanagent/browser-boundary/node");
      await assert.rejects(fresh.createKeychainSecretStore({ service: SERVICE }), {
        name: "KeychainError",
        code: "library_missing",
        message: /npm install @napi-rs\/keyring@2\.1\.3/,
      });
    } finally {
      vi.doMock("@napi-rs/keyring", () => fakeKeyringModule(() => keychain));
      vi.resetModules();
    }
  });

  test.each(["", "  ", undefined])("refuses %j as the service name", async (service) => {
    await assert.rejects(createKeychainSecretStore({ service: service as string }), TypeError);
  });
});

describe("saving", () => {
  test("replaces an entry, its site included", async () => {
    const store = await storeWithShop();
    await store.save("shop", MALL);
    assert.deepEqual([await store.siteOf("shop"), await store.readPassword("shop")], [MALL.site, MALL]);
  });

  test.each<[string, string, unknown]>([
    ["an empty password", "shop", { ...SHOP, password: "" }],
    ["a line break in the password", "shop", { ...SHOP, password: `${SHOP.password}\n` }],
    ["no password", "shop", { site: SHOP.site }],
    ["a site with a path", "shop", { ...SHOP, site: "https://shop.example/login" }],
    ["an http site", "shop", { ...SHOP, site: "http://shop.example" }],
    ["no entry", "shop", undefined],
    ["an empty handle", "", SHOP],
    ["a handle with a NUL character", "shop\0", SHOP],
  ])("refuses %s, and saves nothing", async (_name, handle, entry) => {
    const store = await makeStore();
    await assert.rejects(store.save(handle, entry as StoredPassword), (error: Error) => {
      assert.ok(error instanceof TypeError);
      assert.ok(!error.message.includes("shop"), error.message);
      assert.ok(!error.message.includes(SHOP.password), error.message);
      return true;
    });
    assert.deepEqual(callsMade(), []);
  });

  test("leaves no password behind when a first save fails halfway", async () => {
    const store = await makeStore();
    keychain.fail("set", SERVICE, libraryError("NoStorageAccess"));
    await rejectsWith("keychain_refused", store.save("shop", SHOP));
    assert.equal(keychain.textOf(SERVICE, "shop"), undefined);
    assert.equal(await store.readPassword("shop"), undefined);
  });

  test("gives no password when a second save failed halfway, until it is saved again", async () => {
    const store = await storeWithShop();
    keychain.fail("set", SERVICE, libraryError("NoStorageAccess"));
    await rejectsWith("keychain_refused", store.save("shop", MALL));
    const { message } = await rejectsWith("sites_differ", store.readPassword("shop"));
    assert.match(message, /save\(\)/);
    await store.save("shop", MALL);
    assert.deepEqual(await store.readPassword("shop"), MALL);
  });

  test.each([SHOP.site, MALL.site])("types nothing into %s after a second save failed halfway", async (origin) => {
    const store = await storeWithShop();
    keychain.fail("set", SERVICE, libraryError("NoStorageAccess"));
    await assert.rejects(store.save("shop", MALL));

    const { shell, broker, targetRef } = await brokerOnSignInPage(origin, store);
    await assert.rejects(
      broker.fillPassword({ partition: "auth", targetRef, handle: "shop" }),
      (error) => isBrowserBoundaryError(error) && ["secret_store_failed", "secret_host_mismatch"].includes(error.code),
    );
    assert.deepEqual(shell.typed, []);
  });
});

test("the broker types a saved password into its own site", async () => {
  const { shell, broker, targetRef } = await brokerOnSignInPage(SHOP.site, await storeWithShop());
  await broker.fillPassword({ partition: "auth", targetRef, handle: "shop" });
  assert.deepEqual(
    shell.typed.map(({ text }) => text),
    [SHOP.password],
  );
});

describe("removing", () => {
  test("deletes both entries, and does nothing for a handle that isn't there", async () => {
    const store = await storeWithShop();
    await store.remove("shop");
    assert.equal(keychain.entries.size, 0);
    assert.equal(await store.siteOf("shop"), undefined);
    await store.remove("shop");
    await store.remove("");
  });

  test("leaves the handle known when the password can't be deleted", async () => {
    const store = await storeWithShop();
    keychain.fail("delete", SERVICE, libraryError("NoStorageAccess"));
    const { message } = await rejectsWith("keychain_refused", store.remove("shop"));
    assert.match(message, /remove\(\) again/);
    assert.equal(await store.siteOf("shop"), SHOP.site);
    await store.remove("shop");
    assert.equal(keychain.entries.size, 0);
  });

  test("leaves no password behind when it fails halfway", async () => {
    const store = await storeWithShop();
    keychain.fail("delete", SITES, libraryError("NoStorageAccess"));
    await rejectsWith("keychain_refused", store.remove("shop"));
    assert.equal(keychain.textOf(SERVICE, "shop"), undefined);
    assert.equal(await store.readPassword("shop"), undefined);
    await store.remove("shop");
    assert.equal(keychain.entries.size, 0);
  });

  test("deletes a password whose site entry is gone or can't be read", async () => {
    const store = await storeWithShop();
    keychain.entries.delete(keychain.keyOf(SITES, "shop"));
    await store.remove("shop");
    assert.equal(keychain.entries.size, 0);

    await store.save("shop", SHOP);
    keychain.put(SITES, "shop", "no JSON");
    await store.remove("shop");
    assert.equal(keychain.entries.size, 0);

    await store.save("shop", SHOP);
    keychain.fail("get", SITES, libraryError("BadEncoding"));
    await store.remove("shop");
    assert.equal(keychain.entries.size, 0);
  });
});

describe("an entry that something else changed", () => {
  test("is unknown without its site, and the password isn't opened", async () => {
    const store = await storeWithShop();
    keychain.entries.delete(keychain.keyOf(SITES, "shop"));
    assert.equal(await store.siteOf("shop"), undefined);
    assert.equal(await store.readPassword("shop"), undefined);
    assert.ok(!callsMade().includes(`get ${SERVICE}`));
  });

  test.each([
    "no JSON",
    "null",
    "{}",
    JSON.stringify({ handle: "shop" }),
    JSON.stringify({ handle: "shop", site: "http://shop.example" }),
  ])("is refused when the site can't be read: %s", async (text) => {
    const store = await storeWithShop();
    keychain.put(SITES, "shop", text);
    await rejectsWith("entry_unreadable", store.siteOf("shop"));
    await rejectsWith("entry_unreadable", store.readPassword("shop"));
    assert.ok(!callsMade().includes(`get ${SERVICE}`));
  });

  test.each([
    SHOP.password,
    JSON.stringify({ handle: "shop", site: SHOP.site }),
    JSON.stringify({ handle: "shop", site: SHOP.site, password: "" }),
  ])("is refused when the password's entry can't be read", async (text) => {
    const store = await storeWithShop();
    keychain.put(SERVICE, "shop", text);
    const { message } = await rejectsWith("entry_unreadable", store.readPassword("shop"));
    assert.match(message, /save\(\)/);
  });
});

describe("a keychain that ignores upper and lower case", () => {
  test("doesn't give one handle the password of another, and replaces or deletes none", async () => {
    keychain.ignoresCase = true;
    const store = await storeWithShop();
    assert.equal(await store.siteOf("Shop"), undefined);
    assert.equal(await store.readPassword("Shop"), undefined);
    await rejectsWith("handle_taken", store.save("Shop", MALL));
    await store.remove("Shop");
    assert.deepEqual(await store.readPassword("shop"), SHOP);
  });
});

describe("a failing keychain", () => {
  test("gives an error without the library's text, which can name the entry", async () => {
    const store = await storeWithShop();
    const text = `denied for "shop" at ${SHOP.site}: ${SHOP.password}`;
    keychain.fail("get", SERVICE, libraryError("NoStorageAccess", text));
    await rejectsWith("keychain_refused", store.readPassword("shop"));
    keychain.fail("get", SERVICE, libraryError("PlatformFailure", text));
    assert.match((await rejectsWith("keychain_failed", store.readPassword("shop"))).message, /PlatformFailure/);
    keychain.fail("get", SERVICE, libraryError(text, text));
    await rejectsWith("keychain_failed", store.readPassword("shop"));
    keychain.fail("get", SERVICE, undefined);
    await rejectsWith("keychain_failed", store.readPassword("shop"));
  });

  test("doesn't block the next call", async () => {
    const store = await storeWithShop();
    keychain.fail("get", SITES, libraryError("PlatformFailure"));
    await assert.rejects(store.siteOf("shop"));
    assert.equal(await store.siteOf("shop"), SHOP.site);
  });
});

describe("a call that is stopped", () => {
  test("makes no keychain call when its signal has already aborted", async () => {
    const store = await storeWithShop();
    const signal = AbortSignal.abort(new Error("stopped"));
    for (const call of [
      () => store.siteOf("shop", { signal }),
      () => store.readPassword("shop", { signal }),
      () => store.save("shop", MALL, { signal }),
      () => store.remove("shop", { signal }),
      () => store.siteOf("", { signal }),
    ])
      await assert.rejects(call(), /stopped/);
    assert.deepEqual(callsMade(), []);
  });

  test("rejects while a prompt is open, and the next call waits until the prompt is answered", async () => {
    const store = await storeWithShop();
    const answer = keychain.openPrompt();
    const stop = new AbortController();
    const first = store.readPassword("shop", { signal: stop.signal });
    await settle();
    stop.abort(new Error("stopped"));
    await assert.rejects(first, /stopped/);

    const second = store.siteOf("shop");
    await settle();
    assert.equal(keychain.calls.length, 1);
    answer();
    assert.equal(await second, SHOP.site);
    // The first call went no further after its prompt was answered.
    assert.deepEqual(callsMade(), [`get ${SITES}`, `get ${SITES}`]);
  });

  test("leaves the queue at once while it waits, and the call behind it keeps its place", async () => {
    const store = await storeWithShop();
    const answer = keychain.openPrompt();
    const first = store.siteOf("shop");
    const stop = new AbortController();
    const second = store.remove("shop", { signal: stop.signal });
    const third = store.siteOf("shop");
    await settle();
    stop.abort(new Error("stopped"));
    await assert.rejects(second, /stopped/);
    await settle();
    assert.equal(keychain.calls.length, 1);
    answer();
    assert.deepEqual(await Promise.all([first, third]), [SHOP.site, SHOP.site]);
    assert.equal(keychain.calls.length, 2);
  });

  test("writes nothing after a save was stopped while a prompt was open", async () => {
    const store = await storeWithShop();
    const stop = new AbortController();
    const answer = keychain.openPrompt();
    const save = store.save("shop", MALL, { signal: stop.signal });
    await settle();
    stop.abort(new Error("stopped"));
    await assert.rejects(save, /stopped/);
    answer();
    await settle();
    assert.deepEqual(callsMade(), [`get ${SITES}`]);
  });
});

describe("a prompt that nobody answers", () => {
  test("ends a waiting call without a signal after a minute, with an error that says why", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const store = await storeWithShop();
    const answer = keychain.openPrompt();
    const first = store.siteOf("shop");
    const second = rejectsWith("prompt_open", store.siteOf("shop"));
    await vi.advanceTimersByTimeAsync(60_000);
    assert.match((await second).message, /prompt/);
    answer();
    assert.equal(await first, SHOP.site);
    assert.equal(await store.siteOf("shop"), SHOP.site);
  });

  test("lets a waiting call with a signal wait as long as its signal does", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const store = await storeWithShop();
    const answer = keychain.openPrompt();
    const first = store.siteOf("shop");
    const second = store.siteOf("shop", { signal: new AbortController().signal });
    await vi.advanceTimersByTimeAsync(600_000);
    answer();
    assert.deepEqual(await Promise.all([first, second]), [SHOP.site, SHOP.site]);
  });
});
