import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "vitest";
import { chooseChrome } from "../scripts/browser/chrome.js";
import { headersFor, parseHeaders } from "../scripts/browser/serve.js";
import { codeBlockLabel } from "../src/design/code-labels.js";

// The parts of the browser checks (scripts/browser-check.ts) that need no browser: how they pick Chrome, how they read
// _headers to serve the built site as Cloudflare would, and the names the code blocks get for assistive technology.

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
});
