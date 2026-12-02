import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "vitest";
import { chooseChrome } from "../scripts/browser/chrome.js";
import { ALLOWED_INCOMPLETE, loadProblem, sortUndecided } from "../scripts/browser/guard.js";
import { headersFor, parseHeaders } from "../scripts/browser/serve.js";
import { type CodeRegion, nameCodeRegion } from "../src/components/code-regions.js";
import { codeBlockLabel } from "../src/design/code-labels.js";

// The parts of the browser checks (scripts/browser-check.ts) that need no browser: how they pick Chrome, how they read
// _headers to serve the built site as Cloudflare would, how they tell a loaded page from the 404 page, which of axe's
// undecided results they accept, and the names the code blocks get for assistive technology.

describe("choosing Chrome", () => {
  const nowhere = () => false;

  test("a machine with no browser skips, with the reason", () => {
    const choice = chooseChrome({}, nowhere);
    assert.equal(choice.kind, "skip");
    assert.match(choice.kind === "skip" ? choice.reason : "", /CHROME_PATH/);
  });

  test("CI with no browser fails, so a check that never ran cannot pass", () => {
    assert.equal(chooseChrome({ CI: "true" }, nowhere).kind, "fail");
    assert.equal(chooseChrome({ CI: "1" }, nowhere).kind, "fail");
    assert.equal(chooseChrome({ CI: "false" }, nowhere).kind, "skip");
  });

  test("a named path that does not exist fails, even outside CI", () => {
    const choice = chooseChrome({ CHROME_PATH: "/nowhere/chrome" }, nowhere);
    assert.deepEqual(choice, { kind: "fail", reason: "CHROME_PATH names /nowhere/chrome, which does not exist" });
  });

  test("CHROME_PATH comes before the usual install paths", () => {
    const choice = chooseChrome({ CHROME_PATH: "/opt/chrome" }, () => true);
    assert.deepEqual(choice, { kind: "run", path: "/opt/chrome" });
  });
});

describe("serving _headers", () => {
  const rules = parseHeaders(`# a comment
/*
  Content-Security-Policy: default-src 'none'
  X-Frame-Options: DENY

/favicon.svg
  ! Content-Security-Policy
  Content-Security-Policy: default-src 'none'; style-src 'sha256-x'
`);

  test("every path takes the /* rule", () => {
    assert.deepEqual(
      headersFor(rules, "/concepts/approvals/"),
      new Map([
        ["content-security-policy", "default-src 'none'"],
        ["x-frame-options", "DENY"],
      ]),
    );
  });

  test("a later rule drops the site-wide policy before it sets its own", () => {
    const headers = headersFor(rules, "/favicon.svg");
    assert.equal(headers.get("content-security-policy"), "default-src 'none'; style-src 'sha256-x'");
    assert.equal(headers.get("x-frame-options"), "DENY");
  });

  test("a rule it cannot serve faithfully throws", () => {
    assert.throws(() => parseHeaders("/:slug\n  X-A: b\n"), /unsupported rule pattern/);
    assert.throws(() => parseHeaders("  X-A: b\n"), /before any rule/);
    assert.throws(() => parseHeaders("/*\n  not a header\n"), /unsupported header line/);
  });

  test("the committed _headers parses", () => {
    const committed = parseHeaders(readFileSync(new URL("../public/_headers", import.meta.url), "utf8"));
    assert.ok(headersFor(committed, "/").get("content-security-policy")?.includes("default-src 'none'"));
  });
});

describe("a loaded page", () => {
  const page = {
    url: "http://127.0.0.1:1/concepts/the-gateway/",
    status: 200,
    title: "The gateway | x",
    h1: "The gateway",
  };

  test("passes when it answers 200 with the heading asked for", () => {
    assert.equal(loadProblem(page, "The gateway"), undefined);
    assert.equal(loadProblem(page), undefined);
  });

  test("fails on any other status, naming the address and the status", () => {
    assert.equal(loadProblem({ ...page, status: 404 }), `${page.url} answered HTTP 404, not 200`);
    assert.equal(loadProblem({ ...page, status: undefined }), `${page.url} answered HTTP with no response, not 200`);
  });

  test("fails on the 404 page even when it answers 200, and on another page's heading", () => {
    assert.match(loadProblem({ ...page, title: "404 | buildanagent", h1: "404" }) ?? "", /served the 404 page/);
    assert.match(loadProblem({ ...page, h1: "404" }) ?? "", /served the 404 page/);
    assert.match(loadProblem(page, "run") ?? "", /has the heading "The gateway", not "run"/);
  });
});

describe("axe's undecided results", () => {
  test("are counted by rule, and the ones the allow-list misses are picked out", () => {
    const { counts, unexpected } = sortUndecided([
      { rule: "color-contrast", target: "text", allowed: true },
      { rule: "color-contrast", target: "p", allowed: false },
      { rule: "aria-prohibited-attr", target: "pre", allowed: false },
    ]);
    assert.deepEqual(
      [...counts],
      [
        ["color-contrast", 2],
        ["aria-prohibited-attr", 1],
      ],
    );
    assert.deepEqual(
      unexpected.map((result) => result.target),
      ["p", "pre"],
    );
  });

  test("the allow-list names a rule, the element it covers and the reason for each entry", () => {
    assert.ok(ALLOWED_INCOMPLETE.length > 0);
    for (const entry of ALLOWED_INCOMPLETE) {
      assert.equal(entry.rule, "color-contrast", "only contrast that axe cannot measure is accepted");
      assert.ok(entry.within !== "" && entry.why.length > 40, `${entry.within} needs a reason`);
    }
  });
});

describe("code block names", () => {
  test("a block is named by its place on the page and its title", () => {
    const block = (title: string | undefined, groupIndex?: number) => ({
      props: { title },
      parentDocument: groupIndex === undefined ? undefined : { positionInDocument: { groupIndex } },
    });
    assert.equal(codeBlockLabel(block("make-model.ts", 0)), "Code block 1: make-model.ts");
    assert.equal(codeBlockLabel(block(undefined, 4)), "Code block 5");
    assert.equal(codeBlockLabel(block("  ", 2)), "Code block 3");
    assert.equal(codeBlockLabel(block("Output")), "Code block: Output");
  });

  test("a block takes its name only while it is a region, because ARIA forbids naming one with no role", () => {
    const attributes = new Map<string, string>();
    const pre: CodeRegion = {
      dataset: { regionLabel: "Code block 1: a.ts" },
      getAttribute: (name) => attributes.get(name) ?? null,
      setAttribute: (name, value) => {
        attributes.set(name, value);
      },
      removeAttribute: (name) => {
        attributes.delete(name);
      },
    };
    nameCodeRegion(pre);
    assert.equal(attributes.get("aria-label"), undefined);
    attributes.set("role", "region");
    nameCodeRegion(pre);
    assert.equal(attributes.get("aria-label"), "Code block 1: a.ts");
    attributes.delete("role");
    nameCodeRegion(pre);
    assert.equal(attributes.get("aria-label"), undefined);
  });
});
