// The password store on the system keychain, over a fake of the keychain library. No test here touches a real keychain.
import assert from "node:assert/strict";
import {
  createBrowserBroker,
  isBrowserBoundaryError,
  type SecretStore,
  type StoredPassword,
} from "@buildanagent/browser-boundary";
import { createKeychainSecretStore, KeychainError, type KeychainErrorCode } from "@buildanagent/browser-boundary/node";
import { fakeShell, secretStoreConformanceCases } from "@buildanagent/browser-boundary/testing";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import { FakeKeychain, fakeKeyringModule, libraryError } from "./fake-keyring.js";

let keychain = new FakeKeychain();
vi.mock("@napi-rs/keyring", () => fakeKeyringModule(() => keychain));
vi.mock("@napi-rs/keyring/package.json", () => ({ default: { version: "2.1.3" } }));

const SERVICE = "Test Agent";
const SITES = "Test Agent (sites)";
const TOYS: StoredPassword = { site: "https://toys.example", password: "made-up-horse" };
const MALL: StoredPassword = { site: "https://mall.example", password: "made-up-bottle" };

beforeEach(() => {
  keychain = new FakeKeychain();
});
afterEach(() => {
  vi.useRealTimers();
});

const makeStore = () => createKeychainSecretStore({ service: SERVICE });

async function storeWithToys() {
  const store = await makeStore();
  await store.save("toys", TOYS);
  keychain.calls.length = 0;
  return store;
}

/** A broker whose `auth` profile shows a sign-in page of `site`, and the `ref` of its password field. */
async function brokerOnSignInPage(site: string, passwords: SecretStore) {
  const url = `${site}/sign-in`;
  const shell = fakeShell({ pages: [{ url, nodes: [{ role: "textbox", name: "Password", isPassword: true }] }] });
  const sites = { public: [], auth: ["toys.example", "mall.example"] };
  const broker = createBrowserBroker({ shell, sites, secrets: () => [], passwords });
  await broker.navigate({ partition: "auth", url });
  const { nodes } = await broker.snapshotAccessibility({ sessionId: "session-1", partition: "auth" });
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
  for (const secret of [TOYS.password, MALL.password, "toys", "mall.example"])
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
    const store = await storeWithToys();
    assert.equal(await store.siteOf("toys"), TOYS.site);
    assert.deepEqual(callsMade(), [`get ${SITES}`]);
  });

  test("the entry that siteOf() reads holds no password", async () => {
    await storeWithToys();
    assert.ok(!keychain.textOf(SITES, "toys")?.includes(TOYS.password));
  });
});

describe("making the store", () => {
  test("requires a Secret Service on Linux for every entry it makes", async () => {
    const store = await storeWithToys();
    await store.readPassword("toys");
    await store.remove("toys");
    // One when the store is made, and at least two each for the save, the read and the removal.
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

  test.each([
    ["the package can't be loaded", "@napi-rs/keyring", undefined],
    ["the package isn't installed", "@napi-rs/keyring/package.json", undefined],
    // Before 2.1.0, the library had no Linux option, and used the kernel's store without a word.
    ["the package is an older one", "@napi-rs/keyring/package.json", { default: { version: "2.0.0" } }],
    ["the package is a newer one", "@napi-rs/keyring/package.json", { default: { version: "2.1.4" } }],
  ])("names the exact version to install when %s", async (_name, path, module) => {
    vi.doMock(path, () => {
      if (module === undefined) throw new Error("Cannot find package");
      return module;
    });
    vi.resetModules();
    try {
      const fresh = await import("@buildanagent/browser-boundary/node");
      await assert.rejects(fresh.createKeychainSecretStore({ service: SERVICE }), {
        name: "KeychainError",
        code: "library_missing",
        message: /npm install --save-exact @napi-rs\/keyring@2\.1\.3/,
      });
      assert.deepEqual(keychain.options, []);
    } finally {
      vi.doMock("@napi-rs/keyring", () => fakeKeyringModule(() => keychain));
      vi.doMock("@napi-rs/keyring/package.json", () => ({ default: { version: "2.1.3" } }));
      vi.resetModules();
    }
  });

  test.each(["", "  ", undefined, SITES, "Test Agent (SITES)"])("refuses %j as the service name", async (service) => {
    await assert.rejects(createKeychainSecretStore({ service: service as string }), TypeError);
  });
});

describe("saving", () => {
  test("replaces an entry, its site included", async () => {
    const store = await storeWithToys();
    await store.save("toys", MALL);
    assert.deepEqual([await store.siteOf("toys"), await store.readPassword("toys")], [MALL.site, MALL]);
  });

  test.each<[string, string, unknown]>([
    ["an empty password", "toys", { ...TOYS, password: "" }],
    ["a line break in the password", "toys", { ...TOYS, password: `${TOYS.password}\n` }],
    ["no password", "toys", { site: TOYS.site }],
    ["a site with a path", "toys", { ...TOYS, site: "https://toys.example/login" }],
    ["an http site", "toys", { ...TOYS, site: "http://toys.example" }],
    ["no entry", "toys", undefined],
    ["an empty handle", "", TOYS],
    ["a handle with a NUL character", "toys\0", TOYS],
  ])("refuses %s, and saves nothing", async (_name, handle, entry) => {
    const store = await makeStore();
    await assert.rejects(store.save(handle, entry as StoredPassword), (error: Error) => {
      assert.ok(error instanceof TypeError);
      assert.ok(!error.message.includes("toys"), error.message);
      assert.ok(!error.message.includes(TOYS.password), error.message);
      return true;
    });
    assert.deepEqual(callsMade(), []);
  });

  test("refuses an entry that Windows couldn't store, on every system, and leaves the old one intact", async () => {
    const store = await storeWithToys();
    const tooLong = { ...MALL, password: "x".repeat(1280) };
    await assert.rejects(
      store.save("toys", tooLong),
      (error) => error instanceof TypeError && /long/.test(error.message),
    );
    assert.deepEqual(callsMade(), []);
    assert.deepEqual(await store.readPassword("toys"), TOYS);
  });

  test("stores an entry of exactly 1280 characters, and none that is longer", async () => {
    const store = await storeWithToys();
    const rest = (keychain.textOf(SERVICE, "toys") as string).length - TOYS.password.length;
    const longest = { ...TOYS, password: "x".repeat(1280 - rest) };
    await store.save("toys", longest);
    assert.equal(keychain.textOf(SERVICE, "toys")?.length, 1280);
    assert.deepEqual(await store.readPassword("toys"), longest);
    await assert.rejects(store.save("toys", { ...TOYS, password: `${longest.password}x` }), TypeError);
  });

  test("keeps the entry as it was when the save was called, not as the app changed it later", async () => {
    const store = await makeStore();
    const answer = keychain.openPrompt();
    const entry = { ...TOYS };
    const save = store.save("toys", entry);
    entry.password = MALL.password;
    answer();
    await save;
    assert.deepEqual(await store.readPassword("toys"), TOYS);
  });

  test("leaves no password behind when a first save fails halfway", async () => {
    const store = await makeStore();
    keychain.fail("set", SERVICE, libraryError("NoStorageAccess"));
    await rejectsWith("keychain_refused", store.save("toys", TOYS));
    assert.equal(keychain.textOf(SERVICE, "toys"), undefined);
    assert.equal(await store.readPassword("toys"), undefined);
  });

  test("gives no password when a second save failed halfway, until it is saved again", async () => {
    const store = await storeWithToys();
    keychain.fail("set", SERVICE, libraryError("NoStorageAccess"));
    await rejectsWith("keychain_refused", store.save("toys", MALL));
    const { message } = await rejectsWith("sites_differ", store.readPassword("toys"));
    assert.match(message, /save\(\)/);
    await store.save("toys", MALL);
    assert.deepEqual(await store.readPassword("toys"), MALL);
  });

  test("gives no old password when a changed one for the same site was saved only halfway", async () => {
    const store = await storeWithToys();
    keychain.fail("set", SERVICE, libraryError("NoStorageAccess"));
    await rejectsWith("keychain_refused", store.save("toys", { ...TOYS, password: MALL.password }));
    const { message } = await rejectsWith("save_incomplete", store.readPassword("toys"));
    assert.match(message, /save\(\)/);
  });

  test("keeps the old password when a save fails before it wrote anything", async () => {
    const store = await storeWithToys();
    keychain.fail("set", SITES, libraryError("NoStorageAccess"));
    await rejectsWith("keychain_refused", store.save("toys", MALL));
    assert.deepEqual(await store.readPassword("toys"), TOYS);
  });

  test.each([TOYS.site, MALL.site])("types nothing into %s after a second save failed halfway", async (origin) => {
    const store = await storeWithToys();
    keychain.fail("set", SERVICE, libraryError("NoStorageAccess"));
    await assert.rejects(store.save("toys", MALL));

    const { shell, broker, targetRef } = await brokerOnSignInPage(origin, store);
    await assert.rejects(
      broker.fillPassword({ partition: "auth", targetRef, handle: "toys" }),
      (error) => isBrowserBoundaryError(error) && ["secret_store_failed", "secret_host_mismatch"].includes(error.code),
    );
    assert.deepEqual(shell.typed, []);
  });
});

test("the broker types a saved password into its own site", async () => {
  const { shell, broker, targetRef } = await brokerOnSignInPage(TOYS.site, await storeWithToys());
  await broker.fillPassword({ partition: "auth", targetRef, handle: "toys" });
  assert.deepEqual(
    shell.typed.map(({ text }) => text),
    [TOYS.password],
  );
});

describe("removing", () => {
  test("deletes both entries, and does nothing for a handle that isn't there", async () => {
    const store = await storeWithToys();
    await store.remove("toys");
    assert.equal(keychain.entries.size, 0);
    assert.equal(await store.siteOf("toys"), undefined);
    await store.remove("toys");
    await store.remove("");
  });

  test("leaves the handle known when the password can't be deleted", async () => {
    const store = await storeWithToys();
    keychain.fail("delete", SERVICE, libraryError("NoStorageAccess"));
    const { message } = await rejectsWith("keychain_refused", store.remove("toys"));
    assert.match(message, /remove\(\) again/);
    assert.equal(await store.siteOf("toys"), TOYS.site);
    await store.remove("toys");
    assert.equal(keychain.entries.size, 0);
  });

  test("leaves no password behind when it fails halfway", async () => {
    const store = await storeWithToys();
    keychain.fail("delete", SITES, libraryError("NoStorageAccess"));
    await rejectsWith("keychain_refused", store.remove("toys"));
    assert.equal(keychain.textOf(SERVICE, "toys"), undefined);
    assert.equal(await store.readPassword("toys"), undefined);
    await store.remove("toys");
    assert.equal(keychain.entries.size, 0);
  });

  test("deletes a password whose site entry is gone or can't be read", async () => {
    const store = await storeWithToys();
    keychain.entries.delete(keychain.keyOf(SITES, "toys"));
    await store.remove("toys");
    assert.equal(keychain.entries.size, 0);

    await store.save("toys", TOYS);
    keychain.put(SITES, "toys", "no JSON");
    await store.remove("toys");
    assert.equal(keychain.entries.size, 0);

    await store.save("toys", TOYS);
    keychain.fail("get", SITES, libraryError("BadEncoding"));
    await store.remove("toys");
    assert.equal(keychain.entries.size, 0);
  });
});

describe("an entry that something else changed", () => {
  test("is unknown without its site, and the password isn't opened", async () => {
    const store = await storeWithToys();
    keychain.entries.delete(keychain.keyOf(SITES, "toys"));
    assert.equal(await store.siteOf("toys"), undefined);
    assert.equal(await store.readPassword("toys"), undefined);
    assert.ok(!callsMade().includes(`get ${SERVICE}`));
  });

  test.each([
    "no JSON",
    "null",
    "{}",
    JSON.stringify({ handle: "toys" }),
    JSON.stringify({ handle: "toys", site: "http://toys.example", saveId: "1" }),
    JSON.stringify({ handle: "toys", site: TOYS.site }),
  ])("is refused when the site can't be read: %s", async (text) => {
    const store = await storeWithToys();
    keychain.put(SITES, "toys", text);
    await rejectsWith("entry_unreadable", store.siteOf("toys"));
    await rejectsWith("entry_unreadable", store.readPassword("toys"));
    assert.ok(!callsMade().includes(`get ${SERVICE}`));
  });

  test.each([
    TOYS.password,
    JSON.stringify({ handle: "toys", site: TOYS.site }),
    JSON.stringify({ handle: "toys", site: TOYS.site, saveId: "1", password: "" }),
    JSON.stringify({ handle: "toys", site: TOYS.site, password: TOYS.password }),
    JSON.stringify({ handle: "Toys", site: TOYS.site, saveId: "1", password: TOYS.password }),
  ])("is refused when the password's entry can't be read", async (text) => {
    const store = await storeWithToys();
    keychain.put(SERVICE, "toys", text);
    const { message } = await rejectsWith("entry_unreadable", store.readPassword("toys"));
    assert.match(message, /save\(\)/);
  });
});

describe("a handle that is too long for Windows", () => {
  // 257 characters, which take 514 bytes.
  const LONG = "é".repeat(257);

  test("is unknown without a keychain call, and can't be saved", async () => {
    const store = await makeStore();
    assert.equal(await store.siteOf(LONG), undefined);
    assert.equal(await store.readPassword(LONG), undefined);
    await store.remove(LONG);
    await assert.rejects(store.save(LONG, TOYS), TypeError);
    assert.deepEqual(callsMade(), []);
  });

  test("is one byte longer than the longest that can be saved", async () => {
    const store = await makeStore();
    const longest = `${"é".repeat(256)}x`;
    await store.save(longest, TOYS);
    assert.deepEqual(await store.readPassword(longest), TOYS);
  });
});

describe("a keychain that ignores upper and lower case", () => {
  test.each([
    ["is gone", () => keychain.entries.delete(keychain.keyOf(SITES, "toys"))],
    ["can't be read", () => keychain.put(SITES, "toys", "no JSON")],
  ])("changes no password of another handle whose site entry %s", async (_name, damage) => {
    keychain.ignoresCase = true;
    const store = await storeWithToys();
    damage();
    const before = keychain.textOf(SERVICE, "toys");
    await rejectsWith("handle_taken", store.save("Toys", MALL));
    await rejectsWith("handle_taken", store.remove("Toys"));
    assert.equal(keychain.textOf(SERVICE, "toys"), before);
  });

  test("doesn't give one handle the password of another, and replaces or deletes none", async () => {
    keychain.ignoresCase = true;
    const store = await storeWithToys();
    assert.equal(await store.siteOf("Toys"), undefined);
    assert.equal(await store.readPassword("Toys"), undefined);
    await rejectsWith("handle_taken", store.save("Toys", MALL));
    await rejectsWith("handle_taken", store.remove("Toys"));
    assert.deepEqual(await store.readPassword("toys"), TOYS);
  });
});

describe("a failing keychain", () => {
  test("gives an error without the library's text, which can name the entry", async () => {
    const store = await storeWithToys();
    const text = `denied for "toys" at ${TOYS.site}: ${TOYS.password}`;
    keychain.fail("get", SERVICE, libraryError("NoStorageAccess", text));
    await rejectsWith("keychain_refused", store.readPassword("toys"));
    // A Mac reports a prompt that the person cancelled like this.
    keychain.fail("get", SERVICE, libraryError("PlatformFailure", text));
    const { message } = await rejectsWith("keychain_failed", store.readPassword("toys"));
    assert.match(message, /PlatformFailure.*locked.*refused/);
    keychain.fail("get", SERVICE, libraryError(text, text));
    await rejectsWith("keychain_failed", store.readPassword("toys"));
    keychain.fail("get", SERVICE, undefined);
    await rejectsWith("keychain_failed", store.readPassword("toys"));
  });

  test("gives no library text when an entry can't even be made", async () => {
    const store = await storeWithToys();
    keychain.constructorError = libraryError("PlatformFailure", `no session for "toys"`);
    for (const call of [store.siteOf("toys"), store.save("toys", MALL), store.remove("toys")])
      await rejectsWith("keychain_failed", call);
  });

  test("doesn't block the next call", async () => {
    const store = await storeWithToys();
    keychain.fail("get", SITES, libraryError("PlatformFailure"));
    await assert.rejects(store.siteOf("toys"));
    assert.equal(await store.siteOf("toys"), TOYS.site);
  });
});

describe("a call that is stopped", () => {
  test("makes no keychain call when its signal has already aborted", async () => {
    const store = await storeWithToys();
    const signal = AbortSignal.abort(new Error("stopped"));
    for (const call of [
      () => store.siteOf("toys", { signal }),
      () => store.readPassword("toys", { signal }),
      () => store.save("toys", MALL, { signal }),
      () => store.remove("toys", { signal }),
      () => store.siteOf("", { signal }),
    ])
      await assert.rejects(call(), /stopped/);
    assert.deepEqual(callsMade(), []);
  });

  test("rejects while a prompt is open, and the next call waits until the prompt is answered", async () => {
    const store = await storeWithToys();
    const answer = keychain.openPrompt();
    const stop = new AbortController();
    const first = store.readPassword("toys", { signal: stop.signal });
    await settle();
    stop.abort(new Error("stopped"));
    await assert.rejects(first, /stopped/);

    const second = store.siteOf("toys");
    await settle();
    assert.equal(keychain.calls.length, 1);
    answer();
    assert.equal(await second, TOYS.site);
    // The first call went no further after its prompt was answered.
    assert.deepEqual(callsMade(), [`get ${SITES}`, `get ${SITES}`]);
  });

  test("leaves the queue at once while it waits, and the call behind it keeps its place", async () => {
    const store = await storeWithToys();
    const answer = keychain.openPrompt();
    const first = store.siteOf("toys");
    const stop = new AbortController();
    const second = store.remove("toys", { signal: stop.signal });
    const third = store.siteOf("toys");
    await settle();
    stop.abort(new Error("stopped"));
    await assert.rejects(second, /stopped/);
    await settle();
    assert.equal(keychain.calls.length, 1);
    answer();
    assert.deepEqual(await Promise.all([first, third]), [TOYS.site, TOYS.site]);
    assert.equal(keychain.calls.length, 2);
  });

  test("writes nothing after a save was stopped while a prompt was open", async () => {
    const store = await storeWithToys();
    const stop = new AbortController();
    const answer = keychain.openPrompt();
    const save = store.save("toys", MALL, { signal: stop.signal });
    await settle();
    stop.abort(new Error("stopped"));
    await assert.rejects(save, /stopped/);
    answer();
    await settle();
    assert.deepEqual(callsMade(), [`get ${SITES}`]);
  });
});

describe("a call that is stopped between its two changes", () => {
  test("leaves a save that gives no password", async () => {
    const store = await storeWithToys();
    const answer = keychain.openPrompt({ kind: "set", service: SITES });
    const stop = new AbortController();
    const save = store.save("toys", { ...TOYS, password: MALL.password }, { signal: stop.signal });
    await settle();
    stop.abort(new Error("stopped"));
    await assert.rejects(save, /stopped/);
    answer();
    await rejectsWith("save_incomplete", store.readPassword("toys"));
    assert.ok(!callsMade().includes(`set ${SERVICE}`));
  });

  test("leaves a removal that keeps the handle known and no password", async () => {
    const store = await storeWithToys();
    const answer = keychain.openPrompt({ kind: "delete", service: SERVICE });
    const stop = new AbortController();
    const removal = store.remove("toys", { signal: stop.signal });
    await settle();
    stop.abort(new Error("stopped"));
    await assert.rejects(removal, /stopped/);
    answer();
    assert.equal(await store.siteOf("toys"), TOYS.site);
    assert.equal(keychain.textOf(SERVICE, "toys"), undefined);
  });
});

test("two stores in one process take turns", async () => {
  const [store, other] = [await storeWithToys(), await createKeychainSecretStore({ service: "Other Agent" })];
  const answer = keychain.openPrompt();
  const both = [store.siteOf("toys"), other.siteOf("toys")];
  await settle();
  assert.equal(keychain.calls.length, 1);
  answer();
  assert.deepEqual(await Promise.all(both), [TOYS.site, undefined]);
});

describe("a prompt that nobody answers", () => {
  test("leaves no timer behind once a call got its turn", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await storeWithToys();
    assert.equal(vi.getTimerCount(), 0);
  });

  test("ends a waiting call without a signal after a minute, with an error that says why", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const store = await storeWithToys();
    const answer = keychain.openPrompt();
    const first = store.siteOf("toys");
    const second = rejectsWith("prompt_open", store.siteOf("toys"));
    await vi.advanceTimersByTimeAsync(60_000);
    assert.match((await second).message, /prompt/);
    answer();
    assert.equal(await first, TOYS.site);
    assert.equal(await store.siteOf("toys"), TOYS.site);
  });

  test("lets a waiting call with a signal wait as long as its signal does", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const store = await storeWithToys();
    const answer = keychain.openPrompt();
    const first = store.siteOf("toys");
    const second = store.siteOf("toys", { signal: new AbortController().signal });
    await vi.advanceTimersByTimeAsync(600_000);
    answer();
    assert.deepEqual(await Promise.all([first, second]), [TOYS.site, TOYS.site]);
  });
});
