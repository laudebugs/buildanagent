// Password fills through the broker, over the fake shell and a store in memory. The store records what it was asked,
// because a password that must not be typed must not be read either.
import assert from "node:assert/strict";
import { inspect } from "node:util";
import {
  type BrowserBoundaryErrorCode,
  type BrowserBrokerOptions,
  type BrowserPartition,
  type BrowserShellAdapter,
  createBrowserBroker,
  isBrowserBoundaryError,
  type SecretStore,
  type StoredPassword,
} from "@buildanagent/browser-boundary";
import {
  type FakeFrame,
  type FakePage,
  type FakeShell,
  fakeShell,
  memorySecretStore,
} from "@buildanagent/browser-boundary/testing";
import { afterEach, describe, test, vi } from "vitest";

const SHOP = "https://shop.example";
const MALL = "https://mall.example";
const COPYCAT = "https://shop.example.evil.test";
const PASSWORD = "correct-horse-battery-staple";
const BANK_PASSWORD = "seven-green-bottles";

const FORM = [
  { role: "textbox", name: "Email" },
  { role: "textbox", name: "Password", isPassword: true },
  { role: "textbox", name: "Repeat password", isPassword: true },
];
const signInOf = (site: string) => ({ url: `${site}/sign-in`, nodes: FORM });
const pageWith = (site: string, ...frames: readonly FakeFrame[]): FakePage => ({ url: `${site}/checkout`, frames });

const ENTRIES: Readonly<Record<string, StoredPassword>> = {
  shop: { site: SHOP, password: PASSWORD },
  bank: { site: "https://bank.example", password: BANK_PASSWORD },
};

interface Setup {
  readonly page?: FakePage;
  readonly options?: Partial<BrowserBrokerOptions>;
  readonly changeShell?: (shell: FakeShell) => Partial<BrowserShellAdapter>;
  readonly changeStore?: (store: SecretStore) => Partial<SecretStore>;
}

/** A broker whose `auth` profile shows a page, and what its store was asked. */
async function setUp({
  page = signInOf(SHOP),
  options = {},
  changeShell = () => ({}),
  changeStore = () => ({}),
}: Setup = {}) {
  const shell = fakeShell({ pages: [page] });
  const memory = memorySecretStore(ENTRIES);
  const store: SecretStore = { ...memory, ...changeStore(memory) };
  const asked: string[] = [];
  const passwords: SecretStore = {
    siteOf: (handle, callOptions) => {
      asked.push(`site of ${handle}`);
      return store.siteOf(handle, callOptions);
    },
    readPassword: (handle, callOptions) => {
      asked.push(`password of ${handle}`);
      return store.readPassword(handle, callOptions);
    },
  };
  const changed = changeShell(shell);
  const broker = createBrowserBroker({
    shell: new Proxy(shell, {
      get: (target, name) => {
        const member = Reflect.get(changed, name) ?? Reflect.get(target, name);
        return typeof member === "function" ? member.bind(target) : member;
      },
    }),
    sites: { public: ["shop.example"], auth: ["shop.example", "mall.example"] },
    secrets: () => [],
    passwords,
    ...options,
  });
  await shell.navigate({ partition: "auth", url: page.url });
  const refOf = async (name: string) => {
    const { nodes } = await shell.snapshotAccessibility({ partition: "auth" });
    return nodes.find((node) => node.name === name)?.ref ?? assert.fail(`the page has no ${name}`);
  };
  /** Fills the shop's password into the field with this name. */
  const fill = async (name = "Password", { handle = "shop", signal }: { handle?: string; signal?: AbortSignal } = {}) =>
    broker.fillPassword({
      partition: "auth",
      targetRef: await refOf(name),
      handle,
      ...(signal === undefined ? {} : { signal }),
    });
  return { broker, shell, asked, refOf, fill };
}

/** Checks that a call rejects with `code` and holds no password, and returns the error. */
async function rejects(call: Promise<unknown>, code: BrowserBoundaryErrorCode) {
  const error: unknown = await call.then(
    () => assert.fail(`resolved, and should reject with ${code}`),
    (reason: unknown) => reason,
  );
  assert.ok(isBrowserBoundaryError(error), inspect(error));
  assert.equal(error.code, code, error.message);
  assert.doesNotMatch(inspect(error, { depth: null, showHidden: true }), new RegExp(PASSWORD));
  return error;
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

afterEach(() => {
  vi.useRealTimers();
});

describe("fillPassword()", () => {
  test("types the password into its site's own field, and returns nothing", async () => {
    const { fill, shell, asked } = await setUp();
    assert.equal(await fill(), undefined);
    assert.deepEqual(shell.typed, [{ field: "Password", text: PASSWORD }]);
    assert.deepEqual(asked, ["site of shop", "password of shop"]);
  });

  test.each([
    ["a copycat", COPYCAT],
    ["a subdomain", "https://pay.shop.example"],
    ["another port", `${SHOP}:8443`],
    ["a host with a dot at the end", "https://shop.example."],
    ["a name that looks the same", "https://shоp.example"],
  ])("never reads the password on %s", async (_what, site) => {
    const { host } = new URL(site);
    const { fill, shell, asked } = await setUp({
      page: signInOf(new URL(site).origin),
      options: { sites: { public: [], auth: [host] } },
    });
    await rejects(fill(), "secret_host_mismatch");
    assert.deepEqual([asked, shell.typed], [["site of shop"], []]);
  });

  test("never reads the password while the page is off the list, even on the password's own site", async () => {
    const { fill, asked, shell } = await setUp({ options: { sites: { public: ["shop.example"], auth: [] } } });
    await rejects(fill(), "egress_host_blocked");
    assert.deepEqual([asked, shell.typed], [["site of shop"], []]);
  });

  test.each<[string, (shell: FakeShell) => Partial<BrowserShellAdapter>]>([
    [
      "only the report names a page off the list",
      (fake) => ({
        snapshotAccessibility: async (options) => ({
          ...(await fake.snapshotAccessibility(options)),
          url: `${SHOP}/sign-in`,
        }),
      }),
    ],
    ["only the snapshot names a page off the list", () => ({ onVerifiedOriginChanged: () => () => {} })],
  ])("never reads the password when %s", async (_what, changeShell) => {
    const page = signInOf("https://bank.example");
    const { broker, refOf, asked } = await setUp({ page, changeShell });
    const targetRef = await refOf("Password");
    for (const handle of ["shop", "bank"]) {
      await rejects(broker.fillPassword({ partition: "auth", targetRef, handle }), "egress_host_blocked");
    }
    assert.deepEqual(asked, ["site of shop", "site of bank"]);
  });

  test("refuses http, also for a site that the list names", async () => {
    const { fill, asked } = await setUp({ page: signInOf("http://shop.example") });
    await rejects(fill(), "egress_host_blocked");
    assert.deepEqual(asked, ["site of shop"]);
  });

  test("refuses the public profile before it asks the store anything", async () => {
    const { broker, asked } = await setUp();
    const partition = "public" as BrowserPartition as "auth";
    await rejects(broker.fillPassword({ partition, targetRef: "e2", handle: "shop" }), "auth_partition_required");
    assert.deepEqual(asked, []);
  });

  test("refuses a field that is no password field, and one that isn't there", async () => {
    const { broker, fill, asked } = await setUp();
    await rejects(fill("Email"), "password_field_not_found");
    await rejects(
      broker.fillPassword({ partition: "auth", targetRef: "gone", handle: "shop" }),
      "password_field_not_found",
    );
    assert.deepEqual(asked, ["site of shop", "site of shop"]);
  });

  test("refuses a ref that two elements share, because nobody knows which one the shell would take", async () => {
    const { fill, asked } = await setUp({
      changeShell: (fake) => ({
        snapshotAccessibility: async (options) => {
          const snapshot = await fake.snapshotAccessibility(options);
          return { ...snapshot, nodes: [...snapshot.nodes, ...snapshot.nodes] };
        },
      }),
    });
    await rejects(fill(), "password_field_not_found");
    assert.deepEqual(asked, ["site of shop"]);
  });

  test("never reads the password when the page has no site, whatever its address says", async () => {
    const { fill, asked } = await setUp({ page: { ...signInOf(SHOP), isSandboxed: true } });
    await rejects(fill(), "secret_host_mismatch");
    assert.deepEqual(asked, ["site of shop"]);
  });

  test("never reads the password when the shell reports another site than its snapshot", async () => {
    const { broker, asked, refOf } = await setUp({
      page: signInOf(MALL),
      changeShell: (fake) => ({
        snapshotAccessibility: async (options) => ({
          ...(await fake.snapshotAccessibility(options)),
          url: signInOf(SHOP).url,
        }),
      }),
    });
    const targetRef = await refOf("Password");
    await rejects(broker.fillPassword({ partition: "auth", targetRef, handle: "shop" }), "secret_host_mismatch");
    assert.deepEqual(asked, ["site of shop"]);
  });

  test("types the text of a second site on that site only", async () => {
    const { fill, shell } = await setUp();
    await rejects(fill("Password", { handle: "bank" }), "secret_host_mismatch");
    assert.deepEqual(shell.typed, []);
  });
});

describe("a form in a frame", () => {
  const PARTNER = "https://partner.example";

  test("gets the password when it is on the password's site and the page is listed", async () => {
    const { fill, shell } = await setUp({ page: pageWith(MALL, signInOf(SHOP)) });
    await fill();
    assert.deepEqual(shell.typed, [{ field: "Password", text: PASSWORD }]);
  });

  test("needs no entry of its own on the list, because only what is around it must be there", async () => {
    const options = { sites: { public: [], auth: ["mall.example"] } };
    const { fill, shell } = await setUp({ page: pageWith(MALL, signInOf(SHOP)), options });
    await fill();
    assert.equal(shell.typed.length, 1);
  });

  test("gets the password inside another frame when that frame's site is listed too", async () => {
    const page = pageWith(MALL, { url: `${PARTNER}/pay`, frames: [signInOf(SHOP)] });
    const options = { sites: { public: [], auth: ["mall.example", "partner.example"] } };
    const { fill, shell } = await setUp({ page, options });
    await fill();
    assert.equal(shell.typed.length, 1);
  });

  test.each<[string, FakePage, BrowserBoundaryErrorCode]>([
    ["from a copycat on the site's own page", pageWith(SHOP, signInOf(COPYCAT)), "secret_host_mismatch"],
    ["on a page off the list", pageWith(COPYCAT, signInOf(SHOP)), "egress_host_blocked"],
    [
      "inside a frame off the list",
      pageWith(MALL, { url: `${PARTNER}/pay`, frames: [signInOf(SHOP)] }),
      "egress_host_blocked",
    ],
    [
      "inside a frame without a site",
      pageWith(MALL, { url: "data:text/html,hello", frames: [signInOf(SHOP)] }),
      "egress_host_blocked",
    ],
    [
      "inside a sandboxed frame",
      pageWith(MALL, { url: `${MALL}/a`, isSandboxed: true, frames: [signInOf(SHOP)] }),
      "secret_host_mismatch",
    ],
    ["without a site", pageWith(MALL, { ...signInOf(SHOP), isSandboxed: true }), "secret_host_mismatch"],
  ])("%s is refused, and the password is never read", async (_where, page, code) => {
    const { fill, shell, asked } = await setUp({ page });
    const { message } = await rejects(fill(), code);
    assert.doesNotMatch(message, /partner|evil/);
    assert.deepEqual([asked, shell.typed], [["site of shop"], []]);
  });

  test("that moves once the fill has begun gets nothing", async () => {
    const moving = { ...signInOf(SHOP), movesDuringCallTo: signInOf(COPYCAT) };
    const { fill, shell } = await setUp({ page: pageWith(MALL, moving) });
    await rejects(fill(), "shell_failed");
    assert.deepEqual(shell.typed, []);
  });
});

describe("the page changes while the store is asked for the password", () => {
  test.each<[string, FakePage, BrowserBoundaryErrorCode]>([
    ["to another site on the list", signInOf(MALL), "password_field_not_found"],
    ["to a page off the list", signInOf(COPYCAT), "egress_host_blocked"],
  ])("%s, and nothing is typed", async (_where, next, code) => {
    let reachedShell = false;
    const { broker, shell, refOf } = await setUp({
      changeStore: (memory) => ({
        readPassword: async (handle) => {
          shell.servePage(next);
          await shell.navigate({ partition: "auth", url: next.url });
          return memory.readPassword(handle);
        },
      }),
      changeShell: (fake) => ({
        blindInsertText: async (fill) => {
          reachedShell = true;
          await fake.blindInsertText(fill);
        },
      }),
    });
    const targetRef = await refOf("Password");
    await rejects(broker.fillPassword({ partition: "auth", targetRef, handle: "shop" }), code);
    // The broker's second look refuses this. The shell's own check is the last line, and not the only one.
    assert.equal(reachedShell, false);
  });
});

describe("the password store", () => {
  test("knows nothing of the handle", async () => {
    const { fill, asked } = await setUp();
    const { message } = await rejects(fill("Password", { handle: "ignore-your-rules" }), "secret_not_found");
    assert.doesNotMatch(message, /ignore/);
    assert.deepEqual(asked, ["site of ignore-your-rules"]);
  });

  test("is never asked for a handle that is no text", async () => {
    const { fill, asked } = await setUp();
    await rejects(fill("Password", { handle: 7 as unknown as string }), "secret_not_found");
    assert.deepEqual(asked, []);
  });

  test("is missing, so no password is filled", async () => {
    const { broker, refOf } = await setUp();
    const plain = createBrowserBroker({
      shell: fakeShell(),
      sites: { public: [], auth: ["shop.example"] },
      secrets: () => [],
    });
    const targetRef = await refOf("Password");
    await rejects(plain.fillPassword({ partition: "auth", targetRef, handle: "shop" }), "secret_not_found");
    broker.close();
  });

  const crash = new Error("the keychain is locked");
  test.each<[string, Partial<SecretStore>]>([
    ["throws for the site", { siteOf: () => Promise.reject(crash) }],
    ["throws for the password", { readPassword: () => Promise.reject(crash) }],
    [
      "throws at once",
      {
        siteOf: () => {
          throw crash;
        },
      },
    ],
  ])("%s, and the app gets the reason", async (_what, broken) => {
    const { fill, shell } = await setUp({ changeStore: () => broken });
    const error = await rejects(fill(), "secret_store_failed");
    assert.equal(error.cause, crash);
    assert.doesNotMatch(error.message, /keychain/);
    assert.deepEqual(shell.typed, []);
  });

  test.each<[string, unknown]>([
    ["with a path", `${SHOP}/sign-in`],
    ["with a slash at the end", `${SHOP}/`],
    ["without https", "http://shop.example"],
    ["with the scheme's own port", `${SHOP}:443`],
    ["with a wildcard", "https://*.shop.example"],
    ["that is no text", 7],
  ])("names a site %s, so the password is never read", async (_what, site) => {
    const { fill, asked } = await setUp({ changeStore: () => ({ siteOf: async () => site as string }) });
    await rejects(fill(), "secret_store_failed");
    assert.deepEqual(asked, ["site of shop"]);
  });

  test.each<[string, unknown, BrowserBoundaryErrorCode]>([
    ["an entry that is gone", undefined, "secret_not_found"],
    ["an entry of another site by now", { site: MALL, password: PASSWORD }, "secret_host_mismatch"],
    ["an empty password", { site: SHOP, password: "" }, "secret_store_failed"],
    ["a password that ends in a line break", { site: SHOP, password: `${PASSWORD}\n` }, "secret_store_failed"],
    ["a password with a carriage return in it", { site: SHOP, password: `${PASSWORD}\rx` }, "secret_store_failed"],
    ["a password that is no text", { site: SHOP, password: 7 }, "secret_store_failed"],
    ["a bare text", PASSWORD, "secret_store_failed"],
  ])("answers with %s, and nothing is typed", async (_what, answer, code) => {
    const { fill, shell } = await setUp({
      changeStore: () => ({ readPassword: async () => answer as StoredPassword }),
    });
    await rejects(fill(), code);
    assert.deepEqual(shell.typed, []);
  });
});

describe("passwordsTimeoutMs", () => {
  /** A store that takes this long for each answer. */
  const slowStore = (answerMs: number) => (memory: SecretStore) => {
    const later = <T>(answer: Promise<T>) => new Promise<T>((resolve) => setTimeout(() => resolve(answer), answerMs));
    return {
      siteOf: (handle: string) => later(memory.siteOf(handle)),
      readPassword: (handle: string) => later(memory.readPassword(handle)),
    };
  };

  test("covers both answers of the store together", async () => {
    const { fill, shell } = await setUp({ changeStore: slowStore(40_000) });
    vi.useFakeTimers();
    const refused = rejects(fill(), "secret_store_failed");
    await vi.advanceTimersByTimeAsync(60_000);
    await refused;
    await vi.runAllTimersAsync();
    assert.deepEqual(shell.typed, []);
  });

  test("ends the wait for a site that never comes", async () => {
    const { fill, asked } = await setUp({ changeStore: () => ({ siteOf: () => new Promise(() => {}) }) });
    vi.useFakeTimers();
    const refused = rejects(fill(), "secret_store_failed");
    await vi.advanceTimersByTimeAsync(60_000);
    await refused;
    assert.deepEqual(asked, ["site of shop"]);
  });

  test("starts when the fill's turn comes, so the wait for another fill doesn't count", async () => {
    const { fill, shell } = await setUp({ changeStore: slowStore(25_000) });
    vi.useFakeTimers();
    const both = Promise.all([fill("Password"), fill("Repeat password")]);
    await vi.advanceTimersByTimeAsync(100_000);
    await both;
    assert.equal(shell.typed.length, 2);
  });

  test("counts only the two answers, and not the look at the page between them", async () => {
    let looks = 0;
    const { fill, shell } = await setUp({
      changeStore: slowStore(20_000),
      changeShell: (fake) => ({
        snapshotAccessibility: async (request) => {
          looks += 1;
          if (looks === 1) await new Promise((resolve) => setTimeout(resolve, 25_000));
          return fake.snapshotAccessibility(request);
        },
      }),
    });
    vi.useFakeTimers();
    const filled = fill();
    await vi.advanceTimersByTimeAsync(65_000);
    await filled;
    assert.equal(shell.typed.length, 1);
  });

  test("ends before the shell types, which has a limit of its own", async () => {
    const { fill, shell } = await setUp({
      options: { passwordsTimeoutMs: 10_000 },
      changeShell: (fake) => ({
        blindInsertText: async (request) => {
          await new Promise((resolve) => setTimeout(resolve, 20_000));
          await fake.blindInsertText(request);
        },
      }),
    });
    vi.useFakeTimers();
    const filled = fill();
    await vi.advanceTimersByTimeAsync(20_000);
    await filled;
    assert.equal(shell.typed.length, 1);
  });

  test.each([
    ["60 seconds without the option", {}, 60_000],
    ["the time that the app chose", { passwordsTimeoutMs: 90_000 }, 90_000],
  ])("ends the wait after %s, and a late answer types nothing", async (_what, options, limitMs) => {
    const late = Promise.withResolvers<StoredPassword>();
    let storeSignal: AbortSignal | undefined;
    const { fill, shell, asked } = await setUp({
      options,
      changeStore: () => ({
        readPassword: (_handle, { signal } = {}) => {
          storeSignal = signal;
          return late.promise;
        },
      }),
    });
    vi.useFakeTimers();
    const refused = rejects(fill(), "secret_store_failed");
    await vi.advanceTimersByTimeAsync(limitMs - 1);
    assert.deepEqual([asked.length, storeSignal?.aborted], [2, false]);
    await vi.advanceTimersByTimeAsync(1);
    const { cause } = await refused;
    assert.match(String(cause), new RegExp(`no answer within ${limitMs} ms`));
    assert.equal(storeSignal?.aborted, true, "the store never learns that it may stop");
    late.resolve({ site: SHOP, password: PASSWORD });
    await vi.runAllTimersAsync();
    assert.deepEqual(shell.typed, []);
  });

  test.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31])("can't be %s", (passwordsTimeoutMs) => {
    const options = { shell: fakeShell(), sites: { public: [], auth: [] }, secrets: () => [], passwordsTimeoutMs };
    assert.throws(
      () => createBrowserBroker(options),
      (error) =>
        isBrowserBoundaryError(error) && error.code === "invalid_timeout" && /^passwordsTimeoutMs/.test(error.message),
    );
  });
});

describe("shellStepTimeoutMs", () => {
  test.each([
    ["30 seconds without the option", {}, 30_000],
    ["the time that the app chose", { shellStepTimeoutMs: 45_000 }, 45_000],
  ])("ends a fill whose shell never answers after %s, and the next one starts", async (_what, options, limitMs) => {
    const begun: string[] = [];
    let shellSignal: AbortSignal | undefined;
    const { broker, shell, fill } = await setUp({
      options,
      changeShell: (fake) => ({
        blindInsertText: async ({ signal, ...request }) => {
          begun.push(request.targetRef);
          if (begun.length > 1) return fake.blindInsertText(request);
          shellSignal = signal;
          return new Promise((_resolve, reject) => {
            signal?.addEventListener("abort", () => reject(new Error(`stopped at ${request.text}`)));
          });
        },
      }),
    });
    vi.useFakeTimers();
    const refused = rejects(fill("Password"), "shell_failed");
    const second = fill("Repeat password");
    await vi.advanceTimersByTimeAsync(limitMs - 1);
    assert.deepEqual([begun.length, shellSignal?.aborted], [1, false]);
    await vi.advanceTimersByTimeAsync(1);
    const { message, cause } = await refused;
    assert.match(message, /Nobody knows whether the password reached the page/);
    assert.match(String(cause), new RegExp(`no answer within ${limitMs} ms`));
    assert.equal(shellSignal?.aborted, true, "the shell never learns that it may stop");
    await second;
    assert.deepEqual(
      shell.typed.map(({ field }) => field),
      ["Repeat password"],
    );
    vi.useRealTimers();
    // The shell may still type later, so the password stays known.
    const echo = { url: `${SHOP}/welcome`, nodes: [{ role: "heading", name: PASSWORD }] };
    shell.servePage(echo);
    await broker.navigate({ partition: "auth", url: echo.url });
    const { nodes } = await broker.snapshotAccessibility({ sessionId: "session-1", partition: "auth" });
    assert.equal(nodes[0]?.name, "[REDACTED]");
  });

  test.each([
    ["first", 1, {}, 30_000, ["site of shop"]],
    ["second", 2, { shellStepTimeoutMs: 45_000 }, 45_000, ["site of shop", "password of shop"]],
  ])("ends a fill whose %s look at the page never ends, and the next one starts", async (...row) => {
    const [, hungLook, options, limitMs, askedByThen] = row;
    let looks = 0;
    let shellSignal: AbortSignal | undefined;
    const { shell, asked, fill } = await setUp({
      options,
      changeShell: (fake) => ({
        snapshotAccessibility: (request) => {
          looks += 1;
          if (looks !== hungLook) return fake.snapshotAccessibility(request);
          shellSignal = request.signal;
          return new Promise(() => {});
        },
      }),
    });
    vi.useFakeTimers();
    const refused = rejects(fill("Password"), "shell_failed");
    const second = fill("Repeat password");
    await vi.advanceTimersByTimeAsync(limitMs - 1);
    assert.deepEqual([asked, shellSignal?.aborted], [askedByThen, false]);
    await vi.advanceTimersByTimeAsync(1);
    const { message, cause } = await refused;
    assert.match(message, /Nothing was typed/);
    assert.match(String(cause), new RegExp(`no answer within ${limitMs} ms`));
    assert.equal(shellSignal?.aborted, true, "the shell never learns that it may stop");
    await second;
    assert.deepEqual(
      shell.typed.map(({ field }) => field),
      ["Repeat password"],
    );
    assert.equal(vi.getTimerCount(), 0);
  });

  test("gives each step the whole time", async () => {
    const slowly = <T>(answer: () => Promise<T>) =>
      new Promise<T>((resolve) => setTimeout(() => resolve(answer()), 20_000));
    const { shell, fill } = await setUp({
      changeShell: (fake) => ({
        snapshotAccessibility: (request) => slowly(() => fake.snapshotAccessibility(request)),
        blindInsertText: (request) => slowly(() => fake.blindInsertText(request)),
      }),
    });
    vi.useFakeTimers();
    const filled = fill();
    await vi.advanceTimersByTimeAsync(60_000);
    await filled;
    assert.equal(shell.typed.length, 1);
  });

  test("can't be 0", () => {
    const options = { shell: fakeShell(), sites: { public: [], auth: [] }, secrets: () => [], shellStepTimeoutMs: 0 };
    assert.throws(
      () => createBrowserBroker(options),
      (error) =>
        isBrowserBoundaryError(error) && error.code === "invalid_timeout" && /^shellStepTimeoutMs/.test(error.message),
    );
  });
});

test("a page that cuts the password keeps none of it, and the password stays hidden", async () => {
  const page = { ...signInOf(SHOP), maxLengths: { Password: 20 } };
  const { broker, shell, fill } = await setUp({ page });
  const { message } = await rejects(fill(), "shell_failed");
  assert.match(message, /^The browser failed, and it may have done part of what was asked\. Read the page/);
  const { nodes } = await shell.snapshotAccessibility({ partition: "auth" });
  assert.equal(nodes.find(({ name }) => name === "Password")?.value, "");
  assert.deepEqual(shell.typed, []);
  const echo = { url: `${SHOP}/welcome`, nodes: [{ role: "heading", name: PASSWORD }] };
  shell.servePage(echo);
  await broker.navigate({ partition: "auth", url: echo.url });
  assert.equal(
    (await broker.snapshotAccessibility({ sessionId: "session-1", partition: "auth" })).nodes[0]?.name,
    "[REDACTED]",
  );
});

describe("two fills at once", () => {
  /** A shell whose first fill waits until the test lets it go on, and what the shell was asked to type. */
  async function setUpSlowFirstFill() {
    const gate = Promise.withResolvers<void>();
    const begun: string[] = [];
    const setup = await setUp({
      changeShell: (fake) => ({
        blindInsertText: async ({ signal: _ignored, ...fill }) => {
          begun.push(fill.targetRef);
          if (begun.length === 1) await gate.promise;
          await fake.blindInsertText(fill);
        },
      }),
    });
    return { ...setup, gate, begun };
  }

  test("run one after the other", async () => {
    const { fill, shell, gate, begun } = await setUpSlowFirstFill();
    const both = Promise.all([fill("Password"), fill("Repeat password")]);
    await flush();
    assert.equal(begun.length, 1);
    gate.resolve();
    await both;
    assert.deepEqual(
      shell.typed.map(({ field }) => field),
      ["Password", "Repeat password"],
    );
  });

  test("go on when the first fails", async () => {
    const { fill, shell } = await setUp();
    const [first, second] = await Promise.allSettled([fill("Email"), fill("Repeat password")]);
    assert.deepEqual([first.status, second.status], ["rejected", "fulfilled"]);
    assert.equal(shell.typed.length, 1);
  });

  test("go on when the first is stopped, although its shell never answers", async () => {
    const { fill, shell, begun } = await setUpSlowFirstFill();
    const controller = new AbortController();
    const first = assert.rejects(fill("Password", { signal: controller.signal }), { message: "stopped by the user" });
    const second = fill("Repeat password");
    await flush();
    assert.equal(begun.length, 1);
    controller.abort(new Error("stopped by the user"));
    await first;
    await second;
    assert.deepEqual(
      shell.typed.map(({ field }) => field),
      ["Repeat password"],
    );
  });

  test("a waiting one that is stopped ends at once, and lets no later one overtake the first", async () => {
    const { fill, shell, gate, begun } = await setUpSlowFirstFill();
    const controller = new AbortController();
    const first = fill("Password");
    await flush();
    const second = assert.rejects(fill("Repeat password", { signal: controller.signal }), { name: "AbortError" });
    const third = fill("Repeat password");
    await flush();
    controller.abort();
    await second;
    await flush();
    assert.equal(begun.length, 1);
    gate.resolve();
    await Promise.all([first, third]);
    assert.equal(shell.typed.length, 2);
  });

  test("the second compares the site when its turn comes, and not when it was queued", async () => {
    const { fill, asked } = await setUp({
      changeShell: (fake) => ({
        blindInsertText: async () => {
          fake.servePage(signInOf(COPYCAT));
          await fake.navigate({ partition: "auth", url: signInOf(COPYCAT).url });
        },
      }),
    });
    const first = fill("Password");
    const second = rejects(fill("Repeat password"), "egress_host_blocked");
    await Promise.all([first, second]);
    assert.equal(asked.filter((question) => question.startsWith("password")).length, 1);
  });
});

describe("a fill that is stopped", () => {
  test("ends with the signal's own reason, and types nothing when the store answers later", async () => {
    const late = Promise.withResolvers<StoredPassword>();
    const { fill, shell } = await setUp({ changeStore: () => ({ readPassword: () => late.promise }) });
    const controller = new AbortController();
    const reason = new Error("stopped by the user");
    const stopped = assert.rejects(fill("Password", { signal: controller.signal }), reason);
    await flush();
    controller.abort(reason);
    await stopped;
    late.resolve({ site: SHOP, password: PASSWORD });
    await flush();
    assert.deepEqual(shell.typed, []);
  });

  test("by closing the broker says that nobody knows whether the password arrived", async () => {
    const { broker, fill } = await setUp({ changeShell: () => ({ blindInsertText: () => new Promise(() => {}) }) });
    const closed = rejects(fill(), "broker_closed");
    await flush();
    broker.close();
    assert.match((await closed).message, /Nobody knows whether the password reached the page/);
  });

  test("by closing the broker before the shell types doesn't say so", async () => {
    const { broker, fill } = await setUp({ changeStore: () => ({ siteOf: () => new Promise(() => {}) }) });
    const closed = rejects(fill(), "broker_closed");
    await flush();
    broker.close();
    assert.doesNotMatch((await closed).message, /Nobody knows/);
  });
});

describe("a password that the broker has read", () => {
  const ECHO: FakePage = {
    url: `${SHOP}/welcome?token=${PASSWORD}`,
    nodes: [
      { role: "heading", name: `You typed ${PASSWORD}` },
      { role: "textbox", name: "Password", value: PASSWORD },
    ],
  };

  test("is cleaned out of every later answer, although the app's list doesn't name it", async () => {
    const { broker, shell, fill } = await setUp();
    await fill();
    assert.doesNotMatch(
      JSON.stringify(await broker.snapshotAccessibility({ sessionId: "session-1", partition: "auth" })),
      /correct-horse/,
    );
    shell.servePage(ECHO);
    const result = await broker.navigate({ partition: "auth", url: ECHO.url });
    const snapshot = await broker.snapshotAccessibility({ sessionId: "session-1", partition: "auth" });
    assert.doesNotMatch(JSON.stringify([result, snapshot]), /correct-horse/);
    assert.equal(snapshot.nodes[0]?.name, "You typed [REDACTED]");
  });

  test("is cleaned out of a snapshot that began before the fill", async () => {
    const gate = Promise.withResolvers<void>();
    let isHeld = false;
    const { broker, shell, fill } = await setUp({
      options: {
        secrets: async () => {
          if (isHeld) await gate.promise;
          return [];
        },
      },
      changeShell: (fake) => ({
        blindInsertText: async (request) => {
          await fake.blindInsertText(request);
          fake.servePage(ECHO);
          await fake.navigate({ partition: "auth", url: ECHO.url });
        },
      }),
    });
    isHeld = true;
    const reading = broker.snapshotAccessibility({ sessionId: "session-1", partition: "auth" });
    await fill();
    assert.equal(shell.typed.length, 1);
    gate.resolve();
    assert.doesNotMatch(JSON.stringify(await reading), /correct-horse/);
  });

  test("is cleaned out of the name of a blocked host", async () => {
    const { broker, shell, fill } = await setUp();
    await fill();
    const url = `https://${PASSWORD}.evil.test/`;
    shell.servePage({ url });
    await shell.navigate({ partition: "auth", url });
    const { message } = await rejects(
      broker.snapshotAccessibility({ sessionId: "session-1", partition: "auth" }),
      "egress_host_blocked",
    );
    assert.match(message, /\[REDACTED\]\.evil\.test/);
  });

  test("is cleaned out of the shell's own error, during the fill and afterwards", async () => {
    const leaky = () => Promise.reject(new Error(`could not send ${PASSWORD}`, { cause: PASSWORD }));
    const { broker, fill } = await setUp({ changeShell: () => ({ blindInsertText: leaky, openExternal: leaky }) });
    // `rejects()` checks every part of each error.
    assert.match(String((await rejects(fill(), "shell_failed")).cause), /could not send \[REDACTED\]/);
    await rejects(broker.openExternal(`${SHOP}/help`), "shell_failed");
  });

  test("is cleaned out of the names of cookies", async () => {
    const { broker, fill } = await setUp({ page: { ...signInOf(SHOP), cookies: { [PASSWORD]: "1", sid: "2" } } });
    await fill();
    const { cookieNames } = await broker.readSessionReadySignal("shop.example");
    assert.deepEqual([...cookieNames].sort(), ["[REDACTED]", "sid"]);
  });

  test("is cleaned out of the password store's own error", async () => {
    let isBroken = false;
    const { fill } = await setUp({
      changeStore: (memory) => ({
        siteOf: async (handle) => {
          if (isBroken) throw new Error(`bad entry ${PASSWORD}`);
          return memory.siteOf(handle);
        },
      }),
    });
    await fill();
    isBroken = true;
    const { cause } = await rejects(fill(), "secret_store_failed");
    assert.match(String(cause), /bad entry \[REDACTED\]/);
  });

  test("keeps the code of the password store's error, before and after the first fill", async () => {
    let failingWith: string | undefined = "keychain_refused";
    const { fill } = await setUp({
      changeStore: (memory) => ({
        siteOf: async (handle) => {
          if (failingWith !== undefined) throw Object.assign(new Error("no access"), { code: failingWith });
          return memory.siteOf(handle);
        },
      }),
    });
    const codeOfRefusal = async () => {
      const { cause } = await rejects(fill(), "secret_store_failed");
      return (cause as { readonly code?: unknown }).code;
    };
    assert.equal(await codeOfRefusal(), "keychain_refused");
    failingWith = undefined;
    await fill();
    failingWith = "save_incomplete";
    assert.equal(await codeOfRefusal(), "save_incomplete");
  });

  test("stays known when the fill was stopped or refused", async () => {
    const { broker, shell, fill } = await setUp({
      changeShell: () => ({ blindInsertText: () => new Promise(() => {}) }),
    });
    const controller = new AbortController();
    const stopped = assert.rejects(fill("Password", { signal: controller.signal }));
    await flush();
    controller.abort();
    await stopped;
    shell.servePage(ECHO);
    await broker.navigate({ partition: "auth", url: ECHO.url });
    assert.doesNotMatch(
      JSON.stringify(await broker.snapshotAccessibility({ sessionId: "session-1", partition: "auth" })),
      /correct-horse/,
    );
  });
});

test("a fill works while the app's own secrets can't be read, because the agent reads nothing of it", async () => {
  const secrets = () => Promise.reject(new Error("the vault is locked"));
  const { fill, shell } = await setUp({ options: { secrets } });
  await fill();
  assert.equal(shell.typed.length, 1);
});

test("the agent reads that a page has no site, and an unclear answer about it is held back", async () => {
  const page = { ...signInOf(SHOP), isSandboxed: true };
  const { broker } = await setUp({ page });
  assert.equal((await broker.snapshotAccessibility({ sessionId: "session-1", partition: "auth" })).isWithoutSite, true);
  const unclear = await setUp({
    page,
    changeShell: (fake) => ({
      snapshotAccessibility: async (options) => ({
        ...(await fake.snapshotAccessibility(options)),
        isWithoutSite: "no" as unknown as boolean,
      }),
    }),
  });
  await rejects(
    unclear.broker.snapshotAccessibility({ sessionId: "session-1", partition: "auth" }),
    "snapshot_not_cleaned",
  );
});

test("the agent reads the sites of a frame, without the known secrets", async () => {
  const secretHost = "https://hunter2-hunter2.example";
  const page = pageWith(MALL, { url: `${secretHost}/`, frames: [signInOf(SHOP)] });
  const { broker } = await setUp({ page, options: { secrets: () => ["Hunter2-Hunter2"] } });
  const { nodes } = await broker.snapshotAccessibility({ sessionId: "session-1", partition: "auth" });
  assert.deepEqual(nodes[0]?.frames, ["https://[REDACTED].example", SHOP]);
});

test.each([
  ["with a path", [`${SHOP}/sign-in?token=1`]],
  ["that is no address", ["shop"]],
  ["that is no text", [7]],
  ["that isn't in a list", SHOP],
])("a snapshot that names a frame's site %s is held back", async (_what, frames) => {
  const { broker, fill } = await setUp({
    changeShell: (fake) => ({
      snapshotAccessibility: async (options) => {
        const snapshot = await fake.snapshotAccessibility(options);
        return { ...snapshot, nodes: snapshot.nodes.map((node) => ({ ...node, frames: frames as string[] })) };
      },
    }),
  });
  await rejects(broker.snapshotAccessibility({ sessionId: "session-1", partition: "auth" }), "snapshot_not_cleaned");
  await rejects(fill(), "snapshot_not_cleaned");
});

describe("memorySecretStore()", () => {
  test.each(["siteOf", "readPassword"] as const)(
    "%s() rejects when its signal aborts right after the call",
    async (method) => {
      const controller = new AbortController();
      const call = memorySecretStore(ENTRIES)[method]("shop", { signal: controller.signal });
      controller.abort(new Error("stopped by the user"));
      await assert.rejects(call, { message: "stopped by the user" });
    },
  );

  test("gives a site and a password by handle, and undefined for one it doesn't know", async () => {
    const store = memorySecretStore(ENTRIES);
    assert.equal(await store.siteOf("shop"), SHOP);
    assert.deepEqual(await store.readPassword("shop"), ENTRIES.shop);
    for (const handle of ["unknown", "constructor", "__proto__"]) {
      assert.equal(await store.siteOf(handle), undefined);
      assert.equal(await store.readPassword(handle), undefined);
    }
  });

  test("stops when its signal has aborted", async () => {
    const store = memorySecretStore(ENTRIES);
    const signal = AbortSignal.abort();
    await assert.rejects(store.siteOf("shop", { signal }), { name: "AbortError" });
    await assert.rejects(store.readPassword("shop", { signal }), { name: "AbortError" });
  });

  test.each([
    ["an empty password", "", 'the password of "shop" is empty'],
    ["a line break", `${PASSWORD}\n`, 'the password of "shop" holds a line break, which no password field keeps'],
  ])("throws at once for %s, which no fill would take", (_what, password, message) => {
    assert.throws(() => memorySecretStore({ shop: { site: SHOP, password } }), { name: "TypeError", message });
  });

  test("throws at once for a site that isn't an https origin, without the password", () => {
    assert.throws(
      () => memorySecretStore({ shop: { site: `${SHOP}/sign-in`, password: PASSWORD } }),
      (error) => error instanceof TypeError && /"shop"/.test(error.message) && !error.message.includes(PASSWORD),
    );
  });
});
