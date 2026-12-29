// What the agent may read of a page while the pages change: which reports open a page to it, in every order, and what
// happens once there are more addresses than anybody remembers.
import assert from "node:assert/strict";
import type { PageChange } from "@buildanagent/browser-boundary";
import { describe, test } from "vitest";
import { type AgentView, MAX_REMEMBERED_ADDRESSES, PageViews } from "../src/page-view.js";

const SHOP = "https://shop.example";
const PAY = `${SHOP}/pay`;
const NOBODY = { isHandedOver: false };

/** Views of a page that was open before, and that the agent may read whole since it loaded again. */
function viewsAt(url: string): PageViews {
  const views = new PageViews();
  views.learnAddress(url);
  views.note(url, "loaded", NOBODY);
  return views;
}

const { signal: neverStops } = new AbortController();

/** Opens a page for the agent, as a call that succeeds does. */
const agentOpens = (views: PageViews, url: string) =>
  views.whileOpening(neverStops, async () => views.note(url, "loaded", NOBODY));

const comeBack = (views: PageViews, url: string) => {
  views.note(url, "brought_back", NOBODY);
  return views.current;
};

const rewriteAddress = (views: PageViews, count: number) => {
  for (let index = 0; index < count; index += 1) views.note(`${SHOP}/scroll/${index}`, "address_changed", NOBODY);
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
    left: AgentView,
    isDrawer: boolean,
    before: readonly Report[],
    after: readonly Report[],
  ) {
    const views = viewsAt(PAY);
    views.endHandoff(left);
    const own: Report = { name: "the agent's page loads", url: CART, change: "loaded" };
    const open = async () => {
      for (const { url, change } of [...before, own, ...after]) views.note(url, change, NOBODY);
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
      views.endHandoff(left);
      await views.whileOpening(neverStops, async () => {
        views.note(CART, "loaded", NOBODY);
        views.hideFields();
      });
      assert.equal(views.current, left);
    },
  );

  test.each<[string, (views: PageViews) => void]>([
    ["no load is reported", () => {}],
    ["only another page loads", (views) => views.note(PAY, "loaded", NOBODY)],
    [
      "a person has cancelled its page by then",
      (views) => {
        views.note(CART, "loaded", NOBODY);
        views.endHandoff("none");
      },
    ],
  ])("a cancelled profile stays closed after a call when %s", async (_what, happen) => {
    const views = viewsAt(CART);
    views.endHandoff("none");
    views.note(CART, "loaded", NOBODY);
    const open = async () => {
      happen(views);
      return CART;
    };
    await views.whileOpening(neverStops, open, (url) => url);
    assert.equal(views.current, "none");
  });
});

describe("an address that nobody remembers any more", () => {
  test("one page with too many addresses keeps no more than the limit", () => {
    const views = viewsAt(`${SHOP}/scroll`);
    rewriteAddress(views, MAX_REMEMBERED_ADDRESSES + 10);
    assert.equal(views.current, "whole");
    views.note(`${SHOP}/next`, "loaded", NOBODY);
    assert.ok(views.rememberedCount <= MAX_REMEMBERED_ADDRESSES, `${views.rememberedCount}`);
    assert.equal(comeBack(views, `${SHOP}/scroll`), "withoutFields");
  });

  test("many pages keep no more than the limit, and a cancelled one stays closed", async () => {
    const views = viewsAt(PAY);
    views.endHandoff("none");
    for (let index = 0; index < MAX_REMEMBERED_ADDRESSES + 10; index += 1) await agentOpens(views, `${SHOP}/${index}`);
    assert.ok(views.rememberedCount <= MAX_REMEMBERED_ADDRESSES, `${views.rememberedCount}`);
    assert.equal(comeBack(views, PAY), "none");
  });

  test("it is closed once a cancelled page had too many addresses", async () => {
    const views = viewsAt(PAY);
    views.endHandoff("none");
    rewriteAddress(views, MAX_REMEMBERED_ADDRESSES + 10);
    await agentOpens(views, `${SHOP}/next`);
    assert.ok(views.rememberedCount <= MAX_REMEMBERED_ADDRESSES, `${views.rememberedCount}`);
    assert.equal(comeBack(views, PAY), "none");
  });

  test("it is closed once there are too many cancelled pages", async () => {
    const views = viewsAt(PAY);
    for (let index = 0; index < MAX_REMEMBERED_ADDRESSES + 10; index += 1) {
      views.endHandoff("none");
      await agentOpens(views, `${SHOP}/${index}`);
    }
    assert.ok(views.rememberedCount <= MAX_REMEMBERED_ADDRESSES, `${views.rememberedCount}`);
    assert.equal(comeBack(views, PAY), "none");
  });

  test("a page without a readable address doesn't open the others", () => {
    const views = viewsAt(`${SHOP}/a`);
    views.note("no address", "loaded", NOBODY);
    views.note(`${SHOP}/b`, "loaded", NOBODY);
    assert.equal(comeBack(views, `${SHOP}/never-seen`), "withoutFields");
  });
});
