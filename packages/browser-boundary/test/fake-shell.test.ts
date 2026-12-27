// What a test that uses the fake shell relies on beyond the contract: its script, its records and its refusals.
import assert from "node:assert/strict";
import { OBSTACLE_KINDS } from "@buildanagent/browser-boundary";
import { fakeShell } from "@buildanagent/browser-boundary/testing";
import { test } from "vitest";

const CART = {
  url: "https://shop.example/cart",
  nodes: [{ role: "textbox", name: "Password", isPassword: true }],
};

test("a page needs only an address, and loads with status 200 and no obstacle", async () => {
  const shell = fakeShell({ pages: [{ url: "https://shop.example/" }] });
  assert.equal(shell.kind, "fake");
  assert.deepEqual(await shell.navigate({ partition: "public", url: "https://shop.example/" }), {
    finalUrl: "https://shop.example/",
    status: 200,
  });
});

test("an address without a script rejects, and the profile keeps its page", async () => {
  const shell = fakeShell({ pages: [CART] });
  await shell.navigate({ partition: "auth", url: CART.url });
  await assert.rejects(shell.navigate({ partition: "auth", url: "https://shop.example/other" }), {
    message: "no page is scripted for https://shop.example/other",
  });
  assert.equal((await shell.snapshotAccessibility({ partition: "auth" })).url, CART.url);
});

test("a redirect that never ends rejects", async () => {
  const url = "https://shop.example/loop";
  const shell = fakeShell({ pages: [{ url, redirectsTo: url }] });
  await assert.rejects(shell.navigate({ partition: "auth", url }), {
    message: "https://shop.example/loop redirects more than 20 times",
  });
});

test("a snapshot of a profile that has opened nothing rejects", async () => {
  await assert.rejects(fakeShell().snapshotAccessibility({ partition: "public" }), {
    message: "the public profile shows no page yet",
  });
});

test("a ref stops working once its profile opens another page", async () => {
  const shell = fakeShell({ pages: [CART] });
  await shell.navigate({ partition: "auth", url: CART.url });
  const [field] = (await shell.snapshotAccessibility({ partition: "auth" })).nodes;
  assert.ok(field);
  await shell.navigate({ partition: "auth", url: CART.url });
  const fill = { partition: "auth", targetRef: field.ref, site: "https://shop.example", text: "hunter2" } as const;
  await assert.rejects(shell.blindInsertText(fill), { message: `the page has no element ${field.ref}` });
  assert.deepEqual(shell.typed, []);
});

test("the drawer's last state can be read back", async () => {
  const shell = fakeShell();
  assert.equal(shell.drawer, undefined);
  await shell.setDrawerState({ visible: true, showLocationBar: true });
  assert.deepEqual(shell.drawer, { visible: true, showLocationBar: true });
});

test("the list of obstacles is login, mfa, payment, captcha and oauth", () => {
  assert.deepEqual([...OBSTACLE_KINDS], ["login", "mfa", "payment", "captcha", "oauth"]);
});
