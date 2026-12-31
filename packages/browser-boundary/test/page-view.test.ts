// What the agent may read of a page while the pages change: which reports open a page to it, in every order, and what
// happens once there are more addresses than anybody remembers.
import assert from "node:assert/strict";
import type { PageChange } from "@buildanagent/browser-boundary";
import { describe, test } from "vitest";
import { MAX_REMEMBERED_ADDRESSES, PageViews } from "../src/page-view.js";

const SHOP = "https://shop.example";
const PAY = `${SHOP}/pay`;

/** Views of a page that was open before, and that the agent may read whole since it loaded again. */
function viewsAt(url: string): PageViews {
  const views = new PageViews({ startsWithEmptyWindow: false });
  views.learnAddress(url);
  views.note(url, "loaded");
  return views;
}

/** A person takes the page over, and the handoff ends so that the agent may read `left` of it. */
function handOff(views: PageViews, left: "none" | "withoutFields") {
  views.beginHandoff();
  views.endHandoff(left === "none" ? "cancelled" : "unknown");
}

const { signal: neverStops } = new AbortController();

/** Opens a page for the agent, as a call that succeeds does. */
const agentOpens = (views: PageViews, url: string) =>
  views.whileOpening(neverStops, async () => views.note(url, "loaded"));

const comeBack = (views: PageViews, url: string) => {
  views.note(url, "brought_back");
  return views.current;
};

const rewriteAddress = (views: PageViews, count: number) => {
  for (let index = 0; index < count; index += 1) views.note(`${SHOP}/scroll/${index}`, "address_changed");
};

describe("reports that come while a call of the agent's opens a page", () => {
  const CART = `${SHOP}/cart`;

  interface Report {
    readonly name: string;
    readonly url: string;
    readonly change: PageChange | undefined;
  }

  const OTHERS: readonly Report[] = [
    { name: "the person's page loads itself again", url: PAY, change: "loaded" },
    { name: "another page loads", url: `${SHOP}/other`, change: "loaded" },
    { name: "the person's page comes back", url: PAY, change: "brought_back" },
    { name: "a page changes its address", url: `${SHOP}/new`, change: "address_changed" },
    { name: "a page takes the address of the agent's", url: CART, change: "address_changed" },
    { name: "a report says nothing", url: PAY, change: undefined },
  ];

  /** Every order of up to `count` reports. */
  function orders(count: number): readonly (readonly Report[])[] {
    if (count === 0) return [[]];
    const shorter = orders(count - 1);
    const longest = shorter.filter(({ length }) => length === count - 1);
    return [...shorter, ...longest.flatMap((order) => OTHERS.map((report) => [...order, report]))];
  }

  /** Whether the page that the call loaded is still shown after `later`. Only a new address leaves it there. */
  const isStillShown = (later: readonly Report[]) => later.every(({ change }) => change === "address_changed");

  /** Runs a call that loads the cart between the other reports, and returns what the agent may read then. */
  async function viewAfterCall(
    left: "none" | "withoutFields",
    isDrawer: boolean,
    before: readonly Report[],
    after: readonly Report[],
  ) {
    const views = viewsAt(PAY);
    handOff(views, left);
    const own: Report = { name: "the agent's page loads", url: CART, change: "loaded" };
    const open = async () => {
      for (const { url, change } of [...before, own, ...after]) views.note(url, change);
      return CART;
    };
    await (isDrawer ? views.whileOpening(neverStops, open) : views.whileOpening(neverStops, open, (url) => url));
    return views.current;
  }

  const cases = orders(2).flatMap((before) => orders(2).map((after) => ({ before, after })));
  const nameOf = ({ before, after }: (typeof cases)[number]) =>
    [...before.map(({ name }) => name), "the agent's page loads", ...after.map(({ name }) => name)].join(", then ");

  test.each([true, false])(
    "a cancelled profile opens only for the page that the call loaded (drawer: %s)",
    async (isDrawer) => {
      for (const order of cases) {
        const view = await viewAfterCall("none", isDrawer, order.before, order.after);
        if (!isStillShown(order.after)) assert.equal(view, "none", nameOf(order));
      }
    },
  );

  test.each([true, false])("fields show only on a page that has loaded anew (drawer: %s)", async (isDrawer) => {
    for (const order of cases) {
      const view = await viewAfterCall("withoutFields", isDrawer, order.before, order.after);
      const lastPage = order.after.findLast(({ change }) => change !== "address_changed");
      const isLoaded = lastPage === undefined || lastPage.change === "loaded";
      assert.equal(view, isLoaded ? "whole" : "withoutFields", nameOf(order));
    }
  });

  test.each(["none", "withoutFields"] as const)("the page that the call loaded opens, from %s", async (left) => {
    const [reload] = OTHERS;
    const newAddress = OTHERS.filter(({ change }) => change === "address_changed");
    assert.ok(reload);
    for (const isDrawer of [true, false]) assert.equal(await viewAfterCall(left, isDrawer, [], newAddress), "whole");
    // Only navigate() says where its page is, so only it can tell two loads apart.
    assert.equal(await viewAfterCall(left, false, [reload], newAddress), "whole");
  });

  test.each(["none", "withoutFields"] as const)(
    "a page where the window asked in vain stays as it is, from %s",
    async (left) => {
      const views = viewsAt(PAY);
      handOff(views, left);
      await views.whileOpening(neverStops, async () => {
        views.note(CART, "loaded");
        views.hideFields();
      });
      assert.equal(views.current, left);
    },
  );

  test.each<[string, (views: PageViews) => void]>([
    ["no load is reported", () => {}],
    ["only another page loads", (views) => views.note(PAY, "loaded")],
    [
      "a person has cancelled its page by then",
      (views) => {
        views.note(CART, "loaded");
        handOff(views, "none");
      },
    ],
  ])("a cancelled profile stays closed after a call when %s", async (_what, happen) => {
    const views = viewsAt(CART);
    handOff(views, "none");
    views.note(CART, "loaded");
    const open = async () => {
      happen(views);
      return CART;
    };
    await views.whileOpening(neverStops, open, (url) => url);
    assert.equal(views.current, "none");
  });
});

describe("a page with several addresses that comes back", () => {
  const FIRST = `${SHOP}/f`;
  const SECOND = `${SHOP}/f/2`;

  /** Views of a window that started empty, after a page had both addresses and another one opened. */
  function viewsAfterBoth(): PageViews {
    const views = new PageViews({ startsWithEmptyWindow: true });
    views.note(FIRST, "loaded");
    views.note(SECOND, "address_changed");
    views.note(PAY, "loaded");
    return views;
  }

  test.each([
    ["none", FIRST, SECOND],
    ["none", SECOND, FIRST],
    ["withoutFields", FIRST, SECOND],
    ["withoutFields", SECOND, FIRST],
  ] as const)("a handoff that leaves %s of it at %s holds at %s too", async (left, shown, other) => {
    const views = viewsAfterBoth();
    comeBack(views, shown);
    handOff(views, left);
    await agentOpens(views, `${SHOP}/next`);
    assert.equal(comeBack(views, other), left);
    assert.equal(comeBack(views, PAY), "whole");
  });

  test("an address that it got after it had come back counts too", () => {
    const views = viewsAfterBoth();
    comeBack(views, SECOND);
    views.note(`${SHOP}/f/3`, "address_changed");
    comeBack(views, PAY);
    comeBack(views, `${SHOP}/f/3`);
    handOff(views, "none");
    assert.equal(comeBack(views, FIRST), "none");
  });

  test("two pages that shared an address both take the restriction, and a third one doesn't", () => {
    const views = viewsAfterBoth();
    views.note(FIRST, "loaded");
    views.note(`${SHOP}/f/3`, "address_changed");
    views.note(`${SHOP}/other`, "loaded");
    comeBack(views, FIRST);
    handOff(views, "none");
    assert.equal(comeBack(views, `${SHOP}/f/3`), "none");
    assert.equal(comeBack(views, SECOND), "none");
    assert.equal(comeBack(views, `${SHOP}/other`), "whole");
  });

  test("a report that says nothing can be about the same page under a new address", () => {
    const views = new PageViews({ startsWithEmptyWindow: true });
    views.note(FIRST, "loaded");
    views.note(SECOND, undefined);
    handOff(views, "none");
    assert.equal(comeBack(views, FIRST), "none");
  });

  test("a page whose first address nobody saw can be the one that comes back at any address", () => {
    const views = new PageViews({ startsWithEmptyWindow: false });
    views.note(SECOND, "address_changed");
    views.note(PAY, "loaded");
    comeBack(views, FIRST);
    handOff(views, "none");
    assert.equal(comeBack(views, SECOND), "none");
  });

  test("fields that the window's late answer hid stay hidden at its other address", () => {
    const views = viewsAfterBoth();
    comeBack(views, SECOND);
    views.hideFields();
    views.note(`${SHOP}/next`, "loaded");
    assert.equal(comeBack(views, FIRST), "withoutFields");
  });

  test("a page that gets a new address each time it comes back counts once for the limit", () => {
    const views = viewsAfterBoth();
    // Counted anew each time, its addresses would be twice the limit.
    const rounds = Math.ceil(Math.sqrt(4 * MAX_REMEMBERED_ADDRESSES));
    for (let round = 0; round < rounds; round += 1) {
      comeBack(views, SECOND);
      views.note(`${SHOP}/f/new/${round}`, "address_changed");
      views.note(`${SHOP}/next`, "loaded");
    }
    comeBack(views, PAY);
    handOff(views, "none");
    assert.equal(comeBack(views, FIRST), "whole");
  });

  test("a page with more than half of the addresses can come back and get a new one", () => {
    const views = viewsAfterBoth();
    views.note(`${SHOP}/scroll`, "loaded");
    rewriteAddress(views, MAX_REMEMBERED_ADDRESSES * 0.6);
    views.note(`${SHOP}/next`, "loaded");
    comeBack(views, `${SHOP}/scroll`);
    views.note(`${SHOP}/scroll/new`, "address_changed");
    comeBack(views, PAY);
    handOff(views, "none");
    assert.equal(comeBack(views, FIRST), "whole");
  });

  test("a cancelled page closes another one only at the address that they share", () => {
    const views = viewsAfterBoth();
    views.note(FIRST, "loaded");
    handOff(views, "none");
    views.note(`${SHOP}/next`, "loaded");
    assert.equal(comeBack(views, FIRST), "none");
    assert.equal(comeBack(views, SECOND), "whole");
  });

  test.each([
    ["one page with too many", 1, MAX_REMEMBERED_ADDRESSES + 1],
    ["too many pages", MAX_REMEMBERED_ADDRESSES / 2, 2],
  ])("above the limit, a restriction holds for every page that comes back, after %s", (_what, pages, addresses) => {
    const views = viewsAfterBoth();
    for (let page = 0; page < pages; page += 1) {
      views.note(`${SHOP}/${page}`, "loaded");
      for (let index = 1; index < addresses; index += 1) views.note(`${SHOP}/${page}/${index}`, "address_changed");
    }
    views.note(`${SHOP}/next`, "loaded");
    assert.equal(comeBack(views, SECOND), "whole");
    handOff(views, "none");
    assert.equal(comeBack(views, FIRST), "none");
    assert.equal(comeBack(views, PAY), "none");
  });

  test("the same page opened many times stays within the limit", () => {
    const views = viewsAfterBoth();
    for (let count = 0; count < MAX_REMEMBERED_ADDRESSES; count += 1) {
      views.note(FIRST, "loaded");
      views.note(SECOND, "address_changed");
    }
    comeBack(views, PAY);
    handOff(views, "none");
    assert.equal(comeBack(views, FIRST), "whole");
  });
});

describe("an address that nobody remembers any more", () => {
  test("one page with too many addresses keeps no more than the limit", () => {
    const views = viewsAt(`${SHOP}/scroll`);
    rewriteAddress(views, MAX_REMEMBERED_ADDRESSES + 10);
    assert.equal(views.current, "whole");
    views.note(`${SHOP}/next`, "loaded");
    assert.ok(views.rememberedCount <= MAX_REMEMBERED_ADDRESSES, `${views.rememberedCount}`);
    assert.equal(comeBack(views, `${SHOP}/scroll`), "withoutFields");
  });

  test("many pages keep no more than the limit, and a cancelled one stays closed", async () => {
    const views = viewsAt(PAY);
    handOff(views, "none");
    for (let index = 0; index < MAX_REMEMBERED_ADDRESSES + 10; index += 1) await agentOpens(views, `${SHOP}/${index}`);
    assert.ok(views.rememberedCount <= MAX_REMEMBERED_ADDRESSES, `${views.rememberedCount}`);
    assert.equal(comeBack(views, PAY), "none");
  });

  test("it is closed once a cancelled page had too many addresses", async () => {
    const views = viewsAt(PAY);
    handOff(views, "none");
    rewriteAddress(views, MAX_REMEMBERED_ADDRESSES + 10);
    await agentOpens(views, `${SHOP}/next`);
    assert.ok(views.rememberedCount <= MAX_REMEMBERED_ADDRESSES, `${views.rememberedCount}`);
    assert.equal(comeBack(views, PAY), "none");
  });

  test("it is closed once there are too many cancelled pages", async () => {
    const views = viewsAt(PAY);
    for (let index = 0; index < MAX_REMEMBERED_ADDRESSES + 10; index += 1) {
      handOff(views, "none");
      await agentOpens(views, `${SHOP}/${index}`);
    }
    assert.ok(views.rememberedCount <= MAX_REMEMBERED_ADDRESSES, `${views.rememberedCount}`);
    assert.equal(comeBack(views, PAY), "none");
  });

  test("it shows everything in a window that started empty, until a page with hidden fields is forgotten", async () => {
    const views = new PageViews({ startsWithEmptyWindow: true });
    views.note(PAY, "loaded");
    views.note(`${SHOP}/cart`, "loaded");
    assert.equal(comeBack(views, PAY), "whole");
    handOff(views, "withoutFields");
    rewriteAddress(views, MAX_REMEMBERED_ADDRESSES + 10);
    await agentOpens(views, `${SHOP}/next`);
    assert.equal(comeBack(views, `${SHOP}/never-seen`), "withoutFields");
    assert.ok(views.rememberedCount <= MAX_REMEMBERED_ADDRESSES, `${views.rememberedCount}`);
  });

  test("it is closed once a cancelled handoff had shown too many pages", async () => {
    const views = viewsAt(PAY);
    views.beginHandoff();
    for (let index = 0; index < MAX_REMEMBERED_ADDRESSES + 10; index += 1) views.note(`${SHOP}/${index}`, "loaded");
    // The shown page has the address of one before it, so it adds none that could go over the limit.
    views.note(`${SHOP}/${MAX_REMEMBERED_ADDRESSES}`, "loaded");
    views.endHandoff("cancelled");
    assert.equal(comeBack(views, PAY), "none");
  });

  test("a call of the agent's ends a cancel for the pages that a person loads after it too", async () => {
    const views = viewsAt(PAY);
    handOff(views, "none");
    await agentOpens(views, `${SHOP}/cart`);
    views.note(`${SHOP}/next`, "loaded");
    assert.equal(views.current, "whole");
  });

  test("a handoff that comes to nothing leaves a page closed that it left and came back to", () => {
    const views = viewsAt(`${SHOP}/cart`);
    views.note(PAY, "loaded");
    handOff(views, "none");
    comeBack(views, `${SHOP}/cart`);
    views.beginHandoff();
    // After a cancel, this page is closed from the start, because the agent didn't open it.
    views.note(`${SHOP}/new`, "loaded");
    views.note(`${SHOP}/next`, "loaded");
    comeBack(views, `${SHOP}/new`);
    views.endHandoff("not_asked");
    assert.equal(views.current, "none");
  });

  test("a handoff that is restored twice still closes the pages that it showed first", () => {
    const views = viewsAt(PAY);
    views.beginHandoff();
    views.note(`${SHOP}/next`, "loaded");
    views.beginHandoff();
    views.endHandoff("cancelled");
    assert.equal(comeBack(views, PAY), "none");
  });

  test("a report that says nothing opens no page after a cancel", () => {
    const views = viewsAt(`${SHOP}/cart`);
    views.note(PAY, "loaded");
    handOff(views, "none");
    assert.equal(comeBack(views, `${SHOP}/cart`), "withoutFields");
    views.note(`${SHOP}/new`, undefined);
    assert.equal(views.current, "none");
  });

  test("a page without a readable address doesn't open the others", () => {
    const views = viewsAt(`${SHOP}/a`);
    views.note("no address", "loaded");
    views.note(`${SHOP}/b`, "loaded");
    assert.equal(comeBack(views, `${SHOP}/never-seen`), "withoutFields");
  });
});
