// Clicks, texts and scrolls through the broker, over the fake shell. A refused action must leave no trace in the shell.
import assert from "node:assert/strict";
import { inspect } from "node:util";
import {
  type ActionApproval,
  type BrowserBoundaryErrorCode,
  type BrowserBrokerOptions,
  type BrowserPartition,
  type BrowserShellAdapter,
  type ClickAction,
  createBrowserBroker,
  type ElementTarget,
  isBrowserBoundaryError,
  type ObstacleKind,
  type PageSnapshot,
  type SnapshotOptions,
  type TextAction,
} from "@buildanagent/browser-boundary";
import { type FakePage, type FakeShell, fakeShell, memorySecretStore } from "@buildanagent/browser-boundary/testing";
import { afterEach, describe, test, vi } from "vitest";

const SHOP = "https://shop.example";
const PAY = "https://pay.shop.example";
const MALL = "https://mall.example";
const PARTNER = "https://partner.example";
const UNLISTED = "https://ads.example";
const SESSION = "session-1";
const TEXT = "blue mug";

const NODES = [
  { role: "textbox", name: "Search" },
  { role: "textbox", name: "Password", isPassword: true },
  { role: "button", name: "Add to cart" },
  { role: "button", name: "Check out" },
];
const mugs = (page: Partial<FakePage> = {}): FakePage => ({ url: `${SHOP}/mugs`, nodes: NODES, ...page });
const CART: FakePage = { url: `${SHOP}/cart`, nodes: [{ role: "button", name: "Pay later" }] };

interface Setup {
  readonly page?: FakePage;
  readonly others?: readonly FakePage[];
  readonly partition?: BrowserPartition;
  readonly options?: Partial<BrowserBrokerOptions>;
  /** What a person has allowed. The default is the whole session on the shop's site. */
  readonly yes?: Partial<ActionApproval> | undefined;
  readonly changeShell?: (shell: FakeShell) => Partial<BrowserShellAdapter>;
}

/** A broker whose profile shows a page that the agent has read. */
async function setUp(setup: Setup = {}) {
  const { page = mugs(), others = [], partition = "auth", options = {}, changeShell = () => ({}) } = setup;
  const shell = fakeShell({ pages: [page, CART, ...others] });
  const changed = changeShell(shell);
  const broker = createBrowserBroker({
    shell: new Proxy(shell, {
      get: (target, name) => {
        const member = Reflect.get(changed, name) ?? Reflect.get(target, name);
        return typeof member === "function" ? member.bind(target) : member;
      },
    }),
    sites: {
      public: ["shop.example"],
      auth: ["shop.example", "pay.shop.example", "mall.example", "partner.example"],
    },
    secrets: () => [],
    ...options,
  });
  const yes = "yes" in setup ? setup.yes : {};
  if (yes !== undefined) broker.allowActions({ sessionId: SESSION, sites: [SHOP], ...yes });
  await broker.navigate({ partition, url: page.url });
  const look = (sessionId = SESSION) => broker.snapshotAccessibility({ sessionId, partition });
  const { nodes } = await look();
  const refOf = (name: string) =>
    nodes.find((node) => node.name === name)?.ref ?? assert.fail(`the page has no ${name}`);
  const click = (name = "Add to cart", change: Partial<ClickAction> = {}) =>
    broker.click({ sessionId: SESSION, partition, targetRef: refOf(name), ...change });
  const typeText = (name = "Search", change: Partial<TextAction> = {}) =>
    broker.typeText({ sessionId: SESSION, partition, targetRef: refOf(name), text: TEXT, ...change });
  return { broker, shell, look, refOf, click, typeText };
}

/** A snapshot in which the elements of every page have the same refs, as a careless shell may give them. */
async function withFixedRefs(shell: FakeShell, options: SnapshotOptions): Promise<PageSnapshot> {
  const snapshot = await shell.snapshotAccessibility(options);
  return { ...snapshot, nodes: snapshot.nodes.map((node, index) => ({ ...node, ref: `fixed-${index}` })) };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Checks that a call rejects with `code`, and returns the error. */
async function rejects(call: Promise<unknown>, code: BrowserBoundaryErrorCode) {
  const error: unknown = await call.then(
    () => assert.fail(`resolved, and should reject with ${code}`),
    (reason: unknown) => reason,
  );
  assert.ok(isBrowserBoundaryError(error), inspect(error));
  assert.equal(error.code, code, error.message);
  return error;
}

/** Checks that no page has noticed anything. */
const assertUntouched = (shell: FakeShell) =>
  assert.deepEqual([shell.clicked, shell.typed, shell.enterPressedIn], [[], [], []]);

/** Lets the agent try an action without a yes, and returns the question's sites and element. */
async function questionOf(call: Promise<unknown>) {
  const { sites = assert.fail("no sites"), element = assert.fail("no element") } = await rejects(
    call,
    "approval_required",
  );
  return { sites, element };
}

/** The buttons and the field of the usual page, as a person sees them in a question. */
const ADD = { role: "button", name: "Add to cart" };
const SEARCH = { role: "textbox", name: "Search" };

/** A page that asks for something. */
const asking = (kind: ObstacleKind) => mugs({ obstacles: [{ kind }], heightInWindows: 3 });

/** A `clickElement()` that waits until `finish` is called. */
function slowClick() {
  const finished = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const changeShell = (shell: FakeShell): Partial<BrowserShellAdapter> => ({
    clickElement: async (target) => {
      started.resolve();
      await finished.promise;
      return shell.clickElement(target);
    },
  });
  return { changeShell, started: started.promise, finish: finished.resolve };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("an allowed action", () => {
  test("a click reaches the element once, and says that the page stayed", async () => {
    const { click, shell } = await setUp();
    assert.deepEqual(await click(), { hasNewPage: false });
    assert.deepEqual(shell.clicked, ["Add to cart"]);
  });

  test("a click that opens a page says so, and the agent can read that page", async () => {
    const { click, look } = await setUp({ page: mugs({ onClick: { "Add to cart": { opens: CART.url } } }) });
    assert.deepEqual(await click(), { hasNewPage: true });
    assert.equal((await look()).url, CART.url);
  });

  test("a click names what the browser stopped", async () => {
    const { click } = await setUp({ page: mugs({ onClick: { "Add to cart": { setsOff: "download" } } }) });
    assert.deepEqual(await click(), { hasNewPage: false, prevented: ["download"] });
  });

  test("a click that changes only the page's address says that the page stayed", async () => {
    const { click } = await setUp({
      changeShell: (fake) => {
        let report: Parameters<BrowserShellAdapter["onVerifiedOriginChanged"]>[0] = () => {};
        return {
          onVerifiedOriginChanged: (listener) => {
            report = listener;
            return fake.onVerifiedOriginChanged(listener);
          },
          clickElement: async (target) => {
            const answer = await fake.clickElement(target);
            const url = `${SHOP}/mugs#cart`;
            report({ url, host: "shop.example", isHttps: true, partition: "auth", change: "address_changed" });
            return answer;
          },
        };
      },
    });
    assert.deepEqual(await click(), { hasNewPage: false });
  });

  test("a click that opens a site off the list was done, and shows nothing of the page", async () => {
    const page = mugs({ onClick: { "Add to cart": { opens: `${UNLISTED}/offer` } } });
    const { click, look, shell } = await setUp({ page, others: [{ url: `${UNLISTED}/offer` }] });
    assert.deepEqual(await click(), { hasNewPage: true });
    assert.deepEqual(shell.clicked, ["Add to cart"]);
    await rejects(look(), "egress_host_blocked");
    await rejects(click(), "egress_host_blocked");
  });

  test("a text replaces the field's own, and Enter is pressed only when asked", async () => {
    const page = mugs({ maxLengths: { Search: 4 } });
    const { typeText, shell } = await setUp({ page });
    assert.deepEqual(await typeText("Search", { text: "mug" }), { hasNewPage: false, holdsText: true });
    assert.deepEqual(shell.enterPressedIn, []);
    assert.deepEqual(await typeText("Search", { pressEnter: true }), { hasNewPage: false, holdsText: false });
    assert.deepEqual(shell.enterPressedIn, ["Search"]);
    assert.deepEqual(
      shell.typed.map(({ text }) => text),
      ["mug", "blue"],
    );
  });

  test("the shell gets the element as the agent read it, its sites and the steps of a person", async () => {
    const targets: ElementTarget[] = [];
    const page: FakePage = { url: `${MALL}/offers`, frames: [{ url: `${SHOP}/mugs`, nodes: NODES }] };
    const { click, refOf } = await setUp({
      page,
      yes: { sites: [MALL, SHOP] },
      changeShell: (shell) => ({
        clickElement: (target) => {
          targets.push(target);
          return shell.clickElement(target);
        },
      }),
    });
    await click();
    assert.equal(targets.length, 1);
    const { signal, ...target } = targets[0] ?? assert.fail();
    assert.ok(signal);
    assert.deepEqual(target, {
      partition: "auth",
      targetRef: refOf("Add to cart"),
      expected: { role: "button", name: "Add to cart" },
      site: SHOP,
      sitesAround: [MALL],
      refuseAt: ["payment", "mfa", "captcha", "oauth"],
    });
  });

  test("an element whose name holds a secret can be clicked", async () => {
    const page = mugs({ nodes: [{ role: "button", name: "Open order 4711-secret" }] });
    const { broker, look, shell } = await setUp({ page, options: { secrets: () => ["4711-secret"] } });
    const [node] = (await look()).nodes;
    assert.equal(node?.name, "Open order [REDACTED]");
    await broker.click({ sessionId: SESSION, partition: "auth", targetRef: node?.ref ?? "" });
    assert.deepEqual(shell.clicked, ["Open order 4711-secret"]);
  });

  test("a click whose page fails to load was done, and says so", async () => {
    const lost = `${SHOP}/lost`;
    const page = mugs({ onClick: { "Add to cart": { opens: lost } } });
    const { click, shell } = await setUp({ page, others: [{ url: lost, failsToLoad: true }] });
    assert.deepEqual(await click(), { hasNewPage: false, hasLoadFailed: true });
    assert.deepEqual(shell.clicked, ["Add to cart"]);
  });

  test("a text that the page answers with a payment stays without Enter, and says why", async () => {
    const page = mugs({ onInput: { Search: { obstacle: { kind: "payment" } } } });
    const { typeText, shell } = await setUp({ page });
    const result = await typeText("Search", { pressEnter: true });
    assert.deepEqual(result, { hasNewPage: false, holdsText: true, enterRefused: "obstacle" });
    assert.deepEqual([shell.typed.length, shell.enterPressedIn], [1, []]);
  });
});

describe("what a session has read", () => {
  const OTHER = "session-2";
  /** Two sessions with a yes for the shop, of which only the first has read the page. */
  async function setUpTwo(setup: Setup = {}) {
    const all = await setUp(setup);
    all.broker.allowActions({ sessionId: OTHER, sites: [SHOP] });
    return { ...all, clickAsOther: () => all.click("Add to cart", { sessionId: OTHER }) };
  }

  test("counts for no other session, in no action and in no yes for one step", async () => {
    const { broker, clickAsOther, typeText, look, refOf, shell } = await setUpTwo();
    await rejects(clickAsOther(), "element_not_found");
    await rejects(typeText("Search", { sessionId: OTHER }), "element_not_found");
    const targetRef = refOf("Add to cart");
    await rejects(broker.scroll({ sessionId: OTHER, partition: "auth", targetRef }), "element_not_found");
    const only = { action: "click", targetRef, element: ADD } as const;
    assert.throws(() => broker.allowActions({ sessionId: OTHER, sites: [SHOP], only }), {
      code: "element_not_found",
    });
    assertUntouched(shell);
    await look(OTHER);
    await clickAsOther();
    assert.deepEqual(shell.clicked, ["Add to cart"]);
  });

  test("stays as it was when another session reads that the element has changed", async () => {
    const { click, clickAsOther, look, shell } = await setUpTwo();
    await look(OTHER);
    shell.changePage("auth", { elements: { "Add to cart": { name: "Delete account" } } });
    await look();
    await rejects(clickAsOther(), "element_changed");
    assertUntouched(shell);
    await click();
    assert.deepEqual(shell.clicked, ["Delete account"]);
  });

  test("ends for every session when one of them opens a page", async () => {
    const { broker, click, clickAsOther, look } = await setUpTwo({
      changeShell: (shell) => ({ snapshotAccessibility: (options) => withFixedRefs(shell, options) }),
    });
    await look(OTHER);
    await broker.navigate({ partition: "auth", url: mugs().url });
    await rejects(click(), "element_not_found");
    await rejects(clickAsOther(), "element_not_found");
  });

  test("stays when only the page's address changes", async () => {
    const page = mugs({ changesAddressTo: `${SHOP}/mugs?color=blue` });
    const { click, shell } = await setUpTwo({ page });
    await click();
    assert.deepEqual(shell.clicked, ["Add to cart"]);
  });

  test("ends for every session with a handoff, also when the page is the same afterwards", async () => {
    const { broker, click, clickAsOther, look, shell } = await setUpTwo({ page: asking("login") });
    await look(OTHER);
    await broker.handOver({ partition: "auth", handoffId: "handoff-1" });
    await broker.onHandoffEnd({ handoffId: "handoff-1", ending: "confirmed" });
    await rejects(click(), "element_not_found");
    await rejects(clickAsOther(), "element_not_found");
    assertUntouched(shell);
  });

  test("doesn't include a snapshot that a handoff ended before it answered", async () => {
    const answered = Promise.withResolvers<void>();
    let isSlow = false;
    const { broker, click, look, shell } = await setUp({
      page: asking("login"),
      changeShell: (fake) => ({
        // This shell answers although its signal has aborted.
        snapshotAccessibility: async ({ signal: _ignored, ...options }) => {
          if (isSlow && options.maxNodes === undefined) await answered.promise;
          return fake.snapshotAccessibility(options);
        },
      }),
    });
    isSlow = true;
    const ended = rejects(look(), "profile_handed_over");
    await flush();
    await broker.handOver({ partition: "auth", handoffId: "handoff-1" });
    await ended;
    answered.resolve();
    await flush();
    await broker.onHandoffEnd({ handoffId: "handoff-1", ending: "confirmed" });
    await rejects(click(), "element_not_found");
    assertUntouched(shell);
  });

  test("doesn't include a snapshot that was stopped before it answered", async () => {
    const answered = Promise.withResolvers<void>();
    let isSlow = false;
    const { broker, clickAsOther, shell } = await setUpTwo({
      changeShell: (fake) => ({
        // This shell answers although its signal has aborted.
        snapshotAccessibility: async ({ signal: _ignored, ...options }) => {
          if (isSlow) await answered.promise;
          return fake.snapshotAccessibility(options);
        },
      }),
    });
    isSlow = true;
    const controller = new AbortController();
    const reason = new Error("stopped");
    const options = { sessionId: OTHER, partition: "auth", signal: controller.signal } as const;
    const stopped = assert.rejects(broker.snapshotAccessibility(options), (error) => error === reason);
    await flush();
    controller.abort(reason);
    await stopped;
    isSlow = false;
    answered.resolve();
    await flush();
    await rejects(clickAsOther(), "element_not_found");
    assertUntouched(shell);
  });

  test("ends with the session in public too", async () => {
    const { broker, click, shell } = await setUp({ partition: "public" });
    broker.withdrawActions({ sessionId: SESSION });
    await rejects(click(), "element_not_found");
    assertUntouched(shell);
  });

  test("ends with the session, and only for it", async () => {
    const { broker, click, clickAsOther, look, shell } = await setUpTwo();
    await look(OTHER);
    broker.withdrawActions({ sessionId: SESSION });
    await rejects(click(), "element_not_found");
    await clickAsOther();
    assert.deepEqual(shell.clicked, ["Add to cart"]);
  });

  test("isn't brought back by a snapshot that began before the session ended", async () => {
    const answered = Promise.withResolvers<void>();
    let isSlow = false;
    const { broker, click, clickAsOther, look, shell } = await setUpTwo({
      partition: "public",
      changeShell: (fake) => ({
        snapshotAccessibility: async (options) => {
          if (isSlow) await answered.promise;
          return fake.snapshotAccessibility(options);
        },
      }),
    });
    isSlow = true;
    const looks = [look(), look(OTHER)];
    await flush();
    broker.withdrawActions({ sessionId: SESSION });
    isSlow = false;
    answered.resolve();
    await Promise.all(looks);
    await rejects(click(), "element_not_found");
    assertUntouched(shell);
    await clickAsOther();
    await look();
    await click();
    assert.equal(shell.clicked.length, 2);
  });

  test.each([
    ["name", "button", { name: "Delete account" }, "Delete account", { name: "Add to cart" }],
    ["state", "checkbox", { value: "true" }, "Add to cart", { value: "false" }],
  ])(
    "isn't an older %s, once a snapshot that doesn't count has shown another",
    async (_what, role, change, newName, back) => {
      let isRestless = false;
      const nodes = [
        { role, name: "Add to cart", value: "false" },
        { role: "button", name: "Check out" },
      ];
      const { click, look, shell } = await setUp({
        page: mugs({ nodes }),
        changeShell: (fake) => {
          let report: Parameters<BrowserShellAdapter["onVerifiedOriginChanged"]>[0] = () => {};
          return {
            onVerifiedOriginChanged: (listener) => {
              report = listener;
              return fake.onVerifiedOriginChanged(listener);
            },
            snapshotAccessibility: async (options) => {
              const url = `${SHOP}/mugs#new`;
              if (isRestless)
                report({ url, host: "shop.example", isHttps: true, partition: "auth", change: "address_changed" });
              return fake.snapshotAccessibility(options);
            },
          };
        },
      });
      shell.changePage("auth", { elements: { "Add to cart": change } });
      isRestless = true;
      await look();
      isRestless = false;
      shell.changePage("auth", { elements: { [newName]: back } });
      await rejects(click(), "element_not_found");
      assertUntouched(shell);
      // What the snapshot showed as before still counts.
      await click("Check out");
    },
  );

  test("a page that changes its address during each snapshot can't be acted on, and the error says why", async () => {
    let count = 0;
    let isRestless = true;
    const { broker, click, look, shell } = await setUp({
      changeShell: (fake) => {
        let report: Parameters<BrowserShellAdapter["onVerifiedOriginChanged"]>[0] = () => {};
        return {
          onVerifiedOriginChanged: (listener) => {
            report = listener;
            return fake.onVerifiedOriginChanged(listener);
          },
          snapshotAccessibility: async (options) => {
            count += 1;
            const url = `${SHOP}/mugs#${count}`;
            if (isRestless)
              report({ url, host: "shop.example", isHttps: true, partition: "auth", change: "address_changed" });
            return fake.snapshotAccessibility(options);
          },
        };
      },
    });
    const targetRef = (await look()).nodes[2]?.ref ?? "";
    assert.match(
      (await rejects(click(), "element_not_found")).message,
      /changed its address while you read it, .* If that keeps happening/,
    );
    const only = { action: "click", targetRef, element: ADD } as const;
    assert.throws(() => broker.allowActions({ sessionId: SESSION, sites: [SHOP], only }), /changed its address/);
    assertUntouched(shell);
    isRestless = false;
    assert.doesNotMatch(
      (await rejects(click("Add to cart", { sessionId: "s" }), "element_not_found")).message,
      /address/,
    );
    await look();
    await click();
    assert.doesNotMatch(
      (await rejects(click("Add to cart", { targetRef: "e999" }), "element_not_found")).message,
      /address/,
    );
  });

  test("stays when only the yes for a site is taken back", async () => {
    const { broker, click } = await setUpTwo();
    broker.withdrawActions({ sessionId: SESSION, sites: [SHOP] });
    await rejects(click(), "approval_required");
  });

  test("is kept for 20 sessions, and the one that read longest ago is forgotten first", async () => {
    const { click, clickAsOther, look } = await setUpTwo();
    await look(OTHER);
    await look();
    for (let count = 0; count < 19; count += 1) await look(`later-${count}`);
    await rejects(clickAsOther(), "element_not_found");
    await click();
  });
});

describe("what the agent decided on", () => {
  const boxPage = mugs({
    nodes: [
      { role: "checkbox", name: "Gift wrap", value: "false" },
      { role: "button", name: "Check out" },
    ],
  });
  const LATE_CHANGES = [
    ["name", mugs(), "Add to cart", { elements: { "Add to cart": { name: "Delete account" } } }],
    ["state", boxPage, "Gift wrap", { elements: { "Gift wrap": { value: "true" } } }],
  ] as const;

  test.each(LATE_CHANGES)(
    "isn't another %s from a snapshot that ran beside the click",
    async (_what, page, name, change) => {
      for (const isSnapshotFirst of [true, false]) {
        const { click, look, shell } = await setUp({ page });
        shell.changePage("auth", change);
        const early = isSnapshotFirst ? look() : undefined;
        const clicked = rejects(click(name), "element_changed");
        await Promise.all([clicked, early ?? look()]);
        assertUntouched(shell);
      }
    },
  );

  test.each(LATE_CHANGES)(
    "isn't another %s from a snapshot while the click waited",
    async (_what, page, name, change) => {
      const { changeShell, started, finish } = slowClick();
      const { click, look, shell } = await setUp({ page, changeShell });
      const first = click("Check out");
      await started;
      const waiting = rejects(click(name), "element_changed");
      shell.changePage("auth", change);
      await look();
      finish();
      await Promise.all([first, waiting]);
      assert.deepEqual(shell.clicked, ["Check out"]);
    },
  );

  test("isn't an element that the agent reads only after it asked for the click", async () => {
    const { click, look, shell } = await setUp();
    const sessionId = "session-2";
    const reading = look(sessionId);
    const early = rejects(click("Add to cart", { sessionId }), "element_not_found");
    await Promise.all([reading, early]);
    assertUntouched(shell);
  });

  test("isn't an old name either, once the agent has read another one", async () => {
    const { changeShell, started, finish } = slowClick();
    const { click, look, shell } = await setUp({ changeShell });
    const first = click("Check out");
    await started;
    const waiting = rejects(click(), "element_changed");
    shell.changePage("auth", { elements: { "Add to cart": { name: "Delete account" } } });
    await look();
    shell.changePage("auth", { elements: { "Delete account": { name: "Add to cart" } } });
    finish();
    await Promise.all([first, waiting]);
    assert.deepEqual(shell.clicked, ["Check out"]);
  });

  test("counts for a text and a scroll too", async () => {
    const { changeShell, started, finish } = slowClick();
    const { broker, click, typeText, look, refOf, shell } = await setUp({ changeShell });
    const first = click();
    await started;
    const targetRef = refOf("Search");
    const typed = rejects(typeText(), "element_changed");
    const scrolled = rejects(broker.scroll({ sessionId: SESSION, partition: "auth", targetRef }), "element_changed");
    shell.changePage("auth", { elements: { Search: { name: "Message to the shop" } } });
    await look();
    finish();
    await Promise.all([first, typed, scrolled]);
    assert.deepEqual(shell.typed, []);
  });
});

describe("a person's yes", () => {
  test("without one, nothing reaches the shell, and the error names the site", async () => {
    const { click, typeText, shell } = await setUp({ yes: undefined });
    for (const call of [click(), typeText()]) {
      const error = await rejects(call, "approval_required");
      assert.deepEqual(error.sites, [SHOP]);
      assert.doesNotMatch(error.message, /shop/);
    }
    assertUntouched(shell);
  });

  test("in public, none is needed", async () => {
    const { click, typeText, shell } = await setUp({ yes: undefined, partition: "public" });
    await click();
    await typeText();
    assert.deepEqual(shell.clicked, ["Add to cart"]);
  });

  test("one of another session doesn't count", async () => {
    const { click, look, shell } = await setUp();
    await look("session-2");
    await rejects(click("Add to cart", { sessionId: "session-2" }), "approval_required");
    assertUntouched(shell);
  });

  test.each([
    ["a subdomain", `${PAY}/mugs`],
    ["another listed site", `${MALL}/mugs`],
  ])("it doesn't cover %s", async (_what, url) => {
    const { click, shell } = await setUp({ page: mugs({ url }) });
    const error = await rejects(click(), "approval_required");
    assert.deepEqual(error.sites, [new URL(url).origin]);
    assertUntouched(shell);
  });

  test("for an element in frames, the page's site and each frame's need one", async () => {
    const frame = { url: `${PARTNER}/box`, frames: [{ url: `${SHOP}/mugs`, nodes: NODES }] };
    const { click, broker, shell } = await setUp({ page: { url: `${MALL}/offers`, frames: [frame] } });
    const error = await rejects(click(), "approval_required");
    assert.deepEqual(error.sites, [MALL, PARTNER]);
    broker.allowActions({ sessionId: SESSION, sites: [MALL] });
    assert.deepEqual((await rejects(click(), "approval_required")).sites, [PARTNER]);
    assertUntouched(shell);
    broker.allowActions({ sessionId: SESSION, sites: [PARTNER] });
    await click();
    assert.deepEqual(shell.clicked, ["Add to cart"]);
  });

  test("it can be taken back, for one site or for all", async () => {
    const { click, broker, look, shell } = await setUp({ yes: { sites: [SHOP, MALL] } });
    broker.withdrawActions({ sessionId: "session-2" });
    broker.withdrawActions({ sessionId: SESSION, sites: [MALL] });
    await click();
    broker.withdrawActions({ sessionId: SESSION });
    await look();
    await rejects(click(), "approval_required");
    assert.equal(shell.clicked.length, 1);
  });

  test("it holds after a handoff that the person finished", async () => {
    const { click, broker, look, shell } = await setUp({ page: asking("login") });
    await broker.handOver({ partition: "auth", handoffId: "handoff-1" });
    await rejects(click(), "profile_handed_over");
    await broker.onHandoffEnd({ handoffId: "handoff-1", ending: "unknown" });
    await look();
    await click();
    assert.deepEqual(shell.clicked, ["Add to cart"]);
  });

  test.each([
    ["no session", { sessionId: "" }],
    ["no site", { sites: [] }],
    ["a host in place of a site", { sites: ["shop.example"] }],
    ["an address in place of a site", { sites: [`${SHOP}/mugs`] }],
    ["a site without https", { sites: ["http://shop.example"] }],
    ["an unknown action", { only: { action: "hover", targetRef: "e1", element: ADD } }],
    ["a text without its text", { only: { action: "typeText", targetRef: "e1", element: SEARCH } }],
    ["a click without a ref", { only: { action: "click", element: ADD } }],
    ["a click without its element", { only: { action: "click", targetRef: "e1" } }],
    ["an element without a name", { only: { action: "click", targetRef: "e1", element: { role: "button" } } }],
    ["an element without a role", { only: { action: "click", targetRef: "e1", element: { name: "Add to cart" } } }],
    [
      "a state that is no text",
      { only: { action: "click", targetRef: "e1", element: { role: "checkbox", name: "Gift wrap", state: true } } },
    ],
  ])("one with %s is refused", async (_what, change) => {
    const { broker } = await setUp({ yes: undefined });
    const approval = { sessionId: SESSION, sites: [SHOP], ...change } as ActionApproval;
    assert.throws(() => broker.allowActions(approval), { code: "invalid_approval" });
  });

  test("a withdrawal without a session, or with a broken list of sites, is refused", async () => {
    const { broker } = await setUp();
    assert.throws(() => broker.withdrawActions({ sessionId: "" }), { code: "invalid_approval" });
    assert.throws(() => broker.withdrawActions({ sessionId: SESSION, sites: [] }), { code: "invalid_approval" });
  });

  test("a closed broker takes none", async () => {
    const { broker } = await setUp();
    broker.close();
    assert.throws(() => broker.allowActions({ sessionId: SESSION, sites: [SHOP] }), { code: "broker_closed" });
  });
});

describe("a yes for one step", () => {
  /** A broker that a person has allowed one click on "Add to cart". */
  async function setUpStep(setup: Setup = {}) {
    const all = await setUp({ ...setup, yes: undefined });
    const { element } = await questionOf(all.click());
    const only = { action: "click", targetRef: all.refOf("Add to cart"), element } as const;
    all.broker.allowActions({ sessionId: SESSION, sites: [SHOP], only });
    return all;
  }

  test("it counts once", async () => {
    const { click, shell } = await setUpStep();
    await click();
    await rejects(click(), "approval_required");
    assert.equal(shell.clicked.length, 1);
  });

  test("it covers no other element, no text and no other session", async () => {
    const { click, typeText, look, refOf, shell } = await setUpStep();
    await look("session-2");
    await rejects(click("Check out"), "approval_required");
    await rejects(typeText("Search"), "approval_required");
    await rejects(click("Add to cart", { sessionId: "session-2" }), "approval_required");
    await rejects(typeText("Search", { targetRef: refOf("Add to cart") }), "approval_required");
    assertUntouched(shell);
    await click();
  });

  test("for a text, it covers only the same text with the same Enter", async () => {
    const { typeText, refOf, broker, shell } = await setUp({ yes: undefined });
    const { element } = await questionOf(typeText());
    const only = { action: "typeText", targetRef: refOf("Search"), text: TEXT, element } as const;
    broker.allowActions({ sessionId: SESSION, sites: [SHOP], only });
    await rejects(typeText("Search", { text: "red mug" }), "approval_required");
    await rejects(typeText("Search", { pressEnter: true }), "approval_required");
    assertUntouched(shell);
    await typeText();
    assert.deepEqual(shell.typed, [{ field: "Search", text: TEXT }]);
  });

  test("it ends when the page loads anew", async () => {
    const { click, broker, look } = await setUpStep({
      changeShell: (shell) => ({ snapshotAccessibility: (options) => withFixedRefs(shell, options) }),
    });
    await broker.navigate({ partition: "auth", url: mugs().url });
    await look();
    await rejects(click(), "approval_required");
  });

  test("it stays when a page loads in public", async () => {
    const { click, broker, shell } = await setUpStep();
    await broker.navigate({ partition: "public", url: mugs().url });
    await click();
    assert.deepEqual(shell.clicked, ["Add to cart"]);
  });

  test("it doesn't cover the element once it has another role, although the agent has read that role", async () => {
    const { click, look, shell } = await setUpStep();
    shell.changePage("auth", { elements: { "Add to cart": { role: "link" } } });
    await look();
    await rejects(click(), "approval_required");
    assertUntouched(shell);
  });

  test("it doesn't count when an element in a frame needs more sites than it names", async () => {
    const page: FakePage = { url: `${MALL}/offers`, frames: [{ url: `${SHOP}/mugs`, nodes: NODES }] };
    const { click, broker, shell } = await setUpStep({ page });
    await rejects(click(), "approval_required");
    assertUntouched(shell);
    broker.allowActions({ sessionId: SESSION, sites: [MALL] });
    await click();
  });

  test("it ends when its site is taken back", async () => {
    const { click, broker } = await setUpStep();
    broker.withdrawActions({ sessionId: SESSION, sites: [MALL] });
    broker.withdrawActions({ sessionId: SESSION, sites: [SHOP] });
    await rejects(click(), "approval_required");
  });

  test("it doesn't cover the element once it has another name, although the agent has read that name", async () => {
    let name = "Add to cart";
    const { click, look } = await setUpStep({
      changeShell: (shell) => ({
        snapshotAccessibility: async (options) => {
          const snapshot = await shell.snapshotAccessibility(options);
          const rename = (old: string) => (old === "Add to cart" ? name : old);
          return { ...snapshot, nodes: snapshot.nodes.map((node) => ({ ...node, name: rename(node.name) })) };
        },
      }),
    });
    name = "Delete account";
    await look();
    await rejects(click(), "approval_required");
  });

  test("it still counts when the browser says that nothing happened", async () => {
    let isCovered = true;
    const { click, shell } = await setUpStep({
      changeShell: (fake) => ({
        clickElement: async (target) =>
          isCovered ? { isDone: false, reason: "not_usable" } : fake.clickElement(target),
      }),
    });
    await rejects(click(), "element_not_usable");
    isCovered = false;
    await click();
    assert.deepEqual(shell.clicked, ["Add to cart"]);
    await rejects(click(), "approval_required");
  });

  test("it doesn't come back when it was taken back or the page loaded while the step ran", async () => {
    for (const end of ["withdraw", "load"] as const) {
      const refused = Promise.withResolvers<{ isDone: false; reason: "not_usable" }>();
      const started = Promise.withResolvers<void>();
      const { broker, click, look } = await setUpStep({
        changeShell: (fake) => ({
          snapshotAccessibility: (options) => withFixedRefs(fake, options),
          clickElement: () => {
            started.resolve();
            return refused.promise;
          },
        }),
      });
      const clicked = rejects(click(), "element_not_usable");
      await started.promise;
      if (end === "withdraw") broker.withdrawActions({ sessionId: SESSION, sites: [SHOP] });
      else await broker.navigate({ partition: "auth", url: mugs().url });
      refused.resolve({ isDone: false, reason: "not_usable" });
      await clicked;
      await look();
      await rejects(click(), "approval_required");
    }
  });

  test("it is used up when nobody knows whether the step happened", async () => {
    const { click } = await setUpStep({ changeShell: () => ({ clickElement: () => Promise.reject(new Error()) }) });
    await rejects(click(), "shell_failed");
    await rejects(click(), "approval_required");
  });

  test("the question names the element, and the yes is refused once the agent reads another one there", async () => {
    const { broker, click, look, refOf, shell } = await setUp({ yes: undefined });
    const { sites = [], element } = await rejects(click(), "approval_required");
    assert.deepEqual(element, ADD);
    shell.changePage("auth", { elements: { "Add to cart": { name: "Delete account" } } });
    await look();
    const only = { action: "click", targetRef: refOf("Add to cart"), element: element ?? assert.fail() } as const;
    assert.throws(() => broker.allowActions({ sessionId: SESSION, sites, only }), { code: "element_changed" });
    const { element: changed } = await rejects(click(), "approval_required");
    assert.deepEqual(changed, { role: "button", name: "Delete account" });
    assertUntouched(shell);
  });

  test("the question names the role and the state of a box, and the yes is refused once either is another", async () => {
    const box = { role: "checkbox", name: "Gift wrap", value: "false" };
    for (const change of [{ role: "switch" }, { value: "true" }]) {
      const { broker, click, look, refOf, shell } = await setUp({ page: mugs({ nodes: [box] }), yes: undefined });
      const { element = assert.fail() } = await rejects(click("Gift wrap"), "approval_required");
      assert.deepEqual(element, { role: "checkbox", name: "Gift wrap", state: "false" });
      shell.changePage("auth", { elements: { "Gift wrap": change } });
      await look();
      const only = { action: "click", targetRef: refOf("Gift wrap"), element } as const;
      assert.throws(() => broker.allowActions({ sessionId: SESSION, sites: [SHOP], only }), {
        code: "element_changed",
      });
    }
  });

  test("a text's question names the field, and not what it holds", async () => {
    const nodes = [{ role: "textbox", name: "Search", value: "red mug" }];
    const { typeText } = await setUp({ page: mugs({ nodes }), yes: undefined });
    assert.deepEqual((await rejects(typeText(), "approval_required")).element, SEARCH);
  });

  test("a name with a known secret is cleaned in the question, and the yes still counts", async () => {
    const page = mugs({ nodes: [{ role: "button", name: "Open order 4711-secret" }] });
    const { broker, look, shell } = await setUp({ page, yes: undefined, options: { secrets: () => ["4711-secret"] } });
    const targetRef = (await look()).nodes[0]?.ref ?? "";
    const click = () => broker.click({ sessionId: SESSION, partition: "auth", targetRef });
    const error = await rejects(click(), "approval_required");
    assert.deepEqual(error.element, { role: "button", name: "Open order [REDACTED]" });
    assert.doesNotMatch(inspect(error), /4711/);
    const raw = { role: "button", name: "Open order 4711" };
    const allow = (element = error.element ?? assert.fail()) =>
      broker.allowActions({ sessionId: SESSION, sites: [SHOP], only: { action: "click", targetRef, element } });
    assert.throws(() => allow(raw), { code: "element_changed" });
    allow();
    await click();
    assert.deepEqual(shell.clicked, ["Open order 4711-secret"]);
  });

  test("a password that was filled in since the snapshot is cleaned from the question too", async () => {
    const password = "made-up-password";
    const nodes = [...NODES, { role: "button", name: `Copy ${password}` }];
    const options = { passwords: memorySecretStore({ shop: { site: SHOP, password } }) };
    const { broker, click, refOf, shell } = await setUp({ page: mugs({ nodes }), yes: undefined, options });
    const name = `Copy ${password}`;
    await broker.fillPassword({ partition: "auth", targetRef: refOf("Password"), handle: "shop" });
    const error = await rejects(click(name), "approval_required");
    assert.deepEqual(error.element, { role: "button", name: "Copy [REDACTED]" });
    assert.doesNotMatch(inspect(error), /made-up/);
    const only = { action: "click", targetRef: refOf(name), element: error.element ?? assert.fail() } as const;
    broker.allowActions({ sessionId: SESSION, sites: [SHOP], only });
    await click(name);
    assert.deepEqual(shell.clicked, [name]);
  });

  /** A shell that gives the elements of every page the same refs. */
  const fixedRefs = {
    changeShell: (fake: FakeShell) => ({
      snapshotAccessibility: (options: SnapshotOptions) => withFixedRefs(fake, options),
    }),
  };

  test("a secret that the app learned since the snapshot is cleaned from the question", async () => {
    const secrets: string[] = [];
    const nodes = [{ role: "button", name: "Open order 4711-secret" }];
    const options = { secrets: () => secrets };
    const { broker, click, refOf, shell } = await setUp({ page: mugs({ nodes }), yes: undefined, options });
    const name = "Open order 4711-secret";
    secrets.push("4711-secret");
    const { sites, element } = await questionOf(click(name));
    assert.deepEqual(element, { role: "button", name: "Open order [REDACTED]" });
    broker.allowActions({ sessionId: SESSION, sites, only: { action: "click", targetRef: refOf(name), element } });
    await click(name);
    assert.deepEqual(shell.clicked, [name]);
  });

  test("without the app's secrets, nobody can be asked, and nothing is done", async () => {
    let isBroken = false;
    const options = { secrets: () => (isBroken ? Promise.reject(new Error("locked")) : []) };
    const { broker, click, refOf, shell } = await setUp({ yes: undefined, options });
    isBroken = true;
    assert.match((await rejects(click(), "snapshot_not_cleaned")).message, /can't be asked.*Nothing was done/);
    const only = { action: "click", targetRef: refOf("Add to cart"), element: ADD } as const;
    assert.throws(() => broker.allowActions({ sessionId: SESSION, sites: [SHOP], only }), {
      code: "element_not_found",
    });
    assertUntouched(shell);
    broker.allowActions({ sessionId: SESSION, sites: [SHOP] });
    await click();
  });

  test("a question whose page loads or whose session ends while the secrets are read takes no yes", async () => {
    for (const end of ["load", "session"] as const) {
      const read = Promise.withResolvers<void>();
      let isSlow = false;
      const { broker, click, look, refOf } = await setUp({
        yes: undefined,
        options: {
          secrets: async () => {
            if (isSlow) await read.promise;
            return [];
          },
        },
        ...fixedRefs,
      });
      isSlow = true;
      const asked = questionOf(click());
      await flush();
      isSlow = false;
      if (end === "load") await broker.navigate({ partition: "auth", url: mugs().url });
      else broker.withdrawActions({ sessionId: SESSION });
      await look();
      read.resolve();
      const { sites, element } = await asked;
      const only = { action: "click", targetRef: refOf("Add to cart"), element } as const;
      assert.throws(() => broker.allowActions({ sessionId: SESSION, sites, only }), { code: "element_not_found" });
    }
  });

  test("a password that was filled in since the question leaves its yes as it was", async () => {
    const password = "made-up-password";
    const nodes = [...NODES, { role: "button", name: `Copy ${password}` }];
    const options = { passwords: memorySecretStore({ shop: { site: SHOP, password } }) };
    const { broker, click, refOf, shell } = await setUp({ page: mugs({ nodes }), yes: undefined, options });
    const name = `Copy ${password}`;
    const { sites, element } = await questionOf(click(name));
    await broker.fillPassword({ partition: "auth", targetRef: refOf("Password"), handle: "shop" });
    broker.allowActions({ sessionId: SESSION, sites, only: { action: "click", targetRef: refOf(name), element } });
    await click(name);
    assert.deepEqual(shell.clicked, [name]);
  });

  test("the yes is refused when only a secret in the name has changed, although nobody could see that", async () => {
    const [anna, bob] = ["anna@example.com", "bob@example.com"];
    const nodes = [{ role: "button", name: `Send all to ${anna}` }];
    const options = { secrets: () => [anna, bob] };
    const { broker, look, shell } = await setUp({ page: mugs({ nodes }), yes: undefined, options });
    const targetRef = (await look()).nodes[0]?.ref ?? "";
    const click = () => broker.click({ sessionId: SESSION, partition: "auth", targetRef });
    const { sites, element } = await questionOf(click());
    assert.equal(element.name, "Send all to [REDACTED]");
    shell.changePage("auth", { elements: { [`Send all to ${anna}`]: { name: `Send all to ${bob}` } } });
    await look();
    const only = { action: "click", targetRef, element } as const;
    const allow = () => broker.allowActions({ sessionId: SESSION, sites, only });
    assert.throws(allow, (error: Error) => {
      assert.ok(isBrowserBoundaryError(error));
      assert.equal(error.code, "element_changed");
      assert.doesNotMatch(inspect(error), /anna|bob/);
      return true;
    });
    await rejects(click(), "approval_required");
    allow();
    await click();
    assert.deepEqual(shell.clicked, [`Send all to ${bob}`]);
  });

  test("a yes to a question from before the page loaded is refused, also when a shell uses its refs twice", async () => {
    const { broker, click, look, refOf } = await setUp({ yes: undefined, ...fixedRefs });
    const { sites, element } = await questionOf(click());
    await broker.navigate({ partition: "auth", url: mugs().url });
    await look();
    const only = { action: "click", targetRef: refOf("Add to cart"), element } as const;
    const allow = () => broker.allowActions({ sessionId: SESSION, sites, only });
    assert.throws(allow, { code: "element_not_found" });
    await rejects(click(), "approval_required");
    allow();
  });

  test("a question ends with its session, and when a yes for its site is taken back", async () => {
    for (const taken of [{}, { sites: [SHOP] }]) {
      const { broker, click, look, refOf } = await setUp({ yes: undefined });
      const { sites, element } = await questionOf(click());
      const only = { action: "click", targetRef: refOf("Add to cart"), element } as const;
      const allow = () => broker.allowActions({ sessionId: SESSION, sites, only });
      broker.withdrawActions({ sessionId: "session-2", ...taken });
      allow();
      broker.withdrawActions({ sessionId: SESSION, ...taken });
      await look();
      assert.throws(allow, { code: "element_not_found" });
    }
  });

  test("a yes without a question is refused, and so is one to another session's question", async () => {
    const { broker, click, look, refOf } = await setUp({ yes: undefined });
    const only = { action: "click", targetRef: refOf("Add to cart"), element: ADD } as const;
    const allow = () => broker.allowActions({ sessionId: SESSION, sites: [SHOP], only });
    assert.throws(allow, { code: "element_not_found" });
    await look("session-2");
    await questionOf(click("Add to cart", { sessionId: "session-2" }));
    assert.throws(allow, { code: "element_not_found" });
    await questionOf(click());
    allow();
    await click();
  });

  test("the broker remembers the newest 100 questions", async () => {
    const nodes = Array.from({ length: 101 }, (_none, index) => ({ role: "button", name: `Order ${index}` }));
    const { broker, click, refOf } = await setUp({ page: mugs({ nodes }), yes: undefined });
    const ask = (index: number) => questionOf(click(`Order ${index}`));
    const allow = (index: number) => {
      const element = { role: "button", name: `Order ${index}` };
      const only = { action: "click", targetRef: refOf(element.name), element } as const;
      broker.allowActions({ sessionId: SESSION, sites: [SHOP], only });
    };
    for (let index = 0; index < 100; index += 1) await ask(index);
    // A question that is asked again is the newest.
    await ask(0);
    await ask(100);
    allow(0);
    allow(2);
    allow(100);
    assert.throws(() => allow(1), { code: "element_not_found" });
  });

  test("it can't name an element that the agent hasn't read", async () => {
    const { broker } = await setUp({ yes: undefined });
    const only = { action: "click", targetRef: "e999", element: ADD } as const;
    assert.throws(() => broker.allowActions({ sessionId: SESSION, sites: [SHOP], only }), {
      code: "element_not_found",
    });
  });
});

describe("what goes to a person", () => {
  test.each(["payment", "mfa", "captcha", "oauth"] as const)(
    "a page that asks for %s, also with a yes",
    async (kind) => {
      const { click, typeText, broker, shell } = await setUp({ page: asking(kind) });
      const error = await rejects(click(), "person_required");
      assert.match(error.message, /Hand the page over/);
      await rejects(typeText(), "person_required");
      assertUntouched(shell);
      assert.deepEqual(await broker.scroll({ sessionId: SESSION, partition: "auth", direction: "down" }), {
        hasMoved: true,
      });
    },
  );

  test("a payment that the page asks for only as the click runs", async () => {
    const { click, shell } = await setUp({
      page: asking("payment"),
      changeShell: (fake) => ({
        // The page doesn't ask for it yet.
        snapshotAccessibility: async (options) => ({ ...(await fake.snapshotAccessibility(options)), obstacles: [] }),
      }),
    });
    await rejects(click(), "person_required");
    assertUntouched(shell);
  });

  test.each(["auth", "public"] as const)(
    "a payment beside a sign-in, before the shell acts (%s)",
    async (partition) => {
      const obstacles = [{ kind: "login" }, { kind: "payment" }] as const;
      const { click, typeText, shell } = await setUp({
        page: mugs({ obstacles }),
        partition,
        changeShell: () => ({
          clickElement: async () => assert.fail("the shell got the click"),
          enterText: async () => assert.fail("the shell got the text"),
        }),
      });
      await rejects(click(), "person_required");
      await rejects(typeText(), "person_required");
      assertUntouched(shell);
    },
  );

  test("a plain sign-in page doesn't, so the agent can press the button", async () => {
    const { click, shell } = await setUp({ page: asking("login") });
    await click();
    assert.deepEqual(shell.clicked, ["Add to cart"]);
  });

  test.each([
    ["payment", /Open the page in the auth profile/],
    ["mfa", /Open the page in the auth profile/],
    ["captcha", /Hand the page over/],
  ] as const)("in public, a page that asks for %s tells the agent where to go", async (kind, advice) => {
    const { click, shell } = await setUp({ page: asking(kind), partition: "public" });
    assert.match((await rejects(click(), "person_required")).message, advice);
    assertUntouched(shell);
  });

  test("in public, a step that only the shell saw names both ways on", async () => {
    const { click } = await setUp({
      partition: "public",
      changeShell: () => ({ clickElement: async () => ({ isDone: false, reason: "obstacle" }) }),
    });
    const { message } = await rejects(click(), "person_required");
    assert.match(message, /human, hand the page over/);
    assert.match(message, /open the page in the auth profile/);
  });

  test("an ordinary text for a password field, in both profiles", async () => {
    for (const partition of ["auth", "public"] as const) {
      const { typeText, shell } = await setUp({ partition });
      await rejects(typeText("Password"), "password_field_refused");
      assertUntouched(shell);
    }
  });
});

describe("the element and its page", () => {
  test("an element that the agent hasn't read is refused", async () => {
    const { click, broker, shell } = await setUp();
    await rejects(click("Add to cart", { targetRef: "e999" }), "element_not_found");
    await broker.navigate({ partition: "auth", url: CART.url });
    const { nodes } = await shell.snapshotAccessibility({ partition: "auth" });
    await rejects(click("Add to cart", { targetRef: nodes[0]?.ref ?? "" }), "element_not_found");
    assertUntouched(shell);
  });

  test("an element from before the page loaded again is refused", async () => {
    const { click, broker, look, shell } = await setUp();
    await broker.navigate({ partition: "auth", url: mugs().url });
    await look();
    await rejects(click(), "element_not_found");
    assertUntouched(shell);
  });

  test("a page that loads anew must be read again, also when a shell uses its refs twice", async () => {
    const { click, broker, shell } = await setUp({
      changeShell: (fake) => ({
        snapshotAccessibility: (options) => withFixedRefs(fake, options),
        clickElement: async () => assert.fail("the shell got the click"),
      }),
    });
    await broker.navigate({ partition: "auth", url: mugs().url });
    await rejects(click(), "element_not_found");
    assertUntouched(shell);
  });

  test("a snapshot during which another page loaded doesn't count as read", async () => {
    let movesOn = false;
    const { click, look } = await setUp({
      changeShell: (fake) => ({
        snapshotAccessibility: async (options) => {
          const snapshot = await withFixedRefs(fake, options);
          if (movesOn) await fake.navigate({ partition: "auth", url: mugs().url });
          return snapshot;
        },
        clickElement: async () => assert.fail("the shell got the click"),
      }),
    });
    movesOn = true;
    await look();
    movesOn = false;
    await rejects(click(), "element_not_found");
  });

  test("a click that waits while the page loads anew doesn't count for the new page", async () => {
    const first = Promise.withResolvers<{ isDone: true }>();
    const started = Promise.withResolvers<void>();
    const reached: string[] = [];
    const { broker, click, look } = await setUp({
      changeShell: (fake) => ({
        snapshotAccessibility: (options) => withFixedRefs(fake, options),
        clickElement: async ({ expected }) => {
          reached.push(expected.name);
          started.resolve();
          return first.promise;
        },
      }),
    });
    const running = click("Check out");
    await started.promise;
    const waiting = rejects(click(), "element_not_found");
    await broker.navigate({ partition: "auth", url: mugs().url });
    await look();
    first.resolve({ isDone: true });
    await Promise.all([running, waiting]);
    assert.deepEqual(reached, ["Check out"]);
  });

  test("two elements with one ref are refused", async () => {
    const { broker, shell } = await setUp({
      changeShell: (fake) => ({
        snapshotAccessibility: async (options) => {
          const snapshot = await fake.snapshotAccessibility(options);
          return { ...snapshot, nodes: snapshot.nodes.map((node) => ({ ...node, ref: "same" })) };
        },
      }),
    });
    const action = { sessionId: SESSION, partition: "auth", targetRef: "same" } as const;
    await rejects(broker.click(action), "element_not_found");
    assertUntouched(shell);
  });

  test.each([
    ["name", { name: "Delete account" }],
    ["role", { role: "link" }],
  ])("an element with another %s than the agent read is refused, until it looks again", async (_what, change) => {
    let isChanged = false;
    const { click, look, shell } = await setUp({
      changeShell: (fake) => ({
        snapshotAccessibility: async (options) => {
          const snapshot = await fake.snapshotAccessibility(options);
          const nodes = snapshot.nodes.map((node) =>
            isChanged && node.name === "Add to cart" ? { ...node, ...change } : node,
          );
          return { ...snapshot, nodes };
        },
        clickElement: async ({ expected, ...target }) =>
          fake.clickElement({ ...target, expected: { role: "button", name: "Add to cart" } }),
      }),
    });
    isChanged = true;
    await rejects(click(), "element_changed");
    assertUntouched(shell);
    await look();
    await click();
    assert.equal(shell.clicked.length, 1);
  });

  test("a snapshot with fewer elements leaves the ones before usable", async () => {
    const { click, broker, shell } = await setUp();
    await broker.snapshotAccessibility({ sessionId: SESSION, partition: "auth", maxNodes: 1 });
    await click();
    assert.deepEqual(shell.clicked, ["Add to cart"]);
  });

  test.each([
    ["the frame", { url: `${MALL}/offers`, frames: [{ url: `${UNLISTED}/box`, nodes: NODES }] }],
    [
      "a frame around it",
      { url: `${MALL}/offers`, frames: [{ url: `${UNLISTED}/box`, frames: [{ url: `${SHOP}/mugs`, nodes: NODES }] }] },
    ],
    [
      "a frame without a site",
      { url: `${MALL}/offers`, frames: [{ url: `${SHOP}/a`, isSandboxed: true, nodes: NODES }] },
    ],
  ] satisfies [string, FakePage][])("a site off the list for %s stops a click and a text", async (_what, page) => {
    const { click, typeText, shell } = await setUp({ page, yes: { sites: [MALL, SHOP, UNLISTED] } });
    await rejects(click(), "egress_host_blocked");
    await rejects(typeText(), "egress_host_blocked");
    assertUntouched(shell);
  });

  test("a page without a site of its own stops every action", async () => {
    const { click, broker, shell } = await setUp({ page: mugs({ isSandboxed: true }) });
    await rejects(click(), "egress_host_blocked");
    await rejects(broker.scroll({ sessionId: SESSION, partition: "auth", direction: "down" }), "egress_host_blocked");
    assertUntouched(shell);
  });

  test("an element that is covered, or that takes no text, is refused", async () => {
    const { click, typeText, shell } = await setUp({ page: mugs({ unusable: { "Add to cart": "covered" } }) });
    await rejects(click(), "element_not_usable");
    await rejects(typeText("Check out"), "element_not_usable");
    assertUntouched(shell);
  });

  test("a page that moves to another site during the click is refused", async () => {
    const page = mugs({ movesTo: `${MALL}/mugs`, movesDuringCall: true });
    const { click, shell } = await setUp({ page, others: [mugs({ url: `${MALL}/mugs` })] });
    await rejects(click(), "element_not_found");
    assertUntouched(shell);
  });

  test("a site that changed as the shell acted reads as a changed element", async () => {
    const { click } = await setUp({
      changeShell: () => ({ clickElement: async () => ({ isDone: false, reason: "site_changed" }) }),
    });
    await rejects(click(), "element_changed");
  });
});

describe("a tick box, a radio button or a switch", () => {
  const BOX = "Gift wrap";
  const boxes = (role = "checkbox", page: Partial<FakePage> = {}): FakePage =>
    mugs({
      nodes: [
        { role, name: BOX, value: "false" },
        { role: "textbox", name: "Search", value: "" },
      ],
      ...page,
    });
  const TICKED = { elements: { [BOX]: { value: "true" } } };
  const stateOf = async (shell: FakeShell, partition: BrowserPartition = "auth") =>
    (await shell.snapshotAccessibility({ partition })).nodes.find(({ name }) => name === BOX)?.value;

  test.each([
    ["checkbox", "auth"],
    ["checkbox", "public"],
    ["radio", "auth"],
    ["switch", "auth"],
  ] as const)("a %s that the page has ticked since is left alone (%s)", async (role, partition) => {
    const { click, look, shell } = await setUp({ page: boxes(role), partition });
    shell.changePage(partition, TICKED);
    await rejects(click(BOX), "element_changed");
    assertUntouched(shell);
    assert.equal(await stateOf(shell, partition), "true");
    await look();
    await click(BOX);
    assert.deepEqual(shell.clicked, [BOX]);
  });

  test("one that the page ticks as the click runs is left alone by the shell", async () => {
    const { click, shell } = await setUp({ page: boxes("checkbox", { changesDuringCall: TICKED }) });
    await rejects(click(BOX), "element_changed");
    assertUntouched(shell);
    assert.equal(await stateOf(shell), "true");
  });

  test("a second click needs a new look, because the first one has changed the state", async () => {
    const { click, look, shell } = await setUp({ page: boxes() });
    await click(BOX);
    await rejects(click(BOX), "element_changed");
    assert.equal(await stateOf(shell), "true");
    await look();
    await click(BOX);
    assert.equal(await stateOf(shell), "false");
  });

  test("a state that only another session has read doesn't count", async () => {
    const { broker, click, look, shell, refOf } = await setUp({ page: boxes() });
    broker.allowActions({ sessionId: "session-2", sites: [SHOP] });
    shell.changePage("auth", TICKED);
    await look("session-2");
    await rejects(click(BOX), "element_changed");
    await broker.click({ sessionId: "session-2", partition: "auth", targetRef: refOf(BOX) });
    assert.deepEqual(shell.clicked, [BOX]);
  });

  test("a yes for one step doesn't cover the click once the state is another", async () => {
    const { broker, click, look, shell, refOf } = await setUp({ page: boxes(), yes: undefined });
    const { element } = await questionOf(click(BOX));
    const only = { action: "click", targetRef: refOf(BOX), element } as const;
    broker.allowActions({ sessionId: SESSION, sites: [SHOP], only });
    shell.changePage("auth", TICKED);
    await look();
    await rejects(click(BOX), "approval_required");
    shell.changePage("auth", { elements: { [BOX]: { value: "false" } } });
    await look();
    await click(BOX);
    assert.equal(await stateOf(shell), "true");
  });

  test.each(["checkbox", "radio", "switch"])(
    "a %s whose state was hidden after a handoff is left alone",
    async (role) => {
      const { broker, click, typeText, look, shell, refOf } = await setUp({
        page: boxes(role, { obstacles: [{ kind: "login" }] }),
      });
      await broker.handOver({ partition: "auth", handoffId: "handoff-1" });
      shell.changePage("auth", TICKED);
      await broker.onHandoffEnd({ handoffId: "handoff-1", ending: "confirmed" });
      const box = (await look()).nodes.find(({ name }) => name === BOX);
      assert.deepEqual(box, { ref: refOf(BOX), role, name: BOX });
      assert.match(
        (await rejects(click(BOX), "element_not_usable")).message,
        /aren't shown the states of boxes on this page until it loads anew.*page again, or hand it/,
      );
      assertUntouched(shell);
      await broker.scroll({ sessionId: SESSION, partition: "auth", targetRef: refOf(BOX) });
      await typeText();
      assert.equal(await stateOf(shell), "true");
      await broker.navigate({ partition: "auth", url: mugs().url });
      const targetRef = (await look()).nodes.find(({ name }) => name === BOX)?.ref ?? "";
      await click(BOX, { targetRef });
      assert.deepEqual(shell.clicked, [BOX]);
    },
  );

  test("one without a state from the shell is left alone, and nobody is asked", async () => {
    const page = mugs({ nodes: [{ role: "checkbox", name: BOX }] });
    const { click, shell } = await setUp({ page, yes: undefined });
    const { message } = await rejects(click(BOX), "element_not_usable");
    assert.match(message, /The browser doesn't say whether this box is ticked/);
    assert.doesNotMatch(message, /loads anew/);
    assertUntouched(shell);
  });

  test("one on a page from before the broker is left alone, unless the app says that the window was empty", async () => {
    for (const startsWithEmptyWindow of [false, true]) {
      const shell = fakeShell({ pages: [boxes()] });
      await shell.navigate({ partition: "auth", url: mugs().url });
      const sites = { public: [], auth: ["shop.example"] };
      const broker = createBrowserBroker({ shell, sites, secrets: () => [], startsWithEmptyWindow });
      broker.allowActions({ sessionId: SESSION, sites: [SHOP] });
      const { nodes } = await broker.snapshotAccessibility({ sessionId: SESSION, partition: "auth" });
      const targetRef = nodes.find(({ name }) => name === BOX)?.ref ?? "";
      const clicked = broker.click({ sessionId: SESSION, partition: "auth", targetRef });
      if (startsWithEmptyWindow) await clicked;
      else assert.match((await rejects(clicked, "element_not_usable")).message, /on this page until it loads anew/);
    }
  });

  test("the agent can scroll to one whose state has changed", async () => {
    const { broker, shell, refOf } = await setUp({ page: boxes() });
    shell.changePage("auth", TICKED);
    await broker.scroll({ sessionId: SESSION, partition: "auth", targetRef: refOf(BOX) });
  });

  test("what a text field holds is no state, so the agent can type over a new text", async () => {
    const { broker, typeText, click, shell, refOf } = await setUp({ page: boxes(), yes: undefined });
    const { element } = await questionOf(typeText());
    const only = { action: "typeText", targetRef: refOf("Search"), text: TEXT, element } as const;
    broker.allowActions({ sessionId: SESSION, sites: [SHOP], only });
    shell.changePage("auth", { elements: { Search: { value: "red mug" } } });
    await typeText();
    assert.deepEqual(shell.typed, [{ field: "Search", text: TEXT }]);
    broker.allowActions({ sessionId: SESSION, sites: [SHOP] });
    await click("Search");
  });
});

describe("a handoff", () => {
  test("while one waits, every action is refused", async () => {
    const { click, typeText, broker, shell } = await setUp({ page: asking("login") });
    await broker.handOver({ partition: "auth", handoffId: "handoff-1" });
    await rejects(click(), "profile_handed_over");
    await rejects(typeText(), "profile_handed_over");
    await rejects(broker.scroll({ sessionId: SESSION, partition: "auth", direction: "down" }), "profile_handed_over");
    assertUntouched(shell);
  });

  test("a click that runs as a person takes over fails, and says that nobody knows", async () => {
    const { changeShell, started, finish } = slowClick();
    const { click, broker } = await setUp({ page: asking("login"), changeShell });
    const clicked = rejects(click(), "profile_handed_over");
    await started;
    await broker.handOver({ partition: "auth", handoffId: "handoff-1" });
    finish();
    assert.match((await clicked).message, /Nobody knows whether the action was done/);
  });

  test("an action whose look still runs as a person takes over fails, and claims no doubt", async () => {
    const started = Promise.withResolvers<void>();
    let hangs = false;
    const { click, broker, shell } = await setUp({
      page: asking("login"),
      changeShell: (fake) => ({
        snapshotAccessibility: (options) => {
          if (!hangs) return fake.snapshotAccessibility(options);
          hangs = false;
          started.resolve();
          return new Promise(() => {});
        },
      }),
    });
    for (const act of [
      () => click(),
      () => broker.scroll({ sessionId: SESSION, partition: "auth", direction: "down" }),
    ]) {
      hangs = true;
      const ended = rejects(act(), "profile_handed_over");
      await started.promise;
      await flush();
      await broker.handOver({ partition: "auth", handoffId: "handoff-1" });
      assert.doesNotMatch((await ended).message, /Nobody knows/);
      await broker.onHandoffEnd({ handoffId: "handoff-1", ending: "confirmed" });
    }
    assertUntouched(shell);
  });

  test("on a cancelled page, every action is refused", async () => {
    let lookCount = 0;
    const { click, typeText, broker, shell } = await setUp({
      page: asking("login"),
      changeShell: (fake) => ({
        snapshotAccessibility: (options) => {
          lookCount += 1;
          return fake.snapshotAccessibility(options);
        },
      }),
    });
    await broker.handOver({ partition: "auth", handoffId: "handoff-1" });
    await broker.onHandoffEnd({ handoffId: "handoff-1", ending: "cancelled" });
    lookCount = 0;
    await rejects(click(), "handoff_cancelled");
    await rejects(typeText(), "handoff_cancelled");
    await rejects(broker.scroll({ sessionId: SESSION, partition: "auth", direction: "down" }), "handoff_cancelled");
    assertUntouched(shell);
    assert.equal(lookCount, 0);
  });

  test("a cancelled page that comes back during the look stops the action", async () => {
    let goesBack = false;
    const { broker, shell } = await setUp({
      page: asking("login"),
      changeShell: (fake) => ({
        snapshotAccessibility: (options) => {
          if (goesBack) fake.goBack("auth");
          return fake.snapshotAccessibility(options);
        },
      }),
    });
    await broker.handOver({ partition: "auth", handoffId: "handoff-1" });
    await broker.onHandoffEnd({ handoffId: "handoff-1", ending: "cancelled" });
    await broker.navigate({ partition: "auth", url: CART.url });
    goesBack = true;
    await rejects(broker.scroll({ sessionId: SESSION, partition: "auth", direction: "down" }), "handoff_cancelled");
    assert.equal(shell.scrollPosition("auth"), 0);
  });

  test("after a cancel, a click on an older readable page opens nothing for reading", async () => {
    const login: FakePage = { url: `${SHOP}/sign-in`, obstacles: [{ kind: "login" }] };
    const page = mugs({ onClick: { "Add to cart": { opens: CART.url } } });
    const { broker, look, shell } = await setUp({ page, others: [login] });
    await broker.navigate({ partition: "auth", url: login.url });
    await broker.handOver({ partition: "auth", handoffId: "handoff-1" });
    await broker.onHandoffEnd({ handoffId: "handoff-1", ending: "cancelled" });
    shell.goBack("auth");
    const button = (await look()).nodes.find(({ name }) => name === "Add to cart");
    const action = { sessionId: SESSION, partition: "auth", targetRef: button?.ref ?? "" } as const;
    assert.deepEqual(await broker.click(action), { hasNewPage: true });
    await rejects(look(), "handoff_cancelled");
    await broker.navigate({ partition: "auth", url: CART.url });
    assert.equal((await look()).url, CART.url);
  });
});

describe("scroll()", () => {
  test("a page off the list that only the look finds stops it", async () => {
    let url = mugs().url;
    const { broker } = await setUp({
      changeShell: (fake) => ({
        // This shell never reports that the page is another one.
        snapshotAccessibility: async (options) => ({ ...(await fake.snapshotAccessibility(options)), url }),
        scrollPage: async () => assert.fail("the shell got the scroll"),
      }),
    });
    url = `${UNLISTED}/mugs`;
    await rejects(broker.scroll({ sessionId: SESSION, partition: "auth", direction: "down" }), "egress_host_blocked");
  });

  test("one by the window that runs as a person takes over fails, and says that nobody knows", async () => {
    const started = Promise.withResolvers<void>();
    const { broker } = await setUp({
      page: asking("login"),
      changeShell: () => ({
        scrollPage: () => {
          started.resolve();
          return new Promise(() => {});
        },
      }),
    });
    const scroll = broker.scroll({ sessionId: SESSION, partition: "auth", direction: "down" });
    const scrolled = rejects(scroll, "profile_handed_over");
    await started.promise;
    await broker.handOver({ partition: "auth", handoffId: "handoff-1" });
    assert.match((await scrolled).message, /Nobody knows whether the action was done/);
  });

  test("it needs no yes, by the window or to an element", async () => {
    const { broker, refOf, shell } = await setUp({ page: mugs({ heightInWindows: 3 }), yes: undefined });
    assert.deepEqual(await broker.scroll({ sessionId: SESSION, partition: "auth", direction: "down" }), {
      hasMoved: true,
    });
    assert.deepEqual(await broker.scroll({ sessionId: SESSION, partition: "auth", direction: "up" }), {
      hasMoved: true,
    });
    assert.deepEqual(await broker.scroll({ sessionId: SESSION, partition: "auth", direction: "up" }), {
      hasMoved: false,
    });
    assert.deepEqual(await broker.scroll({ sessionId: SESSION, partition: "auth", targetRef: refOf("Check out") }), {
      hasMoved: true,
    });
    assert.equal(shell.scrollPosition("auth"), 2);
  });

  test("it goes to an element on a payment page, and to one in a frame off the list", async () => {
    const payment = await setUp({ page: asking("payment") });
    const toButton = { sessionId: SESSION, partition: "auth", targetRef: payment.refOf("Check out") } as const;
    assert.deepEqual(await payment.broker.scroll(toButton), { hasMoved: true });
    const frames = [{ url: `${UNLISTED}/box`, nodes: NODES }];
    const framed = await setUp({ page: { url: `${MALL}/offers`, frames } });
    await framed.broker.scroll({ sessionId: SESSION, partition: "auth", targetRef: framed.refOf("Check out") });
  });

  test.each([
    ["auth", "a frame without a site", { url: `${UNLISTED}/box`, isSandboxed: true, nodes: NODES }],
    ["public", "a frame without a site", { url: `${UNLISTED}/box`, isSandboxed: true, nodes: NODES }],
    ["auth", "a frame without https", { url: "http://ads.example/box", nodes: NODES }],
    [
      "auth",
      "a frame inside one without https",
      { url: "http://ads.example/box", frames: [{ url: `${SHOP}/mugs`, nodes: NODES }] },
    ],
  ] as const)("in %s, it can't go to an element in %s, and says so", async (partition, _what, frame) => {
    const { broker, refOf } = await setUp({
      page: mugs({ nodes: [], frames: [frame] }),
      partition,
      changeShell: () => ({ scrollPage: async () => assert.fail("the shell got the scroll") }),
    });
    const scroll = broker.scroll({ sessionId: SESSION, partition, targetRef: refOf("Check out") });
    const { message } = await rejects(scroll, "egress_host_blocked");
    assert.match(message, /Scroll by the window/);
    assert.doesNotMatch(message, /new snapshot|ads/);
  });

  test("in public, it goes to an element in a frame without https", async () => {
    const frame = { url: "http://ads.example/box", nodes: NODES };
    const { broker, refOf } = await setUp({ page: mugs({ nodes: [], frames: [frame] }), partition: "public" });
    await broker.scroll({ sessionId: SESSION, partition: "public", targetRef: refOf("Check out") });
  });

  test("a page that changed its site as the shell scrolls is refused", async () => {
    const { broker } = await setUp({
      changeShell: () => ({ scrollPage: async () => ({ isDone: false, reason: "site_changed" }) }),
    });
    await rejects(broker.scroll({ sessionId: SESSION, partition: "auth", direction: "down" }), "element_changed");
  });
});

describe("a broken call", () => {
  test.each([
    ["a click without a session", "click", { sessionId: "" }],
    ["a text that is no text", "typeText", { text: 4711 }],
    ["an Enter that is neither true nor false", "typeText", { pressEnter: "false" }],
    ["a scroll without a session", "scroll", { sessionId: undefined }],
    ["a scroll without a direction or an element", "scroll", { targetRef: undefined }],
    ["a scroll with both", "scroll", { direction: "down" }],
    ["a scroll to the side", "scroll", { targetRef: undefined, direction: "left" }],
  ] as const)("%s is refused", async (_what, method, change) => {
    const { broker, refOf, shell } = await setUp();
    const base = { sessionId: SESSION, partition: "auth", targetRef: refOf("Search") };
    const action = method === "scroll" ? base : { ...base, text: TEXT };
    const call = broker[method] as (action: unknown) => Promise<unknown>;
    await rejects(call({ ...action, ...change }), "invalid_action");
    assertUntouched(shell);
  });

  test("a snapshot without a session is refused", async () => {
    const { broker } = await setUp();
    await rejects(broker.snapshotAccessibility({ sessionId: "", partition: "auth" }), "invalid_action");
  });

  test("an unknown profile is refused", async () => {
    const { click } = await setUp();
    await rejects(click("Search", { partition: "other" as BrowserPartition }), "egress_host_blocked");
  });
});

describe("a shell that fails", () => {
  test.each([
    ["nothing", undefined],
    ["no word on whether it was done", {}],
    ["an unknown reason", { isDone: false, reason: "tired" }],
    ["an unknown effect", { isDone: true, prevented: ["explosion"] }],
    ["a failed load that is neither true nor false", { isDone: true, hasLoadFailed: "yes" }],
  ])("an answer with %s fails the click", async (_what, answer) => {
    const { click } = await setUp({ changeShell: () => ({ clickElement: async () => answer as never }) });
    await rejects(click(), "shell_failed");
  });

  test("a text needs holdsText in its answer, and a scroll hasMoved", async () => {
    const isDone = async () => ({ isDone: true }) as never;
    const { typeText, broker } = await setUp({ changeShell: () => ({ enterText: isDone, scrollPage: isDone }) });
    await rejects(typeText(), "shell_failed");
    await rejects(broker.scroll({ sessionId: SESSION, partition: "auth", direction: "down" }), "shell_failed");
  });

  test("a text with an unknown reason against Enter fails", async () => {
    const answer = async () => ({ isDone: true, holdsText: true, enterRefused: "tired" }) as never;
    const { typeText } = await setUp({ changeShell: () => ({ enterText: answer }) });
    await rejects(typeText(), "shell_failed");
  });

  test("its error reaches only the app", async () => {
    const cause = new Error("the button of ada@example.com broke");
    const { click } = await setUp({ changeShell: () => ({ clickElement: () => Promise.reject(cause) }) });
    const error = await rejects(click(), "shell_failed");
    assert.equal(error.cause, cause);
    assert.doesNotMatch(error.message, /ada/);
  });

  test("a click that hangs fails after the limit, and nobody knows whether it was done", async () => {
    const { click } = await setUp({
      options: { shellStepTimeoutMs: 1_000 },
      changeShell: () => ({ clickElement: () => new Promise(() => {}) }),
    });
    vi.useFakeTimers();
    const clicked = rejects(click(), "shell_failed");
    await vi.advanceTimersByTimeAsync(1_000);
    assert.match((await clicked).message, /Nobody knows whether the action was done/);
  });

  test.each([
    ["rejects", "shell_failed", () => Promise.reject(new Error("the tab crashed"))],
    ["finds no readable page", "snapshot_not_cleaned", async () => ({ nodes: "none" })],
  ] as const)("a look that %s says that nothing was done", async (_what, code, answer) => {
    let isBroken = false;
    const { broker, click, typeText, shell } = await setUp({
      changeShell: (fake) => ({
        snapshotAccessibility: (options) => (isBroken ? (answer() as never) : fake.snapshotAccessibility(options)),
      }),
    });
    isBroken = true;
    const scroll = () => broker.scroll({ sessionId: SESSION, partition: "auth", direction: "down" });
    for (const act of [click, typeText, scroll]) {
      const error = await rejects(act(), code);
      assert.match(error.message, /Nothing was done/);
      assert.doesNotMatch(error.message, /part of what was asked/);
      assert.ok(error.cause);
    }
    assertUntouched(shell);
  });

  test("a look that hangs fails after the limit, and nothing was done", async () => {
    let hangs = false;
    const { click, shell } = await setUp({
      options: { shellStepTimeoutMs: 1_000 },
      changeShell: (fake) => ({
        snapshotAccessibility: (options) => (hangs ? new Promise(() => {}) : fake.snapshotAccessibility(options)),
      }),
    });
    hangs = true;
    vi.useFakeTimers();
    const clicked = rejects(click(), "shell_failed");
    await vi.advanceTimersByTimeAsync(1_000);
    assert.match((await clicked).message, /Nothing was done/);
    assertUntouched(shell);
  });
});

describe("the order of actions", () => {
  test("a second action waits for the first, and for its yes", async () => {
    const { changeShell, started, finish } = slowClick();
    const { click, typeText, broker, shell } = await setUp({ changeShell });
    const first = click();
    await started;
    const second = rejects(typeText(), "approval_required");
    await flush();
    assert.deepEqual(shell.typed, []);
    broker.withdrawActions({ sessionId: SESSION, sites: [SHOP] });
    finish();
    await first;
    await second;
    assertTypedNothing(shell);
  });

  test("a password waits for a click in its profile, and a click in public doesn't", async () => {
    const { changeShell, started, finish } = slowClick();
    const passwords = memorySecretStore({ shop: { site: SHOP, password: "made-up-password" } });
    const { click, broker, refOf, shell } = await setUp({ changeShell, options: { passwords } });
    const first = click();
    await started;
    const filled = broker.fillPassword({ partition: "auth", targetRef: refOf("Password"), handle: "shop" });
    await broker.navigate({ partition: "public", url: mugs().url });
    await broker.scroll({ sessionId: SESSION, partition: "public", direction: "down" });
    await flush();
    assertTypedNothing(shell);
    finish();
    await Promise.all([first, filled]);
    assert.deepEqual(shell.typed, [{ field: "Password", text: "made-up-password" }]);
  });

  test("a stopped click rejects with its signal's reason, and holds up nothing", async () => {
    const { changeShell, started } = slowClick();
    const { click, typeText, shell } = await setUp({ changeShell });
    const controller = new AbortController();
    const reason = new Error("stopped");
    const first = click("Add to cart", { signal: controller.signal });
    await started;
    controller.abort(reason);
    await assert.rejects(first, (error) => error === reason);
    await typeText();
    assert.deepEqual(shell.typed, [{ field: "Search", text: TEXT }]);
  });
});

function assertTypedNothing(shell: FakeShell) {
  assert.deepEqual(shell.typed, []);
}

describe("the limit of 10,000 elements for each session", () => {
  /** A broker whose shell shows this many buttons, from a number on. The agent has read the first ones. */
  async function setUpMany(count: number) {
    let shown = { start: 0, count };
    const { broker } = await setUp({
      changeShell: () => ({
        snapshotAccessibility: async () => ({
          url: mugs().url,
          nodes: Array.from({ length: shown.count }, (_none, index) => ({
            ref: `n${shown.start + index}`,
            role: "button",
            name: "Add to cart",
          })),
          isTruncated: false,
          obstacles: [],
        }),
        clickElement: async () => ({ isDone: true }),
      }),
    });
    const read = (start: number, readCount: number) => {
      shown = { start, count: readCount };
      return broker.snapshotAccessibility({ sessionId: SESSION, partition: "auth" });
    };
    /** Clicks on a page that shows every button. */
    const click = (index: number) => {
      shown = { start: 0, count: 30_000 };
      return broker.click({ sessionId: SESSION, partition: "auth", targetRef: `n${index}` });
    };
    return { read, click };
  }

  test("of a longer snapshot, the first ones count, and the agent reads that it was longer", async () => {
    const { read, click } = await setUpMany(1);
    assert.equal((await read(0, 10_000)).isPartlyRemembered, undefined);
    const long = await read(0, 10_001);
    assert.equal(long.isPartlyRemembered, true);
    assert.equal(long.nodes.length, 10_001);
    await click(9_999);
    const { message } = await rejects(click(10_000), "element_not_found");
    assert.equal(
      message,
      "This element is after the first 10,000, so you can't act on it. Hand the page over or open another one.",
    );
  });

  test("the elements that were read longest ago are forgotten first", async () => {
    const { read, click } = await setUpMany(6_000);
    await read(6_000, 6_000);
    assert.match((await rejects(click(1_999), "element_not_found")).message, /Take a new snapshot/);
    await click(2_000);
    await click(11_999);
  });

  test("an element that is read twice counts once, and as read now", async () => {
    const { read, click } = await setUpMany(8_000);
    await read(0, 3_000);
    await click(7_999);
    await read(10_000, 5_000);
    await click(2_999);
    await click(14_999);
    await rejects(click(5_999), "element_not_found");
    await click(6_000);
  });
});
