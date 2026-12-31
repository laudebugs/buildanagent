// What a test that uses the fake shell relies on beyond the contract: its script, its records and its refusals.
import assert from "node:assert/strict";
import { OBSTACLE_KINDS, type PageChange } from "@buildanagent/browser-boundary";
import { type FakePage, fakeShell } from "@buildanagent/browser-boundary/testing";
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
    obstacles: [],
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
  const fill = {
    partition: "auth",
    targetRef: field.ref,
    site: "https://shop.example",
    sitesAround: [],
    text: "hunter2",
  } as const;
  await assert.rejects(shell.blindInsertText(fill), { message: `the page has no element ${field.ref}` });
  assert.deepEqual(shell.typed, []);
});

const SHOP = "https://shop.example";
const PASSWORD = "made-up-password";

/** A shell whose `auth` profile shows a sign-in page at `site`, and a fill or an upload for one of its elements. */
async function openSignIn(site: string, page: Partial<FakePage> = {}) {
  const url = `${site}/sign-in`;
  const nodes = [
    { role: "heading", name: "Sign in" },
    { role: "textbox", name: "Email" },
    { role: "textbox", name: "Password", isPassword: true },
    { role: "button", name: "Resume" },
    { role: "button", name: "Continue" },
  ];
  const shell = fakeShell({ pages: [{ url, nodes, fileFields: ["Resume"], ...page }] });
  await shell.navigate({ partition: "auth", url });
  const snapshot = await shell.snapshotAccessibility({ partition: "auth" });
  const target = (name: string) => {
    const targetRef = snapshot.nodes.find((node) => node.name === name)?.ref ?? "missing";
    return { partition: "auth", targetRef, site, sitesAround: [] } as const;
  };
  return { shell, target };
}

test("the next snapshot holds a typed password as the value of its marked field", async () => {
  const { shell, target } = await openSignIn(SHOP);
  await shell.blindInsertText({ ...target("Password"), text: PASSWORD });
  const { nodes } = await shell.snapshotAccessibility({ partition: "auth" });
  const { targetRef: ref } = target("Password");
  assert.deepEqual(
    nodes.filter(({ value }) => value !== undefined),
    [{ ref, role: "textbox", name: "Password", isPassword: true, value: PASSWORD }],
  );
});

test("a password goes only into a password field, and a file only to a marked button", async () => {
  const { shell, target } = await openSignIn(SHOP);
  for (const name of ["Sign in", "Email", "Resume"]) {
    await assert.rejects(shell.blindInsertText({ ...target(name), text: PASSWORD }), / is not a password field$/);
  }
  for (const name of ["Sign in", "Email", "Password", "Continue"]) {
    const upload = { ...target(name), artifactPath: "/private/copies/resume.pdf" };
    await assert.rejects(shell.blindUploadApprovedFile(upload), / is not a file field$/);
  }
  assert.deepEqual([shell.typed, shell.uploaded], [[], []]);
  await shell.blindUploadApprovedFile({ ...target("Resume"), artifactPath: "/private/copies/resume.pdf" });
  assert.deepEqual(shell.uploaded, [{ field: "Resume", artifactPath: "/private/copies/resume.pdf" }]);
});

test("a field that cuts the text is empty after the fill, which rejects without the text or its length", async () => {
  const { shell, target } = await openSignIn(SHOP, { maxLengths: { Password: PASSWORD.length - 1 } });
  const { targetRef } = target("Password");
  await assert.rejects(shell.blindInsertText({ ...target("Password"), text: PASSWORD }), {
    message: `the page changed the text in ${targetRef}, so the field is empty again`,
  });
  const { nodes } = await shell.snapshotAccessibility({ partition: "auth" });
  assert.equal(nodes.find(({ ref }) => ref === targetRef)?.value, "");
  assert.deepEqual(shell.typed, []);
});

test("a field takes a text that is as long as it allows", async () => {
  const { shell, target } = await openSignIn(SHOP, { maxLengths: { Password: PASSWORD.length } });
  await shell.blindInsertText({ ...target("Password"), text: PASSWORD });
  assert.deepEqual(shell.typed, [{ field: "Password", text: PASSWORD }]);
});

test("the name of a file field marks no element of another role", async () => {
  const { shell, target } = await openSignIn(SHOP, { fileFields: ["Sign in", "Password"] });
  for (const name of ["Sign in", "Password", "Resume"]) {
    const upload = { ...target(name), artifactPath: "/private/copies/resume.pdf" };
    await assert.rejects(shell.blindUploadApprovedFile(upload), / is not a file field$/);
  }
});

test.each(["http://shop.example", "file://", "data:text/html,"])("nothing is typed on %s", async (address) => {
  const { shell, target } = await openSignIn(address);
  for (const site of [address, new URL(address).origin]) {
    await assert.rejects(shell.blindInsertText({ ...target("Password"), site, text: PASSWORD }), / over https$/);
  }
  assert.deepEqual(shell.typed, []);
});

test("a page that moves by itself reports each address and ends on the last", async () => {
  const next = { url: `${SHOP}/next`, movesTo: `${SHOP}/last` };
  const shell = fakeShell({ pages: [{ url: `${SHOP}/first`, movesTo: next.url }, next, { url: next.movesTo }] });
  const urls: string[] = [];
  shell.onVerifiedOriginChanged(({ url }) => urls.push(url));
  const { finalUrl } = await shell.navigate({ partition: "auth", url: `${SHOP}/first` });
  assert.equal(finalUrl, `${SHOP}/first`);
  assert.equal((await shell.snapshotAccessibility({ partition: "auth" })).url, next.movesTo);
  assert.deepEqual(urls, [`${SHOP}/first`, next.url, next.movesTo]);
});

test("a page that moves during a fill keeps its address until then, and the fill is refused", async () => {
  const movesTo = "https://shop.example.evil.test/sign-in";
  const { shell, target } = await openSignIn(SHOP, { movesTo, movesDuringCall: true });
  shell.servePage({ url: movesTo });
  assert.equal((await shell.snapshotAccessibility({ partition: "auth" })).url, `${SHOP}/sign-in`);
  await assert.rejects(shell.blindInsertText({ ...target("Password"), text: PASSWORD }), {
    message: `the page at ${movesTo} is not on ${SHOP} over https`,
  });
  assert.deepEqual(shell.typed, []);
});

test("a frame gets its site as a browser gives it, from the frame around it when that decides", async () => {
  const field = (name: string) => [{ role: "textbox", name, isPassword: true }];
  const inner = (name: string) => ({ url: `${SHOP}/form`, nodes: field(name) });
  const frames = [
    { url: "about:blank", nodes: field("blank") },
    { url: "about:srcdoc", nodes: field("srcdoc"), frames: [{ url: "about:blank", nodes: field("blank in srcdoc") }] },
    {
      url: `${SHOP}/a`,
      isSandboxed: true,
      frames: [inner("in a sandbox"), { url: "about:blank", nodes: field("both") }],
    },
    { url: "data:text/html,hello", nodes: field("data"), frames: [inner("in data")] },
  ];
  const url = "https://mall.example/";
  const shell = fakeShell({ pages: [{ url, frames }] });
  await shell.navigate({ partition: "auth", url });
  const { nodes } = await shell.snapshotAccessibility({ partition: "auth" });
  assert.deepEqual(Object.fromEntries(nodes.map(({ name, frames: sites }) => [name, sites])), {
    blank: ["https://mall.example"],
    srcdoc: ["https://mall.example"],
    "blank in srcdoc": ["https://mall.example", "https://mall.example"],
    "in a sandbox": ["null", "null"],
    both: ["null", "null"],
    data: ["null"],
    "in data": ["null", SHOP],
  });
});

test("a frame around the field without https is named in the refusal, and not the page", async () => {
  const url = "https://mall.example/";
  const form = { url: `${SHOP}/form`, nodes: [{ role: "textbox", name: "Password", isPassword: true }] };
  const shell = fakeShell({ pages: [{ url, frames: [{ url: "http://plain.example/", frames: [form] }] }] });
  await shell.navigate({ partition: "auth", url });
  const { nodes } = await shell.snapshotAccessibility({ partition: "auth" });
  const sitesAround = ["https://mall.example", "http://plain.example"];
  const fill = { partition: "auth", targetRef: nodes[0]?.ref ?? "", site: SHOP, sitesAround, text: PASSWORD } as const;
  await assert.rejects(shell.blindInsertText(fill), { message: "http://plain.example is not an https origin" });
});

test("a frame can move during a fill, and only its own refs end", async () => {
  const form = (name: string) => ({
    url: `${SHOP}/form`,
    nodes: [{ role: "textbox", name, isPassword: true }],
  });
  const url = "https://mall.example/";
  const outerFrame = {
    url: "https://partner.example/",
    frames: [{ ...form("Moves"), movesDuringCallTo: form("Moved") }],
  };
  const shell = fakeShell({ pages: [{ url, nodes: form("Page").nodes, frames: [outerFrame, form("Stays")] }] });
  await shell.navigate({ partition: "auth", url });
  const read = async () => (await shell.snapshotAccessibility({ partition: "auth" })).nodes;
  const before = await read();
  assert.deepEqual(
    before.map(({ name, frames }) => [name, frames]),
    [
      ["Page", undefined],
      ["Moves", ["https://partner.example", SHOP]],
      ["Stays", [SHOP]],
    ],
  );
  const [page, moves, stays] = before.map(({ ref }) => ref);
  const sitesAround = ["https://mall.example", "https://partner.example"];
  const fill = { partition: "auth", targetRef: moves ?? "", site: SHOP, sitesAround, text: PASSWORD } as const;
  await assert.rejects(shell.blindInsertText(fill), { message: `the page has no element ${moves}` });
  const after = await read();
  assert.deepEqual([after[0]?.ref, after[1]?.name, after[2]?.ref], [page, "Moved", stays]);
  assert.deepEqual(shell.typed, []);
});

test("pages that move for ever reject", async () => {
  const url = `${SHOP}/loop`;
  await assert.rejects(fakeShell({ pages: [{ url, movesTo: url }] }).navigate({ partition: "auth", url }), {
    message: `${url} moves more than 20 times`,
  });
});

test("a page that asks for a cookie loads with 401 and no elements without it", async () => {
  const orders = { ...CART, url: `${SHOP}/orders`, needsCookie: "sid", obstacles: [{ kind: "payment" } as const] };
  const shell = fakeShell({ pages: [orders, { ...CART, cookies: { sid: "made-up" } }] });
  const open = (url: string) => shell.navigate({ partition: "auth", url });
  assert.deepEqual(await open(orders.url), { finalUrl: orders.url, status: 401, obstacles: [] });
  assert.deepEqual((await shell.snapshotAccessibility({ partition: "auth" })).nodes, []);
  await open(CART.url);
  assert.equal((await open(orders.url)).status, 200);
});

test("a page refused for a missing cookie does not move by itself", async () => {
  const last = { url: `${SHOP}/last` };
  const orders = { url: `${SHOP}/orders`, needsCookie: "sid", movesTo: last.url };
  const start = { url: `${SHOP}/start`, movesTo: orders.url };
  // Nothing scripts where this page would move to, which matters only if it moves.
  const deadEnd = { url: `${SHOP}/dead-end`, needsCookie: "sid", movesTo: `${SHOP}/unscripted` };
  const shell = fakeShell({ pages: [start, orders, last, deadEnd] });
  for (const [opened, endsOn] of [
    [orders, orders],
    [start, orders],
    [deadEnd, deadEnd],
  ] as const) {
    await shell.navigate({ partition: "auth", url: opened.url });
    assert.equal((await shell.snapshotAccessibility({ partition: "auth" })).url, endsOn.url);
  }
});

test("a cookie holds for every port of its host, as in a browser", async () => {
  const signIn = { ...CART, url: `${SHOP}:8443/sign-in`, cookies: { sid: "made-up" } };
  const orders = { url: `${SHOP}/orders`, needsCookie: "sid" };
  const shell = fakeShell({ pages: [signIn, orders] });
  await shell.navigate({ partition: "auth", url: signIn.url });
  assert.equal((await shell.navigate({ partition: "auth", url: orders.url })).status, 200);
  for (const host of ["shop.example", "shop.example:8443", "shop.example:9000"]) {
    assert.deepEqual(await shell.readSessionReadySignal(host), { cookieNames: ["sid"] });
  }
});

test("maxNodes must be a whole number, and 0 returns no element", async () => {
  const { shell } = await openSignIn(SHOP);
  for (const maxNodes of [-1, 1.5, Number.NaN]) {
    await assert.rejects(shell.snapshotAccessibility({ partition: "auth", maxNodes }), {
      message: "maxNodes must be a whole number, 0 or more",
    });
  }
  const { nodes, isTruncated } = await shell.snapshotAccessibility({ partition: "auth", maxNodes: 0 });
  assert.deepEqual([nodes, isTruncated], [[], true]);
});

test("the drawer's last state can be read back", async () => {
  const shell = fakeShell();
  assert.equal(shell.drawer, undefined);
  await shell.setDrawerState({ visible: true, showLocationBar: true });
  assert.deepEqual(shell.drawer, { visible: true, showLocationBar: true });
});

test("the list of obstacles starts with the steps of a sign-in and ends with a payment", () => {
  assert.deepEqual([...OBSTACLE_KINDS], ["login", "oauth", "mfa", "captcha", "payment"]);
});

test("a page that changes its address keeps its elements, and only its load is reported as one", async () => {
  const shell = fakeShell();
  const changesAddressTo = `${SHOP}/list/2`;
  shell.servePage({ url: `${SHOP}/list`, changesAddressTo, nodes: [{ role: "heading", name: "List" }] });
  const reports: [string, PageChange][] = [];
  shell.onVerifiedOriginChanged(({ url, change }) => reports.push([url, change]));
  await shell.navigate({ partition: "auth", url: `${SHOP}/list` });
  const { url, nodes } = await shell.snapshotAccessibility({ partition: "auth" });
  assert.equal(url, changesAddressTo);
  assert.equal(nodes[0]?.name, "List");
  assert.deepEqual(reports, [
    [`${SHOP}/list`, "loaded"],
    [changesAddressTo, "address_changed"],
  ]);
});

test("going back brings a page back with what its fields held, and with new refs", async () => {
  const shell = fakeShell({ pages: [{ ...CART, url: `${SHOP}/pay` }, CART] });
  const reports: [string, PageChange][] = [];
  shell.onVerifiedOriginChanged(({ url, change }) => reports.push([url, change]));
  assert.throws(() => shell.goBack("auth"), /no page before this one/);
  await shell.navigate({ partition: "auth", url: `${SHOP}/pay` });
  const readField = async () => (await shell.snapshotAccessibility({ partition: "auth" })).nodes[0];
  const targetRef = (await readField())?.ref ?? "";
  await shell.blindInsertText({ partition: "auth", targetRef, site: SHOP, sitesAround: [], text: "made up" });
  await shell.navigate({ partition: "auth", url: `${SHOP}/cart` });
  shell.goBack("auth");
  const field = await readField();
  assert.equal(field?.value, "made up");
  assert.notEqual(field?.ref, targetRef);
  assert.deepEqual(reports.at(-1), [`${SHOP}/pay`, "brought_back"]);
});

test("a page can't change its address to another site without a load", () => {
  const page = { url: `${SHOP}/list`, changesAddressTo: "https://shop.example.evil.test/list" };
  assert.throws(() => fakeShell({ pages: [page] }), { message: /can't change its address to another site/ });
});

/** A shell whose `auth` profile shows a page with these fields, and how to act on an element by its name. */
async function openShop(page: Partial<FakePage>) {
  const url = `${SHOP}/mugs`;
  const shell = fakeShell({ pages: [{ url, ...page }, CART] });
  await shell.navigate({ partition: "auth", url });
  const read = () => shell.snapshotAccessibility({ partition: "auth" });
  const { nodes } = await read();
  const target = (wanted: string) => {
    const node = nodes.find(({ name }) => name === wanted);
    assert.ok(node);
    const { ref: targetRef, role, name } = node;
    const expected = { role, name };
    return { partition: "auth", targetRef, expected, site: SHOP, sitesAround: [], refuseAt: [] } as const;
  };
  const valueHeldBy = async (wanted: string) => (await read()).nodes.find(({ name }) => name === wanted)?.value;
  return { shell, target, valueHeldBy };
}

test("the records tell each click, each ordinary text and each Enter, which a cut text doesn't get", async () => {
  const nodes = [
    { role: "searchbox", name: "Search" },
    { role: "link", name: "Cart" },
  ];
  const { shell, target } = await openShop({ nodes, maxLengths: { Search: 4 } });
  await shell.enterText({ ...target("Search"), text: "mugs and cups", pressEnter: true });
  await shell.enterText({ ...target("Search"), text: "mug", pressEnter: true });
  await shell.clickElement(target("Cart"));
  assert.deepEqual(shell.typed, [
    { field: "Search", text: "mugs" },
    { field: "Search", text: "mug" },
  ]);
  assert.deepEqual([shell.enterPressedIn, shell.clicked], [["Search"], ["Cart"]]);
});

test("a click whose page isn't scripted rejects, after the click was recorded", async () => {
  const nodes = [{ role: "link", name: "About" }];
  const { shell, target } = await openShop({ nodes, onClick: { About: { opens: `${SHOP}/about` } } });
  await assert.rejects(shell.clickElement(target("About")), {
    message: "no page is scripted for https://shop.example/about",
  });
  assert.deepEqual(shell.clicked, ["About"]);
});

test("a page whose load fails rejects when a call opens it, and is named in the answer to a click", async () => {
  const lost = `${SHOP}/lost`;
  const nodes = [{ role: "link", name: "Lost" }];
  const { shell, target } = await openShop({ nodes, onClick: { Lost: { opens: lost } } });
  shell.servePage({ url: lost, failsToLoad: true });
  await assert.rejects(shell.navigate({ partition: "auth", url: lost }), { message: `${lost} failed to load` });
  assert.deepEqual(await shell.clickElement(target("Lost")), { isDone: true, hasLoadFailed: true });
});

test("changePage() changes elements, their use and the obstacles, and keeps every ref", async () => {
  const nodes = [
    { role: "button", name: "Save" },
    { role: "button", name: "Back" },
  ];
  const { shell, target } = await openShop({ nodes, obstacles: [{ kind: "login" }] });
  const [save, back] = [target("Save"), target("Back")];
  shell.changePage("auth", {
    elements: { Save: { name: "Delete" } },
    unusable: { Back: "disabled" },
    obstacle: { kind: "payment" },
  });
  const snapshot = await shell.snapshotAccessibility({ partition: "auth" });
  assert.equal(snapshot.nodes.find(({ ref }) => ref === save.targetRef)?.name, "Delete");
  assert.deepEqual(snapshot.obstacles, [{ kind: "login" }, { kind: "payment" }]);
  assert.deepEqual(await shell.clickElement(back), { isDone: false, reason: "not_usable" });
  assert.deepEqual(await shell.clickElement({ ...back, refuseAt: ["payment"] }), {
    isDone: false,
    reason: "obstacle",
  });
});

test("a click on a switch turns it, and a ticked radio button stays ticked", async () => {
  const nodes = [
    { role: "switch", name: "Dark", value: "false" },
    { role: "radio", name: "Express", value: "true" },
  ];
  const { shell, target, valueHeldBy } = await openShop({ nodes });
  await shell.clickElement(target("Dark"));
  await shell.clickElement(target("Express"));
  assert.deepEqual([await valueHeldBy("Dark"), await valueHeldBy("Express")], ["true", "true"]);
});

test("a choice changes only the list that it belongs to", async () => {
  const nodes = [
    { role: "combobox", name: "Colour", value: "Red" },
    { role: "combobox", name: "Size", value: "Small" },
  ];
  const fieldKinds = { Colour: "list", Size: "list" } as const;
  const choices = { Colour: ["Red", "Blue"], Size: ["Small", "Large"] };
  const { shell, target, valueHeldBy } = await openShop({ nodes, fieldKinds, choices });
  await shell.clickElement(target("Large"));
  assert.deepEqual([await valueHeldBy("Colour"), await valueHeldBy("Size")], ["Red", "Large"]);
});

test("a page that comes back is scrolled as it was left, and a new one starts at its top", async () => {
  const { shell } = await openShop({ heightInWindows: 3 });
  await shell.scrollPage({ partition: "auth", site: SHOP, direction: "down" });
  await shell.navigate({ partition: "auth", url: CART.url });
  assert.equal(shell.scrollPosition("auth"), 0);
  shell.goBack("auth");
  assert.equal(shell.scrollPosition("auth"), 1);
});
