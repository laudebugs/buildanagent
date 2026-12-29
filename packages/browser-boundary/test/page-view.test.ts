// The memory of what the agent may read has a limit. Whatever it forgets, no page becomes easier to read.
import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { MAX_REMEMBERED_ADDRESSES, PageViews } from "../src/page-view.js";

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

/** Opens a page for the agent, as a call that succeeds does. */
const agentOpens = (views: PageViews, url: string) =>
  views.whileOpening(
    async () => views.note(url, "loaded", NOBODY),
    () => true,
  );

const comeBack = (views: PageViews, url: string) => {
  views.note(url, "brought_back", NOBODY);
  return views.current;
};

const rewriteAddress = (views: PageViews, count: number) => {
  for (let index = 0; index < count; index += 1) views.note(`${SHOP}/scroll/${index}`, "address_changed", NOBODY);
};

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
