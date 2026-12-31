// A person takes over a page: what the broker hands over, what the agent can't do meanwhile, how a sign-in is checked,
// and what holds again after a restart. The fake shell stands for the window.
import assert from "node:assert/strict";
import {
  type BrowserBoundaryErrorCode,
  type BrowserBroker,
  type BrowserBrokerOptions,
  type BrowserPartition,
  type BrowserShellAdapter,
  createBrowserBroker,
  type EndedHandoff,
  type HandoffTarget,
  isBrowserBoundaryError,
  type Obstacle,
  type PageChange,
  type VerifiedOrigin,
  type WaitingHandoff,
} from "@buildanagent/browser-boundary";
import { type FakePage, type FakeShell, fakeShell, memorySecretStore } from "@buildanagent/browser-boundary/testing";
import { describe, test, vi } from "vitest";

const SHOP = "https://shop.example";
const SECRET = "token-4711-of-the-app";
const PASSWORD = "correct-horse-battery-staple";
const CARD_NUMBER = "4111 1111 1111 1111";
const SITES = { public: ["shop.example", "plain.example"], auth: ["shop.example"] };
const PASSWORD_FIELD = { role: "textbox", name: "Password", isPassword: true };

const LOGIN: FakePage = { url: `${SHOP}/login`, obstacles: [{ kind: "login" }], nodes: [PASSWORD_FIELD] };
const ORDERS: FakePage = {
  url: `${SHOP}/orders`,
  cookies: { sid: "s3cr3t" },
  nodes: [
    { role: "heading", name: "Your orders" },
    { role: "textbox", name: "Card number", value: CARD_NUMBER },
  ],
};
const CART: FakePage = { url: `${SHOP}/cart`, nodes: [{ role: "heading", name: "Your cart" }] };
const NEXT: FakePage = { url: `${SHOP}/next` };
const NEWS: FakePage = { url: "http://plain.example/", nodes: [{ role: "heading", name: "News" }] };
const STRANGER: FakePage = { url: "https://evil.test/" };

interface Setup {
  readonly pages?: readonly FakePage[];
  readonly options?: Partial<BrowserBrokerOptions>;
  /** The window, when it stays open while the program restarts. */
  readonly shell?: FakeShell;
  /** Replaces methods of the shell. */
  readonly change?: (shell: FakeShell) => Partial<BrowserShellAdapter>;
}

/** A broker over a fake shell, and the names of the methods that the broker called on it. */
function setUp({ pages = [], options = {}, shell = fakeShell(), change = () => ({}) }: Setup = {}) {
  for (const page of [LOGIN, ORDERS, CART, NEXT, NEWS, STRANGER, ...pages]) shell.servePage(page);
  const calls: string[] = [];
  const changed = change(shell);
  const watched = new Proxy(shell, {
    get: (target, name) => {
      const member = Reflect.get(changed, name) ?? Reflect.get(target, name);
      if (typeof member !== "function") return member;
      return (...args: unknown[]) => {
        calls.push(String(name));
        return member.apply(target, args);
      };
    },
  });
  const broker = createBrowserBroker({
    shell: watched,
    sites: SITES,
    secrets: () => [SECRET],
    passwords: memorySecretStore({ shop: { site: SHOP, password: PASSWORD } }),
    loginCookies: { "shop.example": "sid" },
    ...options,
  });
  calls.length = 0;
  return { broker, shell, calls };
}

/** Checks that a call rejects with `code`, and returns the error. */
async function rejects(call: Promise<unknown>, code: BrowserBoundaryErrorCode) {
  const error: unknown = await call.then(
    () => assert.fail(`resolved, and should reject with ${code}`),
    (reason: unknown) => reason,
  );
  assert.ok(isBrowserBoundaryError(error), String(error));
  assert.equal(error.code, code);
  return error;
}

const read = (broker: BrowserBroker, partition: BrowserPartition = "auth") =>
  broker.snapshotAccessibility({ sessionId: "session-1", partition });

/** Opens a page as the agent does, and hands it over. */
async function handOverPage(broker: BrowserBroker, url = LOGIN.url, partition: BrowserPartition = "auth") {
  await broker.navigate({ partition, url });
  return broker.handOver({ partition, handoffId: "c1" });
}

const end = (broker: BrowserBroker, ending: EndedHandoff["ending"], handoffId = "c1") =>
  broker.onHandoffEnd({ handoffId, ending });

/** What the person does in the window, past the broker. */
const personOpens = (shell: FakeShell, url: string, partition: BrowserPartition = "auth") =>
  shell.navigate({ partition, url });

const pageWith = (obstacle: Obstacle): FakePage => ({ url: `${SHOP}/obstacle`, obstacles: [obstacle] });

describe("handing a page over", () => {
  test("returns the details to sign, and the window tells the person", async () => {
    const { broker, shell } = setUp();
    assert.deepEqual(await handOverPage(broker), {
      details: { site: SHOP, obstacle: "login", partition: "auth" },
      hadLoginCookie: false,
    });
    assert.deepEqual(shell.shownHandoffs, [{ partition: "auth", site: SHOP, obstacle: { kind: "login" } }]);
  });

  test.each(["login", "mfa", "oauth", "payment", "captcha"] as const)("hands over the obstacle %s", async (kind) => {
    const { broker } = setUp({ pages: [pageWith({ kind })] });
    assert.equal((await handOverPage(broker, `${SHOP}/obstacle`)).details.obstacle, kind);
  });

  test("hands over an obstacle that appeared after the page had opened", async () => {
    const { broker } = setUp({ pages: [{ ...CART, obstacleAfterLoad: { kind: "mfa" } }] });
    assert.equal((await handOverPage(broker, CART.url)).details.obstacle, "mfa");
  });

  test("signs and shows an address without a secret", async () => {
    const externalUrl = "https://accounts.example/authorize?state=1";
    const { broker, shell } = setUp({ pages: [pageWith({ kind: "oauth", externalUrl })] });
    assert.equal((await handOverPage(broker, `${SHOP}/obstacle`)).details.externalUrl, externalUrl);
    assert.equal(shell.shownHandoffs[0]?.obstacle?.externalUrl, externalUrl);
  });

  test.each([
    ["a known secret", `https://accounts.example/?t=${SECRET}`],
    ["a known secret that a line break splits", `https://accounts.example/?t=${SECRET.replace("-", "-\n")}`],
    ["2,049 characters", `https://accounts.example/?t=${"x".repeat(2_049 - 28)}`],
  ])("gives an address with %s only to the window", async (_what, externalUrl) => {
    const { broker, shell } = setUp({ pages: [pageWith({ kind: "oauth", externalUrl })] });
    const { details } = await handOverPage(broker, `${SHOP}/obstacle`);
    assert.deepEqual(details, { site: SHOP, obstacle: "oauth", partition: "auth" });
    assert.equal(shell.shownHandoffs[0]?.obstacle?.externalUrl, new URL(externalUrl).href);
  });

  test("signs an address of 2,048 characters", async () => {
    const externalUrl = `https://accounts.example/?t=${"x".repeat(2_048 - 28)}`;
    const { broker } = setUp({ pages: [pageWith({ kind: "oauth", externalUrl })] });
    assert.equal((await handOverPage(broker, `${SHOP}/obstacle`)).details.externalUrl, externalUrl);
  });

  test("leaves out an address that may not open, in the window too", async () => {
    const externalUrl = "https://name:word@accounts.example/";
    const { broker, shell } = setUp({ pages: [pageWith({ kind: "oauth", externalUrl })] });
    assert.equal((await handOverPage(broker, `${SHOP}/obstacle`)).details.externalUrl, undefined);
    assert.deepEqual(shell.shownHandoffs[0]?.obstacle, { kind: "oauth" });
  });

  test.each([
    ["names no obstacle", CART, "auth", "handoff_not_possible", /nothing to hand over/],
    ["has no https", { ...NEWS, obstacles: [{ kind: "captcha" }] }, "public", "handoff_not_possible", /no https/],
    ["has no site of its own", { ...LOGIN, isSandboxed: true }, "auth", "handoff_not_possible", /which site/],
    ["asks for a sign-in in public", LOGIN, "public", "auth_partition_required", /in the auth profile/],
    ...(["mfa", "oauth", "payment"] as const).map(
      (kind) =>
        [
          `asks for ${kind} in public`,
          pageWith({ kind }),
          "public",
          "auth_partition_required",
          /auth profile/,
        ] as const,
    ),
  ] as const)("refuses a page that %s, and locks nothing", async (_what, page, partition, code, message) => {
    const { broker, shell } = setUp({ pages: [page] });
    assert.match((await rejects(handOverPage(broker, page.url, partition), code)).message, message);
    await read(broker, partition);
    assert.deepEqual(shell.shownHandoffs, []);
  });

  describe("of a page with several obstacles", () => {
    const GOOGLE = { kind: "oauth", externalUrl: "https://accounts.example/" } as const;
    const APPLE = { kind: "oauth", externalUrl: "https://id.example/" } as const;
    const checkout = (...obstacles: Obstacle[]): FakePage => ({ url: `${SHOP}/checkout`, obstacles });
    const open = async (page: FakePage, partition: BrowserPartition = "auth") => {
      const { broker, shell } = setUp({ pages: [page] });
      await broker.navigate({ partition, url: page.url });
      const handOver = (obstacle?: HandoffTarget["obstacle"]) =>
        broker.handOver({ partition, handoffId: "c1", ...(obstacle === undefined ? {} : { obstacle }) });
      return { broker, shell, handOver };
    };

    test.each([
      ["the sign-in first", "auth", ["payment", "captcha", "mfa", "login"], "login"],
      ["the payment last", "auth", ["payment", "captcha"], "captcha"],
      ["the human check in public, where nothing else may go", "public", ["payment", "login", "captcha"], "captcha"],
    ] as const)("starts with %s", async (_what, partition, kinds, expected) => {
      const { shell, handOver } = await open(checkout(...kinds.map((kind) => ({ kind }))), partition);
      assert.equal((await handOver()).details.obstacle, expected);
      assert.deepEqual(shell.shownHandoffs, [{ partition, site: SHOP, obstacle: { kind: expected } }]);
    });

    test("hands over the one that the tool names", async () => {
      const { shell, handOver } = await open(checkout({ kind: "login" }, { kind: "payment" }));
      assert.equal((await handOver({ kind: "payment" })).details.obstacle, "payment");
      assert.deepEqual(shell.shownHandoffs[0]?.obstacle, { kind: "payment" });
    });

    test("takes an obstacle as a snapshot names it, also the second of a kind", async () => {
      const { broker, shell, handOver } = await open(checkout(GOOGLE, APPLE));
      const [, second] = (await read(broker)).obstacles;
      assert.deepEqual((await handOver(second)).details, {
        site: SHOP,
        obstacle: "oauth",
        partition: "auth",
        externalUrl: APPLE.externalUrl,
      });
      assert.deepEqual(shell.shownHandoffs[0]?.obstacle, APPLE);
    });

    test.each([
      ["no address", { kind: "oauth" }],
      ["an address that can't open", { kind: "oauth", externalUrl: "http://plain.example/in" }],
    ] as const)(
      "takes an obstacle with %s as a snapshot names it, and not its neighbour",
      async (_what, numberless) => {
        const { broker, shell, handOver } = await open(checkout(GOOGLE, numberless));
        const [, second] = (await read(broker)).obstacles;
        assert.deepEqual((await handOver(second)).details, { site: SHOP, obstacle: "oauth", partition: "auth" });
        assert.deepEqual(shell.shownHandoffs[0]?.obstacle, { kind: "oauth" });
      },
    );

    test("takes the first of a kind without a step's number, when each of them has one", async () => {
      const { handOver } = await open(checkout({ kind: "login" }, GOOGLE, APPLE));
      assert.equal((await handOver({ kind: "oauth" })).details.externalUrl, GOOGLE.externalUrl);
    });

    test.each([
      ["a kind that the page doesn't have", "auth", { kind: "mfa" }, "handoff_not_possible"],
      ["the number of another obstacle", "auth", { kind: "login", stepNumber: 1 }, "handoff_not_possible"],
      ["a number that no step has", "auth", { kind: "oauth", stepNumber: 9 }, "handoff_not_possible"],
      ["a sign-in in public, also beside a human check", "public", { kind: "login" }, "auth_partition_required"],
    ] as const)("refuses %s, and locks nothing", async (_what, partition, wanted, code) => {
      const { broker, shell, handOver } = await open(
        checkout({ kind: "login" }, GOOGLE, { kind: "captcha" }),
        partition,
      );
      await rejects(handOver(wanted), code);
      await read(broker, partition);
      assert.deepEqual(shell.shownHandoffs, []);
    });

    test("leaves the others to the next snapshot and the next handoff", async () => {
      const page = checkout({ kind: "payment" }, { kind: "captcha" });
      const { broker, shell, handOver } = await open(page);
      await handOver();
      shell.servePage({ ...page, obstacles: [{ kind: "payment" }] });
      await personOpens(shell, page.url);
      assert.equal(await broker.checkHandoff({ id: "c1" }), "confirmed");
      await end(broker, "confirmed");
      assert.deepEqual((await read(broker)).obstacles, [{ kind: "payment" }]);
      assert.equal((await handOver()).details.obstacle, "payment");
    });
  });

  test("hands a human check over in public", async () => {
    const { broker } = setUp({ pages: [pageWith({ kind: "captcha" })] });
    const handover = await handOverPage(broker, `${SHOP}/obstacle`, "public");
    assert.deepEqual(handover, { details: { site: SHOP, obstacle: "captcha", partition: "public" } });
  });

  test("refuses a page off the list", async () => {
    const { broker, shell } = setUp({ pages: [{ ...STRANGER, obstacles: [{ kind: "login" }] }] });
    await personOpens(shell, STRANGER.url);
    await rejects(broker.handOver({ partition: "auth", handoffId: "c1" }), "egress_host_blocked");
  });

  test("refuses while the app's secrets can't be read", async () => {
    const secrets = () => Promise.reject(new Error("vault locked"));
    const { broker, shell } = setUp({ options: { secrets } });
    await rejects(handOverPage(broker), "snapshot_not_cleaned");
    assert.deepEqual(shell.shownHandoffs, []);
  });

  test("says that the page changed when it moves during the look", async () => {
    let isMoving = false;
    const { broker, shell } = setUp({
      change: (fake) => ({
        snapshotAccessibility: async (options) => {
          const snapshot = await fake.snapshotAccessibility(options);
          if (isMoving) await personOpens(fake, CART.url);
          return snapshot;
        },
      }),
    });
    await broker.navigate({ partition: "auth", url: LOGIN.url });
    isMoving = true;
    const handingOver = broker.handOver({ partition: "auth", handoffId: "c1" });
    assert.match((await rejects(handingOver, "handoff_not_possible")).message, /page changed/);
    assert.deepEqual(shell.shownHandoffs, []);
  });

  test("refuses a page that changes while its cookies are read", async () => {
    const { broker, shell } = setUp({
      change: (fake) => ({
        readSessionReadySignal: async (host) => {
          await personOpens(fake, CART.url);
          return fake.readSessionReadySignal(host);
        },
      }),
    });
    await rejects(handOverPage(broker), "handoff_not_possible");
    assert.deepEqual(shell.shownHandoffs, []);
    await read(broker);
  });

  test.each([undefined, ""])("refuses the handoff id %j", async (handoffId) => {
    const { broker } = setUp();
    await broker.navigate({ partition: "auth", url: LOGIN.url });
    await rejects(broker.handOver({ partition: "auth", handoffId: handoffId as string }), "invalid_handoff");
  });

  test("a second handoff of the same profile, or with the same id, is refused", async () => {
    const { broker } = setUp({ pages: [pageWith({ kind: "captcha" })] });
    await broker.navigate({ partition: "public", url: `${SHOP}/obstacle` });
    await handOverPage(broker);
    await rejects(broker.handOver({ partition: "auth", handoffId: "c2" }), "profile_handed_over");
    await rejects(broker.handOver({ partition: "public", handoffId: "c1" }), "invalid_handoff");
  });

  test("of two handoffs of one profile at once, only one succeeds", async () => {
    const { broker, shell } = setUp();
    await broker.navigate({ partition: "auth", url: LOGIN.url });
    const [first, second] = [1, 2].map((id) => broker.handOver({ partition: "auth", handoffId: `c${id}` }));
    assert.ok(first && second);
    const refusal = rejects(second, "profile_handed_over");
    await first;
    await refusal;
    assert.equal(shell.shownHandoffs.length, 1);
  });

  test("a window that can't show the handoff locks nothing, and is told that it is over", async () => {
    const states: unknown[] = [];
    const { broker } = setUp({
      change: () => ({
        setHandoffState: async (state) => {
          states.push(state.obstacle?.kind);
          throw new Error(`can't show ${SECRET}`);
        },
      }),
    });
    const { cause } = await rejects(handOverPage(broker), "shell_failed");
    assert.doesNotMatch(String(cause), new RegExp(SECRET));
    assert.deepEqual(states, ["login", undefined]);
    await read(broker);
  });

  test("a call that is stopped while the window hangs locks nothing", async () => {
    const showing = Promise.withResolvers<void>();
    const { broker } = setUp({
      change: () => ({
        setHandoffState: () => {
          showing.resolve();
          return new Promise(() => {});
        },
      }),
    });
    await broker.navigate({ partition: "auth", url: LOGIN.url });
    const stop = new AbortController();
    const handingOver = broker.handOver({ partition: "auth", handoffId: "c1", signal: stop.signal });
    await showing.promise;
    stop.abort(new Error("stopped"));
    await assert.rejects(handingOver, { message: "stopped" });
    await vi.waitFor(() => read(broker));
  });
});

describe("handing over goes wrong", () => {
  test("a site whose name holds a known secret is refused, in capitals too", async () => {
    const page: FakePage = { url: "https://token4711.shop.example/", obstacles: [{ kind: "login" }] };
    const options = { sites: { public: [], auth: ["*.shop.example"] }, secrets: () => ["TOKEN4711"] };
    const { broker, shell } = setUp({ pages: [page], options });
    const { message } = await rejects(handOverPage(broker, page.url), "handoff_not_possible");
    assert.doesNotMatch(message, /4711/);
    assert.deepEqual(shell.shownHandoffs, []);
  });

  test("an address outside with a wildcard for a host is refused", async () => {
    const { broker, shell } = setUp({ pages: [pageWith({ kind: "oauth", externalUrl: "https://*.idp.example/a" })] });
    const refusal = rejects(handOverPage(broker, `${SHOP}/obstacle`), "handoff_not_possible");
    assert.match((await refusal).message, /names no real site/);
    assert.deepEqual(shell.shownHandoffs, []);
  });

  test("a handoff that ends while its window still answers leaves the next one alone", async () => {
    const answers: (() => void)[] = [];
    const { broker, shell } = setUp({
      change: (fake) => ({
        setHandoffState: async (state) => {
          const isFirst = answers.length === 0;
          await fake.setHandoffState(state);
          if (!isFirst) return;
          await new Promise<void>((_resolve, reject) => answers.push(() => reject(new Error("no window"))));
        },
      }),
    });
    await broker.navigate({ partition: "auth", url: LOGIN.url });
    const first = rejects(broker.handOver({ partition: "auth", handoffId: "c1" }), "shell_failed");
    await vi.waitFor(() => assert.equal(answers.length, 1));
    await end(broker, "cancelled");
    await broker.handOver({ partition: "auth", handoffId: "c2" });
    answers[0]?.();
    await first;
    assert.equal(shell.shownHandoffs.length, 1);
    await rejects(read(broker), "profile_handed_over");
  });

  test("a call that is stopped at any moment leaves the profile open, or returns the details", async () => {
    for (let ticks = 0; ticks < 60; ticks += 1) {
      const { broker, shell } = setUp();
      await broker.navigate({ partition: "auth", url: LOGIN.url });
      const stop = new AbortController();
      const handingOver = broker.handOver({ partition: "auth", handoffId: "c1", signal: stop.signal }).then(
        () => true,
        () => false,
      );
      for (let tick = 0; tick < ticks; tick += 1) await Promise.resolve();
      stop.abort();
      const isHandedOver = await handingOver;
      await settleSoon();
      assert.equal(shell.shownHandoffs.length, isHandedOver ? 1 : 0, `stopped after ${ticks} ticks`);
      if (!isHandedOver) await read(broker);
    }
  });

  test("a call that is stopped while the cookies are read ends no call of the agent's", async () => {
    const cookies = Promise.withResolvers<void>();
    const reading = Promise.withResolvers<void>();
    const { broker } = setUp({
      change: (fake) => ({
        readSessionReadySignal: async (host) => {
          await cookies.promise;
          return fake.readSessionReadySignal(host);
        },
        snapshotAccessibility: async (options) => {
          if (options.maxNodes !== 0) await reading.promise;
          return fake.snapshotAccessibility(options);
        },
      }),
    });
    await broker.navigate({ partition: "auth", url: LOGIN.url });
    const snapshot = read(broker);
    const stop = new AbortController();
    const handingOver = broker.handOver({ partition: "auth", handoffId: "c1", signal: stop.signal });
    await settleSoon();
    stop.abort(new Error("stopped"));
    await assert.rejects(handingOver, { message: "stopped" });
    cookies.resolve();
    await settleSoon();
    reading.resolve();
    assert.equal((await snapshot).url, LOGIN.url);
  });
});

describe("a window that never answers", () => {
  const never = () => new Promise<never>(() => {});
  const options = { shellStepTimeoutMs: 20 };

  test.each(["snapshotAccessibility", "readSessionReadySignal"] as const)(
    "makes the answer unknown when %s hangs",
    async (method) => {
      let hangs = false;
      const { broker, shell } = setUp({
        options,
        change: (fake) => ({
          [method]: (...args: unknown[]) => (hangs ? never() : Reflect.apply(fake[method], fake, args)),
        }),
      });
      await handOverPage(broker);
      await personOpens(shell, ORDERS.url);
      hangs = true;
      assert.equal(await broker.checkHandoff({ id: "c1" }), "unknown");
    },
  );

  test("fails the call that hands over, and locks nothing", async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const { broker } = setUp({
      options,
      change: () => ({
        setHandoffState: ({ signal }) => {
          signals.push(signal);
          return never();
        },
      }),
    });
    const { message } = await rejects(handOverPage(broker), "shell_failed");
    assert.match(message, /no answer in time/);
    assert.equal(signals[0]?.aborted, true);
    await read(broker);
  });

  const FILLED: FakePage = { ...ORDERS, obstacles: [{ kind: "payment" }] };

  test("hides what the person typed when it fails the call that hands over", async () => {
    const { broker } = setUp({ options, pages: [FILLED], change: () => ({ setHandoffState: never }) });
    await rejects(handOverPage(broker, ORDERS.url), "shell_failed");
    assert.doesNotMatch(JSON.stringify(await read(broker)), /4111/);
  });

  test("hides what the person typed when the call that hands over is stopped", async () => {
    const { broker, calls } = setUp({ pages: [FILLED], change: () => ({ setHandoffState: never }) });
    await broker.navigate({ partition: "auth", url: ORDERS.url });
    const stop = new AbortController();
    const handingOver = broker.handOver({ partition: "auth", handoffId: "c1", signal: stop.signal });
    await vi.waitFor(() => assert.ok(calls.includes("setHandoffState")));
    stop.abort(new Error("stopped"));
    await assert.rejects(handingOver, { message: "stopped" });
    await vi.waitFor(() => read(broker));
    assert.doesNotMatch(JSON.stringify(await read(broker)), /4111/);
  });

  test("fails to hand a cancelled page over again, and the page stays closed", async () => {
    let hangs = false;
    const { broker } = setUp({
      options,
      change: (fake) => ({ setHandoffState: (state) => (hangs ? never() : fake.setHandoffState(state)) }),
    });
    await handOverPage(broker);
    await end(broker, "cancelled");
    hangs = true;
    await rejects(broker.handOver({ partition: "auth", handoffId: "c2" }), "shell_failed");
    await rejects(read(broker), "handoff_cancelled");
  });

  test("shows the handoff after all: it hears again that the turn is over, and typed text stays hidden", async () => {
    const answering = Promise.withResolvers<void>();
    const applied: string[] = [];
    const { broker } = setUp({
      options,
      pages: [FILLED],
      change: () => ({
        setHandoffState: async (state) => {
          if (state.obstacle !== undefined) await answering.promise;
          applied.push(state.obstacle?.kind ?? "over");
        },
      }),
    });
    await rejects(handOverPage(broker, ORDERS.url), "shell_failed");
    // The page loads while the window is still silent, and the person then types because the window asks them to.
    await broker.navigate({ partition: "auth", url: ORDERS.url });
    answering.resolve();
    await vi.waitFor(() => assert.deepEqual(applied, ["over", "payment", "over"]));
    assert.doesNotMatch(JSON.stringify(await read(broker)), /4111/);
  });

  test("shows the handoff after all: typed text stays hidden until the window has heard that the turn is over", async () => {
    const showing = Promise.withResolvers<void>();
    const correcting = Promise.withResolvers<void>();
    const applied: string[] = [];
    let endings = 0;
    const { broker } = setUp({
      options: { shellStepTimeoutMs: 200 },
      pages: [FILLED],
      change: () => ({
        setHandoffState: async (state) => {
          applied.push(state.obstacle?.kind ?? "over");
          if (state.obstacle !== undefined) await showing.promise;
          else if (++endings === 2) await correcting.promise;
          applied.push("answered");
        },
      }),
    });
    await rejects(handOverPage(broker, ORDERS.url), "shell_failed");
    await broker.navigate({ partition: "auth", url: ORDERS.url });
    showing.resolve();
    await vi.waitFor(() => assert.equal(endings, 2));
    assert.doesNotMatch(JSON.stringify(await read(broker)), /4111/);
    await broker.navigate({ partition: "auth", url: ORDERS.url });
    correcting.resolve();
    await vi.waitFor(() => assert.equal(applied.length, 6));
    await settleSoon();
    assert.doesNotMatch(JSON.stringify(await read(broker)), /4111/);
  });

  test("ends a handoff only after the next one is shown: the next one is shown again", async () => {
    const ending = Promise.withResolvers<void>();
    const applied: string[] = [];
    let endings = 0;
    const { broker } = setUp({
      options,
      change: () => ({
        setHandoffState: async (state) => {
          if (state.obstacle === undefined && ++endings === 1) await ending.promise;
          applied.push(state.obstacle?.kind ?? "over");
        },
      }),
    });
    await handOverPage(broker);
    await rejects(end(broker, "not_done"), "shell_failed");
    await broker.handOver({ partition: "auth", handoffId: "c2" });
    ending.resolve();
    await vi.waitFor(() => assert.deepEqual(applied, ["login", "login", "over", "login"]));
    await rejects(read(broker), "profile_handed_over");
  });

  test("fails the look that hands over", async () => {
    const { broker } = setUp({ options, change: () => ({ snapshotAccessibility: never }) });
    await rejects(handOverPage(broker), "shell_failed");
  });

  test("tells the app when it can't take the handoff back, and the profile opens", async () => {
    const { broker } = setUp({
      options,
      change: (fake) => ({
        setHandoffState: (state) => (state.obstacle === undefined ? never() : fake.setHandoffState(state)),
      }),
    });
    await handOverPage(broker);
    await rejects(end(broker, "confirmed"), "shell_failed");
    await read(broker);
  });

  test("fails a restore, and the profile stays locked", async () => {
    const { broker } = setUp({ options, change: () => ({ setHandoffState: never }) });
    const details = { site: SHOP, obstacle: "login", partition: "auth" } as const;
    await rejects(broker.restoreHandoffs([{ handoffId: "c1", details }]), "shell_failed");
    await rejects(read(broker), "profile_handed_over");
  });
});

describe("while a person works in the profile", () => {
  const external = { kind: "oauth", externalUrl: "https://accounts.example/" } as const;

  test("no call of the agent's reaches the shell of that profile", async () => {
    const { broker, calls } = setUp({ pages: [pageWith(external)] });
    await handOverPage(broker, `${SHOP}/obstacle`);
    calls.length = 0;
    const attempts = [
      broker.navigate({ partition: "auth", url: CART.url }),
      broker.setDrawerState({ visible: false }),
      read(broker),
      broker.fillPassword({ partition: "auth", targetRef: "e1", handle: "shop" }),
      broker.readSessionReadySignal("shop.example"),
      broker.openStep(1),
      broker.handOver({ partition: "auth", handoffId: "c2" }),
    ];
    for (const attempt of attempts) await rejects(attempt, "profile_handed_over");
    assert.deepEqual(calls, []);
  });

  test("the other profile goes on, and so does a listed address outside", async () => {
    const { broker, shell } = setUp();
    await handOverPage(broker);
    await broker.navigate({ partition: "public", url: NEWS.url });
    assert.equal((await read(broker, "public")).nodes[0]?.name, "News");
    await broker.openExternal(CART.url);
    assert.deepEqual(shell.openedExternally, [CART.url]);
  });

  test("a snapshot that runs when the handoff starts fails, and never reaches the agent", async () => {
    const reading = Promise.withResolvers<void>();
    const { broker } = setUp({
      change: (fake) => ({
        snapshotAccessibility: async (options) => {
          if (options.maxNodes !== 0) await reading.promise;
          return fake.snapshotAccessibility(options);
        },
      }),
    });
    await broker.navigate({ partition: "auth", url: LOGIN.url });
    const snapshot = rejects(read(broker), "profile_handed_over");
    await broker.handOver({ partition: "auth", handoffId: "c1" });
    assert.doesNotMatch((await snapshot).message, /Nobody knows/);
    reading.resolve();
  });

  test("a page that still loads says that nobody knows whether it opened", async () => {
    const { broker } = setUp({ pages: [{ url: `${SHOP}/slow`, neverLoads: true }] });
    await broker.navigate({ partition: "auth", url: LOGIN.url });
    const opening = rejects(broker.navigate({ partition: "auth", url: `${SHOP}/slow` }), "profile_handed_over");
    const drawer = rejects(broker.setDrawerState({ visible: true, url: `${SHOP}/slow` }), "profile_handed_over");
    await broker.handOver({ partition: "auth", handoffId: "c1" });
    assert.match((await opening).message, /Nobody knows whether the page opened/);
    assert.match((await drawer).message, /Nobody knows whether the page opened/);
  });

  test("a fill that types says that nobody knows, and one that waited its turn types nothing", async () => {
    const typing = Promise.withResolvers<void>();
    const texts: string[] = [];
    const { broker } = setUp({
      change: () => ({
        blindInsertText: ({ text }) => {
          texts.push(text);
          typing.resolve();
          return new Promise(() => {});
        },
      }),
    });
    await broker.navigate({ partition: "auth", url: LOGIN.url });
    const [field] = (await read(broker)).nodes;
    assert.ok(field);
    const fill = () => broker.fillPassword({ partition: "auth", targetRef: field.ref, handle: "shop" });
    const first = rejects(fill(), "profile_handed_over");
    const second = rejects(fill(), "profile_handed_over");
    await typing.promise;
    await broker.handOver({ partition: "auth", handoffId: "c1" });
    assert.match((await first).message, /Nobody knows whether the password reached the page/);
    assert.doesNotMatch((await second).message, /Nobody knows/);
    await end(broker, "not_done");
    assert.deepEqual(texts, [PASSWORD]);
  });
});

describe("checking what a person did", () => {
  const check = (broker: BrowserBroker, handoffId = "c1") => broker.checkHandoff({ id: handoffId });

  test("a sign-in is confirmed once the page no longer asks and the cookie is new", async () => {
    const { broker, shell } = setUp();
    await handOverPage(broker);
    await personOpens(shell, ORDERS.url);
    assert.equal(await check(broker), "confirmed");
    await rejects(read(broker), "profile_handed_over");
  });

  test("a sign-in without the cookie is not done", async () => {
    const { broker, shell } = setUp();
    await handOverPage(broker);
    await personOpens(shell, CART.url);
    assert.equal(await check(broker), "not_done");
  });

  test.each(["login", "mfa", "oauth", "captcha"] as const)("a page that asks for %s is not done", async (kind) => {
    const { broker, shell } = setUp({ pages: [{ ...ORDERS, obstacles: [{ kind }] }] });
    await handOverPage(broker);
    await personOpens(shell, ORDERS.url);
    assert.equal(await check(broker), "not_done");
  });

  test.each([
    ["a sign-in", "login", ["payment"], "confirmed"],
    ["a sign-in", "login", ["payment", "mfa"], "not_done"],
    ["a sign-in", "login", ["payment", "captcha"], "not_done"],
    ["a sign-in through another company", "oauth", ["login", "payment"], "not_done"],
    ["a human check", "captcha", ["login", "payment"], "confirmed"],
    ["a human check", "captcha", ["login", "captcha"], "not_done"],
    ["a payment", "payment", ["login"], "unknown"],
  ] as const)("%s (%s) on a page that still asks for %j is %s", async (_what, handedOver, left, expected) => {
    const page = pageWith({ kind: handedOver });
    const { broker, shell } = setUp({ pages: [page, { ...ORDERS, obstacles: left.map((kind) => ({ kind })) }] });
    await handOverPage(broker, page.url);
    await personOpens(shell, ORDERS.url);
    assert.equal(await check(broker), expected);
  });

  test("a second code is proven as a sign-in is, and a payment asked for afterwards doesn't count", async () => {
    const { broker, shell } = setUp({
      pages: [pageWith({ kind: "mfa" }), { ...ORDERS, obstacles: [{ kind: "payment" }] }],
    });
    await handOverPage(broker, `${SHOP}/obstacle`);
    await personOpens(shell, ORDERS.url);
    assert.equal(await check(broker), "confirmed");
  });

  test("a cookie that was there before proves nothing", async () => {
    const { broker, shell } = setUp();
    await personOpens(shell, ORDERS.url);
    assert.equal((await handOverPage(broker)).hadLoginCookie, true);
    await personOpens(shell, ORDERS.url);
    assert.equal(await check(broker), "unknown");
  });

  test("a site without a cookie's name is unknown", async () => {
    const { broker, shell } = setUp({ options: { loginCookies: { "other.example": "sid" } } });
    assert.equal("hadLoginCookie" in (await handOverPage(broker)), false);
    await personOpens(shell, ORDERS.url);
    assert.equal(await check(broker), "unknown");
  });

  test("a cookie's name counts as the shell gives it, also when it holds a known secret", async () => {
    const { broker, shell } = setUp({
      pages: [{ ...ORDERS, cookies: { "[REDACTED]": "1" } }],
      options: { loginCookies: { "shop.example": SECRET } },
    });
    await handOverPage(broker);
    await personOpens(shell, ORDERS.url);
    assert.equal(await check(broker), "not_done");
  });

  test("a cookie that can't be read before the handoff makes the sign-in unknown", async () => {
    let isBroken = true;
    const { broker, shell } = setUp({
      change: (fake) => ({
        readSessionReadySignal: (host) =>
          isBroken ? Promise.reject(new Error("no cookies")) : fake.readSessionReadySignal(host),
      }),
    });
    assert.equal("hadLoginCookie" in (await handOverPage(broker)), false);
    isBroken = false;
    await personOpens(shell, ORDERS.url);
    assert.equal(await check(broker), "unknown");
  });

  test("a payment stays unknown, and the broker doesn't even look", async () => {
    const { broker, shell, calls } = setUp({ pages: [pageWith({ kind: "payment" })] });
    await handOverPage(broker, `${SHOP}/obstacle`);
    await personOpens(shell, ORDERS.url);
    calls.length = 0;
    assert.equal(await check(broker), "unknown");
    assert.deepEqual(calls, []);
  });

  test.each([
    ["is gone", { kind: "login" }, "confirmed"],
    ["is still there", { kind: "captcha" }, "not_done"],
  ] as const)("a human check that %s", async (_what, obstacle, expected) => {
    const { broker, shell } = setUp({ pages: [pageWith({ kind: "captcha" }), { ...CART, obstacles: [obstacle] }] });
    await handOverPage(broker, `${SHOP}/obstacle`);
    await personOpens(shell, CART.url);
    assert.equal(await check(broker), expected);
  });

  test("a human check on a page off the list is unknown", async () => {
    const { broker, shell } = setUp({ pages: [pageWith({ kind: "captcha" })] });
    await handOverPage(broker, `${SHOP}/obstacle`);
    await personOpens(shell, STRANGER.url);
    assert.equal(await check(broker), "unknown");
  });

  describe("on another listed site", () => {
    const OTHER = "https://other.example";
    const options = { sites: { ...SITES, auth: ["shop.example", "other.example"] } };
    const asks = (kind: Obstacle["kind"]): FakePage => ({ url: `${OTHER}/`, obstacles: [{ kind }] });

    test.each([
      ["that asks for nothing", { url: `${OTHER}/` }],
      ["that asks for a human check", asks("captcha")],
    ])("a human check is unknown on a page %s", async (_what, page) => {
      const { broker, shell } = setUp({ options, pages: [pageWith({ kind: "captcha" }), page] });
      await handOverPage(broker, `${SHOP}/obstacle`);
      await personOpens(shell, page.url);
      assert.equal(await check(broker), "unknown");
    });

    test.each([
      ["without the cookie is unknown", { url: `${OTHER}/` }, false, "unknown"],
      ["that must still be finished is unknown", asks("mfa"), false, "unknown"],
      ["with the new cookie is confirmed", { url: `${OTHER}/` }, true, "confirmed"],
      ["with the new cookie is unknown while the page asks for a second code", asks("mfa"), true, "unknown"],
      ["with the new cookie is unknown while the page asks for a human check", asks("captcha"), true, "unknown"],
      ["with the new cookie is confirmed on a page that asks for a payment", asks("payment"), true, "confirmed"],
    ] as const)("a sign-in %s", async (_what, page, getsCookie, expected) => {
      const { broker, shell } = setUp({ options, pages: [page] });
      await handOverPage(broker);
      if (getsCookie) await personOpens(shell, ORDERS.url);
      await personOpens(shell, page.url);
      assert.equal(await check(broker), expected);
    });

    test("a sandboxed page of the same address is another site", async () => {
      const page = { ...CART, isSandboxed: true };
      const { broker, shell } = setUp({ options, pages: [pageWith({ kind: "captcha" }), page] });
      await handOverPage(broker, `${SHOP}/obstacle`);
      await personOpens(shell, page.url);
      assert.equal(await check(broker), "unknown");
    });
  });

  test("a sign-in that ends on a page off the list is unknown, also with the new cookie", async () => {
    const { broker, shell } = setUp();
    await handOverPage(broker);
    await personOpens(shell, ORDERS.url);
    await personOpens(shell, STRANGER.url);
    assert.equal(await check(broker), "unknown");
  });

  test("a page that moves during the look is unknown", async () => {
    let isMoving = false;
    const { broker } = setUp({
      pages: [pageWith({ kind: "captcha" })],
      change: (fake) => ({
        snapshotAccessibility: async (options) => {
          const snapshot = await fake.snapshotAccessibility(options);
          if (!isMoving) return snapshot;
          await personOpens(fake, CART.url);
          return { ...snapshot, obstacles: [] };
        },
      }),
    });
    await handOverPage(broker, `${SHOP}/obstacle`);
    isMoving = true;
    assert.equal(await check(broker), "unknown");
  });

  test("a window that is gone never counts as finished", async () => {
    let isGone = false;
    const { broker } = setUp({
      pages: [pageWith({ kind: "captcha" })],
      change: (fake) => ({
        snapshotAccessibility: (options) =>
          isGone ? Promise.reject(new Error("window closed")) : fake.snapshotAccessibility(options),
      }),
    });
    await handOverPage(broker, `${SHOP}/obstacle`);
    isGone = true;
    assert.equal(await check(broker), "unknown");
  });

  test("a handoff that doesn't wait is unknown", async () => {
    const { broker } = setUp();
    await handOverPage(broker);
    assert.equal(await check(broker, "c2"), "unknown");
    assert.equal(await check(setUp().broker), "unknown");
  });
});

/** A setup whose shell also reports what a test makes up. */
function setUpWithReports(setup: Setup = {}) {
  let report = (_origin: VerifiedOrigin) => {};
  const made = setUp({
    ...setup,
    change: (fake) => ({
      ...setup.change?.(fake),
      onVerifiedOriginChanged: (listener) => {
        report = listener;
        return fake.onVerifiedOriginChanged(listener);
      },
    }),
  });
  return { ...made, report: (origin: VerifiedOrigin) => report(origin) };
}

const settleSoon = () => new Promise((resolve) => setImmediate(resolve));

describe("the end of a handoff", () => {
  const heldBy = async (broker: BrowserBroker) => (await read(broker)).nodes.map(({ value }) => value);

  test.each(["confirmed", "not_done", "unknown", "not_asked"] as const)(
    "after %s, the agent reads the page without what its fields hold, until it loads anew",
    async (ending) => {
      const { broker, shell } = setUp();
      await handOverPage(broker);
      await personOpens(shell, ORDERS.url);
      await end(broker, ending);
      assert.deepEqual(shell.shownHandoffs, []);
      const { nodes } = await read(broker);
      assert.deepEqual(
        nodes.map(({ name }) => name),
        ["Your orders", "Card number"],
      );
      assert.doesNotMatch(JSON.stringify(nodes), /4111/);
      await broker.navigate({ partition: "auth", url: ORDERS.url });
      assert.deepEqual(await heldBy(broker), [undefined, CARD_NUMBER]);
    },
  );

  test("a load that the person or the page causes shows what fields hold", async () => {
    const { broker, shell } = setUp();
    await handOverPage(broker);
    await end(broker, "unknown");
    await personOpens(shell, ORDERS.url);
    assert.deepEqual(await heldBy(broker), [undefined, CARD_NUMBER]);
  });

  test("a load before the person was done shows nothing", async () => {
    const { broker, shell } = setUp();
    await handOverPage(broker);
    await end(broker, "unknown");
    await broker.handOver({ partition: "auth", handoffId: "c2" });
    await personOpens(shell, ORDERS.url);
    await end(broker, "unknown", "c2");
    assert.deepEqual(await heldBy(broker), [undefined, undefined]);
  });

  test("a load in the other profile shows nothing", async () => {
    const { broker, shell } = setUp();
    await handOverPage(broker);
    await personOpens(shell, ORDERS.url);
    await end(broker, "unknown");
    await personOpens(shell, NEWS.url, "public");
    assert.deepEqual(await heldBy(broker), [undefined, undefined]);
  });

  test.each([
    ["changes its address without a load", "address_changed"],
    ["was brought back from before the broker was made", "brought_back"],
    ["changes, and the shell doesn't say how", undefined],
  ])("a page that %s still hides what fields hold", async (_what, change) => {
    const { broker, shell, report } = setUpWithReports();
    await handOverPage(broker);
    await personOpens(shell, ORDERS.url);
    await end(broker, "unknown");
    const origin = { url: `${SHOP}/orders/2`, host: "shop.example", isHttps: true, partition: "auth" as const };
    report({ ...origin, change: change as PageChange });
    assert.deepEqual(await heldBy(broker), [undefined, undefined]);
  });

  describe("a page that comes back", () => {
    const open = (broker: BrowserBroker, url: string) => broker.navigate({ partition: "auth", url });

    test("still hides what the person typed, also after the same address was loaded anew", async () => {
      const { broker, shell } = setUp();
      await handOverPage(broker);
      await personOpens(shell, ORDERS.url);
      await end(broker, "unknown");
      await open(broker, CART.url);
      shell.goBack("auth");
      assert.deepEqual(await heldBy(broker), [undefined, undefined]);
      await open(broker, ORDERS.url);
      assert.deepEqual(await heldBy(broker), [undefined, CARD_NUMBER]);
      await open(broker, CART.url);
      shell.goBack("auth");
      assert.deepEqual(await heldBy(broker), [undefined, undefined]);
    });

    test("hides it too when the person had left it before they were done", async () => {
      const { broker, shell } = setUp();
      await handOverPage(broker);
      await personOpens(shell, ORDERS.url);
      await personOpens(shell, CART.url);
      await end(broker, "unknown");
      await open(broker, NEXT.url);
      shell.goBack("auth");
      shell.goBack("auth");
      assert.deepEqual(await heldBy(broker), [undefined, undefined]);
    });

    test("hides it under each address that the page had", async () => {
      const page = { ...ORDERS, changesAddressTo: `${SHOP}/orders/2` };
      const { broker, shell, report } = setUpWithReports({ pages: [page] });
      await handOverPage(broker);
      await personOpens(shell, page.url);
      await end(broker, "unknown");
      await open(broker, CART.url);
      report({ url: page.url, host: "shop.example", isHttps: true, partition: "auth", change: "brought_back" });
      shell.goBack("auth");
      assert.deepEqual(await heldBy(broker), [undefined, undefined]);
    });

    test("stays closed when a person had left it unfinished, and the page before it doesn't", async () => {
      const { broker, shell } = setUp({ options: { startsWithEmptyWindow: true } });
      await open(broker, ORDERS.url);
      await handOverPage(broker);
      await end(broker, "cancelled");
      await open(broker, CART.url);
      shell.goBack("auth");
      await rejects(read(broker), "handoff_cancelled");
      await rejects(broker.fillPassword({ partition: "auth", targetRef: "e1", handle: "shop" }), "handoff_cancelled");
      shell.goBack("auth");
      assert.deepEqual(await heldBy(broker), [undefined, CARD_NUMBER]);
    });

    type Call = (broker: BrowserBroker, url: string) => Promise<unknown>;
    const inDrawer: Call = (broker, url) => broker.setDrawerState({ visible: true, url });
    const PAY: FakePage = { ...ORDERS, obstacles: [{ kind: "payment" }] };

    /** The person has typed on the payment page, and the agent's call opens a page while `meanwhile` happens. */
    async function openWhile(
      call: Call,
      url: string,
      ending: EndedHandoff["ending"],
      meanwhile: (s: FakeShell) => void,
    ) {
      let isRacing = false;
      const race = (fake: FakeShell) => {
        if (isRacing) meanwhile(fake);
      };
      const { broker } = setUp({
        pages: [PAY],
        change: (fake) => ({
          navigate: async (target) => {
            const result = await fake.navigate(target);
            race(fake);
            return result;
          },
          setDrawerState: async (state) => {
            await fake.setDrawerState(state);
            race(fake);
          },
        }),
      });
      await handOverPage(broker, PAY.url);
      await end(broker, ending);
      isRacing = true;
      await call(broker, url);
      return broker;
    }

    describe.each([
      ["the drawer opens another page", inDrawer, CART.url],
      ["the drawer opens the same address", inDrawer, PAY.url],
      ["navigate() opens another page", open, CART.url],
      ["navigate() opens the same address", open, PAY.url],
    ] as const)("while %s", (_what, call, url) => {
      test("still hides what the person typed", async () => {
        const broker = await openWhile(call, url, "unknown", (shell) => shell.goBack("auth"));
        assert.deepEqual(await heldBy(broker), [undefined, undefined]);
      });

      test("stays closed after a cancel", async () => {
        const broker = await openWhile(call, url, "cancelled", (shell) => shell.goBack("auth"));
        await rejects(read(broker), "handoff_cancelled");
      });
    });

    test("stays closed when it loads itself again right after the drawer's page", async () => {
      const broker = await openWhile(inDrawer, CART.url, "cancelled", (shell) => void personOpens(shell, PAY.url));
      await rejects(read(broker), "handoff_cancelled");
    });

    test("is readable when nobody had cancelled it, also after a handoff that nobody was asked about", async () => {
      let fails = false;
      const { broker, shell } = setUp({
        change: (fake) => ({
          setHandoffState: async (state) => {
            if (!fails || state.obstacle === undefined) return fake.setHandoffState(state);
            fake.goBack("auth");
            throw new Error("no window");
          },
        }),
      });
      await open(broker, ORDERS.url);
      await handOverPage(broker);
      await end(broker, "cancelled");
      fails = true;
      await rejects(broker.handOver({ partition: "auth", handoffId: "c2" }), "shell_failed");
      assert.deepEqual(await heldBy(broker), [undefined, undefined]);
      await personOpens(shell, LOGIN.url);
      await rejects(read(broker), "handoff_cancelled");
    });

    test("stays closed under another address that it had, also when it had come back before the cancel", async () => {
      const second = `${SHOP}/orders/2`;
      const page: FakePage = { ...ORDERS, changesAddressTo: second, obstacles: [{ kind: "payment" }] };
      const { broker, shell, report } = setUpWithReports({ pages: [page] });
      await open(broker, page.url);
      await open(broker, CART.url);
      shell.goBack("auth");
      assert.equal((await read(broker)).url, second);
      await broker.handOver({ partition: "auth", handoffId: "c1" });
      await end(broker, "cancelled");
      await open(broker, NEXT.url);
      report({ url: page.url, host: "shop.example", isHttps: true, partition: "auth", change: "brought_back" });
      await rejects(read(broker), "handoff_cancelled");
    });

    test("a page that always moves on can be read once the agent has opened another page first", async () => {
      const { broker } = setUp({ pages: [{ url: `${SHOP}/moving`, movesTo: ORDERS.url }] });
      await handOverPage(broker);
      await end(broker, "cancelled");
      await open(broker, `${SHOP}/moving`);
      const { message } = await rejects(read(broker), "handoff_cancelled");
      assert.match(message, /open another page first, and then this one/);
      await open(broker, CART.url);
      await open(broker, `${SHOP}/moving`);
      assert.equal((await read(broker)).url, ORDERS.url);
    });

    test("doesn't close the pages that a person loads once a later handoff is finished", async () => {
      const { broker, shell } = setUp();
      await handOverPage(broker);
      await end(broker, "cancelled");
      await broker.handOver({ partition: "auth", handoffId: "c2" });
      await end(broker, "confirmed", "c2");
      await personOpens(shell, ORDERS.url);
      assert.deepEqual(await heldBy(broker), [undefined, CARD_NUMBER]);
    });

    test.each([
      ["shows everything when no person ever had it, in a window that started empty", true, CARD_NUMBER],
      [
        "hides what fields hold by default, because the address can be one from before the broker",
        undefined,
        undefined,
      ],
    ])("%s", async (_what, startsWithEmptyWindow, value) => {
      const options = startsWithEmptyWindow === undefined ? {} : { startsWithEmptyWindow };
      const { broker, shell } = setUp({ options });
      await open(broker, ORDERS.url);
      await open(broker, CART.url);
      shell.goBack("auth");
      assert.deepEqual(await heldBy(broker), [undefined, value]);
      await open(broker, ORDERS.url);
      assert.deepEqual(await heldBy(broker), [undefined, CARD_NUMBER]);
    });

    test("stays closed when a person loads it again after going back from it to an open page", async () => {
      const { broker, shell } = setUp();
      await open(broker, CART.url);
      await handOverPage(broker);
      await end(broker, "cancelled");
      shell.goBack("auth");
      assert.equal((await read(broker)).url, CART.url);
      await personOpens(shell, LOGIN.url);
      await rejects(read(broker), "handoff_cancelled");
      await open(broker, LOGIN.url);
      assert.equal((await read(broker)).url, LOGIN.url);
    });

    test("stays closed when the person goes back to it while another handoff fails", async () => {
      let fails = false;
      const { broker } = setUp({
        pages: [{ ...CART, obstacles: [{ kind: "login" }] }],
        change: (fake) => ({
          setHandoffState: async (state) => {
            if (!fails || state.obstacle === undefined) return fake.setHandoffState(state);
            fake.goBack("auth");
            throw new Error("no window");
          },
        }),
      });
      await handOverPage(broker);
      await end(broker, "cancelled");
      await open(broker, CART.url);
      fails = true;
      await rejects(broker.handOver({ partition: "auth", handoffId: "c2" }), "shell_failed");
      await rejects(read(broker), "handoff_cancelled");
    });

    test("stays closed when the person finishes a later handoff that never showed it", async () => {
      const { broker, shell } = setUp({ pages: [{ ...CART, obstacles: [{ kind: "mfa" }] }] });
      await handOverPage(broker);
      await personOpens(shell, CART.url);
      await end(broker, "cancelled");
      await broker.handOver({ partition: "auth", handoffId: "c2" });
      await end(broker, "confirmed", "c2");
      assert.equal((await read(broker)).url, CART.url);
      shell.goBack("auth");
      await rejects(read(broker), "handoff_cancelled");
    });

    test("hides it in a snapshot that was taken right before the same address loaded anew", async () => {
      let loadsAfterwards = false;
      const { broker, shell } = setUp({
        change: (fake) => ({
          snapshotAccessibility: async (options) => {
            const snapshot = await fake.snapshotAccessibility(options);
            if (loadsAfterwards) await personOpens(fake, ORDERS.url);
            return snapshot;
          },
        }),
      });
      await handOverPage(broker);
      await personOpens(shell, ORDERS.url);
      await end(broker, "unknown");
      loadsAfterwards = true;
      assert.deepEqual(await heldBy(broker), [undefined, undefined]);
    });

    test("keeps the stricter restriction when the shell doesn't say what happened", async () => {
      const { broker, shell, report } = setUpWithReports();
      await open(broker, ORDERS.url);
      await handOverPage(broker);
      await end(broker, "cancelled");
      const origin = { url: ORDERS.url, host: "shop.example", isHttps: true, partition: "auth" as const };
      report({ ...origin, change: undefined as unknown as PageChange });
      await rejects(read(broker), "handoff_cancelled");
      assert.equal(shell.shownHandoffs.length, 0);
    });

    test.each([
      ["hidden fields", "unknown"],
      ["a cancel", "cancelled"],
    ] as const)("during a look, its %s count, also when another page follows", async (_what, ending) => {
      let isMoving = false;
      const { broker } = setUp({
        change: (fake) => ({
          snapshotAccessibility: async (options) => {
            if (!isMoving) return fake.snapshotAccessibility(options);
            fake.goBack("auth");
            const snapshot = await fake.snapshotAccessibility(options);
            await personOpens(fake, NEXT.url);
            return snapshot;
          },
        }),
        pages: [{ ...ORDERS, obstacles: [{ kind: "payment" }] }],
      });
      await handOverPage(broker, ORDERS.url);
      await end(broker, ending);
      await open(broker, CART.url);
      isMoving = true;
      if (ending === "cancelled") await rejects(read(broker), "handoff_cancelled");
      else assert.deepEqual(await heldBy(broker), [undefined, undefined]);
    });
  });

  describe("a page that comes back before the shell reports it", () => {
    const PAY: FakePage = { ...ORDERS, obstacles: [{ kind: "payment", externalUrl: "https://pay.example/" }] };

    /** The agent is on the cart, after a handoff of the payment page. The window shows that page again, unreported. */
    async function backUnreported(ending: EndedHandoff["ending"]) {
      let isBack = false;
      const nodes = [...(PAY.nodes ?? []), PASSWORD_FIELD].map((node, index) => ({ ref: `p${index}`, ...node }));
      const made = setUp({
        pages: [PAY, { ...CART, obstacles: [{ kind: "payment", externalUrl: "https://pay.example/" }] }],
        change: (fake) => ({
          snapshotAccessibility: async (options) =>
            isBack
              ? { url: PAY.url, nodes, isTruncated: false, obstacles: PAY.obstacles ?? [] }
              : fake.snapshotAccessibility(options),
        }),
      });
      await handOverPage(made.broker, PAY.url);
      await end(made.broker, ending);
      const { obstacles } = await made.broker.navigate({ partition: "auth", url: CART.url }).then((result) => {
        assert.ok(!("isWithheld" in result));
        return result;
      });
      isBack = true;
      made.calls.length = 0;
      return { ...made, stepNumber: obstacles[0]?.stepNumber ?? 0 };
    }

    test("still hides what its fields hold", async () => {
      const { broker } = await backUnreported("unknown");
      assert.deepEqual(await heldBy(broker), [undefined, undefined, undefined]);
    });

    test("stays closed after a cancel, for reading, for a password and for a step", async () => {
      const { broker, calls, stepNumber } = await backUnreported("cancelled");
      await rejects(read(broker), "handoff_cancelled");
      await rejects(broker.fillPassword({ partition: "auth", targetRef: "p2", handle: "shop" }), "handoff_cancelled");
      await rejects(broker.openStep(stepNumber), "handoff_cancelled");
      assert.ok(!calls.includes("blindInsertText") && !calls.includes("openExternal"));
    });
  });

  test.each([
    ["a page", (broker: BrowserBroker, url: string) => broker.navigate({ partition: "auth", url })],
    ["a drawer", (broker: BrowserBroker, url: string) => broker.setDrawerState({ visible: true, url })],
  ])("%s that opens without a load shows nothing new", async (_what, openInPlace) => {
    for (const ending of ["unknown", "cancelled"] as const) {
      const url = `${ORDERS.url}#pay`;
      const jump = (shell: FakeShell) => {
        const { host } = new URL(url);
        report({ url, host, isHttps: true, partition: "auth", change: "address_changed" });
        return shell.snapshotAccessibility({ partition: "auth" });
      };
      const { broker, report } = setUpWithReports({
        pages: [{ ...ORDERS, obstacles: [{ kind: "payment" }] }],
        change: (fake) => ({
          navigate: async (target) => {
            if (target.url !== url) return fake.navigate(target);
            await jump(fake);
            return { finalUrl: url, status: 200, obstacles: [] };
          },
          setDrawerState: async () => void (await jump(fake)),
        }),
      });
      await handOverPage(broker, ORDERS.url);
      await end(broker, ending);
      await openInPlace(broker, url);
      if (ending === "cancelled") await rejects(read(broker), "handoff_cancelled");
      else assert.deepEqual(await heldBy(broker), [undefined, undefined]);
    }
  });

  test("after a cancel, the agent can't read the page or act on it", async () => {
    const externalUrl = "https://accounts.example/";
    const { broker, shell, calls } = setUp({ pages: [pageWith({ kind: "oauth", externalUrl })] });
    await handOverPage(broker, `${SHOP}/obstacle`);
    await end(broker, "cancelled");
    assert.deepEqual(shell.shownHandoffs, []);
    calls.length = 0;
    await rejects(read(broker), "handoff_cancelled");
    await rejects(broker.fillPassword({ partition: "auth", targetRef: "e1", handle: "shop" }), "handoff_cancelled");
    await rejects(broker.openStep(1), "handoff_cancelled");
    assert.deepEqual(calls, []);
  });

  test("a reload by the page itself doesn't open a cancelled page, and neither does showing the drawer", async () => {
    const { broker, shell } = setUp();
    await handOverPage(broker);
    await end(broker, "cancelled");
    await personOpens(shell, LOGIN.url);
    await broker.setDrawerState({ visible: true });
    await rejects(read(broker), "handoff_cancelled");
  });

  test.each([
    ["the same address", (broker: BrowserBroker) => broker.navigate({ partition: "auth", url: LOGIN.url })],
    ["another page", (broker: BrowserBroker) => broker.navigate({ partition: "auth", url: CART.url })],
    ["a page in the drawer", (broker: BrowserBroker) => broker.setDrawerState({ visible: true, url: CART.url })],
  ])("after a cancel, the agent can open %s and read it", async (_what, open) => {
    const { broker } = setUp();
    await handOverPage(broker);
    await end(broker, "cancelled");
    await open(broker);
    await read(broker);
  });

  test.each([
    ["page", (broker: BrowserBroker) => broker.navigate({ partition: "auth", url: CART.url })],
    ["drawer", (broker: BrowserBroker) => broker.setDrawerState({ visible: true, url: CART.url })],
  ])("a cancelled page that reloads while the agent's own %s fails to load stays closed", async (_what, open) => {
    const reloadAndFail = async (fake: FakeShell) => {
      await personOpens(fake, LOGIN.url);
      throw new Error("net::ERR_CONNECTION_RESET");
    };
    const { broker } = setUp({
      change: (fake) => ({
        navigate: (target) => (target.url === CART.url ? reloadAndFail(fake) : fake.navigate(target)),
        setDrawerState: () => reloadAndFail(fake),
      }),
    });
    await handOverPage(broker);
    await end(broker, "cancelled");
    await rejects(open(broker), "shell_failed");
    await rejects(read(broker), "handoff_cancelled");
  });

  test("a cancelled page that loads right after the agent's own page stays closed", async () => {
    const { broker } = setUp({
      change: (fake) => ({
        navigate: async (target) => {
          const result = await fake.navigate(target);
          if (target.url === CART.url) await personOpens(fake, LOGIN.url);
          return result;
        },
      }),
    });
    await handOverPage(broker);
    await end(broker, "cancelled");
    await broker.navigate({ partition: "auth", url: CART.url });
    await rejects(read(broker), "handoff_cancelled");
  });

  test("after a cancel, the agent can open a page that then changes its address by itself", async () => {
    const page = { ...CART, changesAddressTo: `${SHOP}/cart/2` };
    const { broker } = setUp({ pages: [page] });
    await handOverPage(broker);
    await end(broker, "cancelled");
    await broker.navigate({ partition: "auth", url: page.url });
    assert.equal((await read(broker)).url, page.changesAddressTo);
  });

  test("after a cancel, the agent can hand the page over again, and finishing opens it", async () => {
    const { broker } = setUp();
    await handOverPage(broker);
    await end(broker, "cancelled");
    await broker.handOver({ partition: "auth", handoffId: "c2" });
    await end(broker, "not_done", "c2");
    await read(broker);
  });

  test("a handoff that nobody was asked about doesn't open a page that a person left", async () => {
    const { broker } = setUp();
    await handOverPage(broker);
    await end(broker, "cancelled");
    await broker.handOver({ partition: "auth", handoffId: "c2" });
    await end(broker, "not_asked", "c2");
    await rejects(read(broker), "handoff_cancelled");
  });

  test.each([
    ["page", (broker: BrowserBroker) => broker.navigate({ partition: "auth", url: CART.url })],
    ["drawer", (broker: BrowserBroker) => broker.setDrawerState({ visible: true, url: CART.url })],
  ])("a %s that still loaded when the handoff began doesn't open what a person left", async (_what, open) => {
    const loading = Promise.withResolvers<void>();
    // Such a shell finishes a load that was stopped too late.
    const { broker } = setUp({
      change: (fake) => ({
        navigate: async ({ partition, url }) => {
          if (url === CART.url) await loading.promise;
          return fake.navigate({ partition, url });
        },
        setDrawerState: async ({ visible, url }) => {
          await loading.promise;
          return fake.setDrawerState({ visible, ...(url === undefined ? {} : { url }) });
        },
      }),
    });
    await broker.navigate({ partition: "auth", url: LOGIN.url });
    const opening = rejects(open(broker), "profile_handed_over");
    await broker.handOver({ partition: "auth", handoffId: "c1" });
    await opening;
    await end(broker, "cancelled");
    loading.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    await rejects(read(broker), "handoff_cancelled");
  });

  test("an old answer changes nothing, also when a new handoff waits", async () => {
    const { broker, shell } = setUp();
    await handOverPage(broker);
    await end(broker, "cancelled");
    await broker.handOver({ partition: "auth", handoffId: "c2" });
    await end(broker, "confirmed");
    await broker.releaseHandoff("c1");
    assert.equal(shell.shownHandoffs.length, 1);
    await rejects(read(broker), "profile_handed_over");
  });

  test("a session that is given up opens the profile, as a cancel does", async () => {
    const { broker, shell } = setUp();
    await handOverPage(broker);
    await broker.releaseHandoff("c1");
    assert.deepEqual(shell.shownHandoffs, []);
    await rejects(read(broker), "handoff_cancelled");
    await broker.navigate({ partition: "auth", url: CART.url });
  });

  test("a window that can't take the handoff back tells the app, and the profile opens all the same", async () => {
    const { broker } = setUp({
      change: (fake) => ({
        setHandoffState: (state) =>
          state.obstacle === undefined ? Promise.reject(new Error("no window")) : fake.setHandoffState(state),
      }),
    });
    await handOverPage(broker);
    await rejects(end(broker, "confirmed"), "shell_failed");
    await read(broker);
  });

  test.each([
    ["is cleaned", () => Promise.resolve([SECRET]), /can't end .*REDACTED/],
    ["is left out while the secrets can't be read", () => Promise.reject(new Error("vault locked")), /left out/],
  ])("the error of a window that can't take the handoff back %s", async (_what, readSecretsAtEnd, expected) => {
    const externalUrl = `https://accounts.example/?t=${SECRET}`;
    let isEnding = false;
    const { broker } = setUp({
      pages: [pageWith({ kind: "oauth", externalUrl })],
      options: { secrets: () => (isEnding ? readSecretsAtEnd() : [SECRET]) },
      change: (fake) => ({
        setHandoffState: (state) =>
          isEnding ? Promise.reject(new Error(`can't end ${externalUrl}`)) : fake.setHandoffState(state),
      }),
    });
    await handOverPage(broker, `${SHOP}/obstacle`);
    isEnding = true;
    const { cause } = await rejects(end(broker, "confirmed"), "shell_failed");
    assert.doesNotMatch(String(cause), /4711/);
    assert.match(String(cause), expected);
  });

  test("the window stops asking also after the broker was closed", async () => {
    const { broker, shell } = setUp();
    await handOverPage(broker);
    broker.close();
    await end(broker, "cancelled");
    assert.deepEqual(shell.shownHandoffs, []);
  });
});

describe("after a restart", () => {
  const LOGIN_DETAILS = { site: SHOP, obstacle: "login", partition: "auth" } as const;

  /** A window whose page a person works on, and a new broker over it. */
  async function restarted(setup: Setup = {}, url = LOGIN.url) {
    const before = setUp(setup);
    const handover = await handOverPage(before.broker, url);
    before.broker.close();
    const after = setUp({ ...setup, shell: before.shell });
    return { ...after, waiting: { handoffId: "c1", ...handover } satisfies WaitingHandoff };
  }

  test("the profile is locked before the call returns, and a sign-in is still checked", async () => {
    const { broker, shell, waiting } = await restarted();
    const restoring = broker.restoreHandoffs([waiting]);
    await rejects(read(broker), "profile_handed_over");
    await restoring;
    assert.deepEqual(shell.shownHandoffs, [{ partition: "auth", site: SHOP, obstacle: { kind: "login" } }]);
    await personOpens(shell, ORDERS.url);
    assert.equal(await broker.checkHandoff({ id: "c1" }), "confirmed");
  });

  test("a sign-in is unknown when the app didn't keep whether its cookie was there", async () => {
    const { broker, shell } = await restarted();
    await broker.restoreHandoffs([{ handoffId: "c1", details: LOGIN_DETAILS }]);
    await personOpens(shell, ORDERS.url);
    assert.equal(await broker.checkHandoff({ id: "c1" }), "unknown");
  });

  test("an address that held a secret comes from the page, and the agent sees nothing of it", async () => {
    const externalUrl = `https://accounts.example/?t=${SECRET}`;
    const setup = { pages: [pageWith({ kind: "oauth", externalUrl })] };
    const { broker, shell, waiting } = await restarted(setup, `${SHOP}/obstacle`);
    assert.equal(waiting.details.externalUrl, undefined);
    assert.equal(await broker.restoreHandoffs([waiting]), undefined);
    assert.equal(shell.shownHandoffs[0]?.obstacle?.externalUrl, externalUrl);
  });

  test.each([
    ["asks for something else", { ...pageWith({ kind: "login", externalUrl: "https://accounts.example/" }) }],
    ["is off the list", { ...STRANGER, obstacles: [{ kind: "oauth", externalUrl: "https://evil.test/login" }] }],
    ["names an address that may not open", pageWith({ kind: "oauth", externalUrl: "http://accounts.example/" })],
  ] as const)("a page that %s gives the window no address", async (_what, page) => {
    const { broker, shell } = setUp({ pages: [page] });
    await personOpens(shell, page.url);
    await broker.restoreHandoffs([{ handoffId: "c1", details: { ...LOGIN_DETAILS, obstacle: "oauth" } }]);
    assert.deepEqual(shell.shownHandoffs[0]?.obstacle, { kind: "oauth" });
  });

  test.each([
    ["beside other obstacles gives the window its address", ["https://a.example/"], "https://a.example/"],
    [
      "with two of the kind gives none, because nobody knows which",
      ["https://a.example/", "https://b.example/"],
      undefined,
    ],
  ] as const)("a page %s", async (_what, addresses, expected) => {
    const obstacles: Obstacle[] = [
      { kind: "login" },
      ...addresses.map((externalUrl) => ({ kind: "oauth", externalUrl }) as const),
      { kind: "payment", externalUrl: "https://pay.example/" },
    ];
    const { broker, shell } = setUp({ pages: [{ ...CART, obstacles }] });
    await personOpens(shell, CART.url);
    await broker.restoreHandoffs([{ handoffId: "c1", details: { ...LOGIN_DETAILS, obstacle: "oauth" } }]);
    assert.equal(shell.shownHandoffs[0]?.obstacle?.externalUrl, expected);
  });

  test("a page of another site gives the window no address", async () => {
    const page: FakePage = {
      url: "https://b.example/",
      obstacles: [{ kind: "oauth", externalUrl: "https://b-idp.example/" }],
    };
    const { broker, shell } = setUp({
      pages: [page],
      options: { sites: { public: [], auth: ["shop.example", "b.example"] } },
    });
    await personOpens(shell, page.url);
    await broker.restoreHandoffs([{ handoffId: "c1", details: { ...LOGIN_DETAILS, obstacle: "oauth" } }]);
    assert.deepEqual(shell.shownHandoffs[0]?.obstacle, { kind: "oauth" });
  });

  test.each([
    ["nothing follows", false],
    ["another handoff follows", true],
  ])("a handoff that ends while it is restored isn't shown, when %s", async (_what, isFollowed) => {
    const secrets = Promise.withResolvers<readonly string[]>();
    let waits = false;
    const { broker, shell, calls } = setUp({ options: { secrets: () => (waits ? secrets.promise : []) } });
    await personOpens(shell, LOGIN.url);
    waits = true;
    const restoring = broker.restoreHandoffs([{ handoffId: "c1", details: LOGIN_DETAILS }]);
    await end(broker, "cancelled");
    waits = false;
    if (isFollowed) await broker.handOver({ partition: "auth", handoffId: "c2" });
    const shownBefore = [...shell.shownHandoffs];
    calls.length = 0;
    secrets.resolve([]);
    await restoring;
    assert.ok(!calls.includes("setHandoffState"));
    assert.deepEqual(shell.shownHandoffs, shownBefore);
  });

  test("an address that can hold a secret stays out of the error while the secrets can't be read", async () => {
    const externalUrl = `https://accounts.example/?t=${SECRET}`;
    const { broker, shell } = setUp({
      pages: [pageWith({ kind: "oauth", externalUrl })],
      options: { secrets: () => Promise.reject(new Error("vault locked")) },
      change: () => ({
        setHandoffState: ({ obstacle }) => Promise.reject(new Error(`can't show ${obstacle?.externalUrl}`)),
      }),
    });
    await personOpens(shell, `${SHOP}/obstacle`);
    const waiting = [{ handoffId: "c1", details: { ...LOGIN_DETAILS, obstacle: "oauth" } }];
    const { cause } = await rejects(broker.restoreHandoffs(waiting), "shell_failed");
    assert.doesNotMatch(String(cause), /4711/);
    assert.match(String(cause), /left out/);
  });

  test("a new broker shows an open page without what its fields hold, until it loads anew", async () => {
    const { broker, shell } = setUp();
    await personOpens(shell, ORDERS.url);
    broker.close();
    const next = setUp({ shell });
    const heldBy = async () => (await read(next.broker)).nodes.map(({ value }) => value);
    assert.deepEqual(await heldBy(), [undefined, undefined]);
    await next.broker.navigate({ partition: "auth", url: CART.url });
    shell.goBack("auth");
    assert.deepEqual(await heldBy(), [undefined, undefined]);
    await next.broker.navigate({ partition: "auth", url: ORDERS.url });
    assert.deepEqual(await heldBy(), [undefined, CARD_NUMBER]);
  });

  test("a page that a person cancelled after a restart stays closed when it comes back", async () => {
    const { broker, shell, waiting } = await restarted();
    await broker.restoreHandoffs([waiting]);
    await end(broker, "cancelled");
    await broker.navigate({ partition: "auth", url: CART.url });
    shell.goBack("auth");
    await rejects(read(broker), "handoff_cancelled");
  });

  test.each([
    ["stays closed when the broker never saw its address", "https://accounts.example/", "handoff_cancelled"],
    ["leaves the pages before it readable when the broker saw its address", undefined, undefined],
  ] as const)("a page that a person cancelled %s", async (_what, externalUrl, code) => {
    const { broker, shell } = setUp({ pages: [{ ...LOGIN, obstacles: [{ kind: "oauth" }] }] });
    await personOpens(shell, ORDERS.url);
    await personOpens(shell, LOGIN.url);
    const after = setUp({ shell, pages: [{ ...LOGIN, obstacles: [{ kind: "oauth" }] }] });
    broker.close();
    const details = { ...LOGIN_DETAILS, obstacle: "oauth", ...(externalUrl === undefined ? {} : { externalUrl }) };
    await after.broker.restoreHandoffs([{ handoffId: "c1", details }]);
    await end(after.broker, "cancelled");
    await after.broker.navigate({ partition: "auth", url: CART.url });
    shell.goBack("auth");
    await rejects(read(after.broker), "handoff_cancelled");
    shell.goBack("auth");
    if (code === undefined) assert.equal((await read(after.broker)).nodes[1]?.value, undefined);
    else await rejects(read(after.broker), code);
  });

  test("a page that a person cancelled before the first look stays closed after its address was opened anew", async () => {
    const { shell } = setUp();
    await personOpens(shell, LOGIN.url);
    const { broker } = setUp({ shell });
    const details = { ...LOGIN_DETAILS, externalUrl: "https://accounts.example/" };
    await broker.restoreHandoffs([{ handoffId: "c1", details }]);
    await end(broker, "cancelled");
    await broker.navigate({ partition: "auth", url: LOGIN.url });
    await broker.navigate({ partition: "auth", url: CART.url });
    shell.goBack("auth");
    shell.goBack("auth");
    await rejects(read(broker), "handoff_cancelled");
  });

  test("a page that a person cancelled stays closed under the address it had before the first look", async () => {
    const second = `${SHOP}/login/2`;
    const { broker, shell } = setUp({ pages: [{ ...LOGIN, changesAddressTo: second }] });
    broker.close();
    const opening = personOpens(shell, LOGIN.url);
    // The page is open by now, and it changes its address once the new broker listens.
    const after = setUpWithReports({ shell });
    await opening;
    assert.equal((await read(after.broker)).url, second);
    await after.broker.handOver({ partition: "auth", handoffId: "c1" });
    await end(after.broker, "cancelled");
    await after.broker.navigate({ partition: "auth", url: CART.url });
    after.report({
      url: LOGIN.url,
      host: "shop.example",
      isHttps: true,
      partition: "auth",
      change: "brought_back",
    });
    await rejects(read(after.broker), "handoff_cancelled");
  });

  test("a stored address is shown without a look at the page, also when no page is open", async () => {
    const { broker, shell, calls } = setUp();
    const externalUrl = "https://accounts.example/";
    await broker.restoreHandoffs([{ handoffId: "c1", details: { ...LOGIN_DETAILS, externalUrl } }]);
    assert.equal(shell.shownHandoffs[0]?.obstacle?.externalUrl, externalUrl);
    assert.deepEqual(calls, ["setHandoffState"]);
  });

  test("a window that fails leaves the profile locked, and the app can try again", async () => {
    let isBroken = true;
    const { broker, shell } = setUp({
      change: (fake) => ({
        setHandoffState: (state) => (isBroken ? Promise.reject(new Error("no window")) : fake.setHandoffState(state)),
      }),
    });
    const waiting = [{ handoffId: "c1", details: LOGIN_DETAILS }];
    await rejects(broker.restoreHandoffs(waiting), "shell_failed");
    await rejects(read(broker), "profile_handed_over");
    isBroken = false;
    await broker.restoreHandoffs(waiting);
    assert.equal(shell.shownHandoffs.length, 1);
  });

  const inPublic = { ...LOGIN_DETAILS, obstacle: "captcha", partition: "public" } as const;
  const brokenLists: readonly (readonly [string, unknown])[] = [
    ["no list", undefined],
    ["an empty entry", [null]],
    ["no handoff id", [{ details: LOGIN_DETAILS }]],
    ...[
      "javascript:alert(1)",
      "http://accounts.example/",
      "https://u:p@accounts.example/",
      "https://*.idp.example/",
      5,
    ].map(
      (externalUrl) =>
        [`the address ${externalUrl}`, [{ handoffId: "c1", details: { ...LOGIN_DETAILS, externalUrl } }]] as const,
    ),
    [
      "an address of 2,049 characters",
      [{ handoffId: "c1", details: { ...LOGIN_DETAILS, externalUrl: `https://a.example/${"x".repeat(2_031)}` } }],
    ],
    ...["login", "mfa", "oauth", "payment"].map(
      (obstacle) => [`${obstacle} in public`, [{ handoffId: "c1", details: { ...inPublic, obstacle } }]] as const,
    ),
    ["no details", [{ handoffId: "c1" }]],
    ["an unknown profile", [{ handoffId: "c1", details: { ...LOGIN_DETAILS, partition: "other" } }]],
    ["an unknown obstacle", [{ handoffId: "c1", details: { ...LOGIN_DETAILS, obstacle: "riddle" } }]],
    ["a site without https", [{ handoffId: "c1", details: { ...LOGIN_DETAILS, site: "http://shop.example" } }]],
    ["a good entry before a broken one", [{ handoffId: "c1", details: LOGIN_DETAILS }, { handoffId: "c2" }]],
    ["two for one profile", ["c1", "c2"].map((handoffId) => ({ handoffId, details: LOGIN_DETAILS }))],
    ["one id for two profiles", [LOGIN_DETAILS, inPublic].map((details) => ({ handoffId: "c1", details }))],
  ];
  test.each(brokenLists)("refuses %s, and locks nothing", async (_what, waiting) => {
    const { broker } = setUp();
    await rejects(broker.restoreHandoffs(waiting as unknown as WaitingHandoff[]), "invalid_handoff");
    await broker.navigate({ partition: "auth", url: CART.url });
  });

  test("refuses a second handoff for a profile where one waits", async () => {
    const { broker } = setUp();
    await handOverPage(broker);
    await rejects(broker.restoreHandoffs([{ handoffId: "c2", details: LOGIN_DETAILS }]), "invalid_handoff");
    await rejects(broker.restoreHandoffs([{ handoffId: "c1", details: inPublic }]), "invalid_handoff");
    await end(broker, "confirmed");
    await read(broker);
  });
});

describe("the names of the cookies", () => {
  test.each([
    ["no host", { "https://shop.example": "sid" }],
    ["an empty name", { "shop.example": "" }],
    ["a name with a value", { "shop.example": "sid=1" }],
    ["a name that is no text", { "shop.example": 1 }],
  ])("refuses %s", (_what, loginCookies) => {
    const options = { loginCookies: loginCookies as Record<string, string> };
    assert.throws(() => setUp({ options }), { code: "invalid_login_cookies" });
  });

  test.each([
    ["an exact host before a wildcard", { "*.shop.example": "other", "shop.example": "sid" }],
    ["a longer wildcard before a shorter one", { "*.example": "other", "*.shop.example": "sid" }],
  ])("the most specific entry counts: %s", async (_what, loginCookies) => {
    for (const cookies of [loginCookies, Object.fromEntries(Object.entries(loginCookies).reverse())]) {
      const { broker, shell } = setUp({ options: { loginCookies: cookies as Record<string, string> } });
      await handOverPage(broker);
      await personOpens(shell, ORDERS.url);
      assert.equal(await broker.checkHandoff({ id: "c1" }), "confirmed");
    }
  });
});
