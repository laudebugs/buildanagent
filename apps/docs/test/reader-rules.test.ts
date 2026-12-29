import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  blocksOf,
  descriptionTooLong,
  MAX_DESCRIPTION_CHARACTERS,
  readmeProblems,
  sentencesOf,
  // @ts-expect-error: the rule module is plain JavaScript and ships no types.
} from "../../../scripts/reader-rules.mjs";

// The rules the READMEs and the docs pages share, shown to report a violation and to pass a clean text.
const problems = (markdown: string): string[] => readmeProblems(markdown);
const longSentence = `${"word ".repeat(41)}ends here.`;

describe("a README's banned words", () => {
  test("a filler word is reported with its line", () => {
    assert.deepEqual(problems("Fine.\n\nThis is easy."), ['line 3: banned word or mark "easy"']);
  });

  test("a phrase split across a line wrap is still found", () => {
    assert.deepEqual(problems("Please read this. Note\nthat it wraps."), ['line 1: banned word or mark "Please"']);
    assert.deepEqual(problems("It wraps, note\nthat is the end."), ['line 1: banned word or mark "note that"']);
  });

  test("inline code may hold a banned word or mark", () => {
    assert.deepEqual(problems("Read `/etc/hosts`, then `just` run `a !== b`."), []);
  });
});

describe("a README's internal ids", () => {
  test("a bare id is reported", () => {
    assert.deepEqual(problems("See ADR 0036."), ['line 1: internal id "ADR"']);
  });

  test("an id inside inline code is reported too", () => {
    assert.deepEqual(problems("It waits on `HD16`."), ['line 1: internal id "HD16"']);
  });

  test("a code of the package's own API may stand alone in a code span of its section, and nowhere else", () => {
    const publicCodes = { heading: "`check()`", codes: ["D1"] };
    const idsIn = (text: string) => readmeProblems(text, publicCodes).map((problem: string) => problem.split(": ")[1]);
    assert.deepEqual(idsIn("## `check()` compares\n\n### More\n\nThe code is `D1`."), []);
    assert.equal(idsIn("## `check()` compares\n\nSee D1.\n\nSee `rule D1`.\n\nSee `D2`.\n\nx`D1`D9").length, 4);
    assert.equal(idsIn("## `check()` compares\n\n## Another\n\nThe code is `D1`.").length, 1);
  });
});

describe("what the README rules skip", () => {
  test("fenced blocks of any kind, indented or not, are not prose", () => {
    const fences = ["```ts\njust easy!\n```", "~~~\njust easy!\n~~~", "- item\n\n    ```ts\n    just easy!\n    ```"];
    for (const fence of fences) assert.deepEqual(problems(fence), [], fence);
  });

  test("a prose line right after a closed fence is read again", () => {
    assert.equal(problems("~~~\ncode\n~~~\nThis is easy.").length, 1);
  });

  test("HTML comments, one line or several, are not prose", () => {
    assert.deepEqual(problems("<!-- just easy -->\n\n<!--\njust\neasy\n-->\nFine."), []);
  });

  test("an image's alt text and address are not prose", () => {
    assert.deepEqual(problems("![just an easy ADR](https://example.com/just.png)"), []);
  });

  test("a link's address is not prose, but its words are", () => {
    assert.deepEqual(problems("[the guide](https://example.com/just-easy)"), []);
    assert.equal(problems("[an easy guide](https://example.com)").length, 1);
  });
});

describe("what else the README rules read", () => {
  test("an unclosed fence is reported, because it hides the rest of the text", () => {
    assert.deepEqual(problems("Fine.\n\n```ts\nconst a = 1;\n\nThis is easy."), [
      "line 3: a code fence is never closed, so the rest is unchecked",
    ]);
  });

  test("a link reference definition and a bare URL are not prose", () => {
    assert.deepEqual(
      problems("[guide]: https://example.com/easy\n\nSee https://example.com/just-easy! or <https://e.com/please>."),
      [],
    );
  });

  test("a double-backtick code span may hold a backtick and a banned word", () => {
    assert.deepEqual(problems("Use ``a ` just b`` and `etc` here."), []);
    assert.equal(problems("Use ``a`` then this is easy.").length, 1);
  });
});

describe("a README's sentences", () => {
  test("a sentence over 40 words is reported", () => {
    assert.match(problems(longSentence)[0] ?? "", /^line 1: a sentence of 43 words/);
  });

  test("a sentence that wraps across lines counts as one", () => {
    const wrapped = `${"word ".repeat(21)}\n${"word ".repeat(21)}ends here.`;
    assert.match(problems(wrapped)[0] ?? "", /a sentence of 44 words/);
  });

  test("a bold lead-in ends its own sentence", () => {
    const lead = `**${"word ".repeat(30)}ends.** Next ${"word ".repeat(30)}ends.`;
    assert.deepEqual(problems(lead), []);
    assert.equal(sentencesOf("**Lead.** Next one.").length, 2);
  });

  test("table rows and headings are not sentences", () => {
    assert.deepEqual(problems(`| ${"word ".repeat(50)} |\n\n# ${"word ".repeat(50)}`), []);
  });

  test("blocks keep their first line and join a wrapped list item", () => {
    assert.deepEqual(
      blocksOf("# Title\n\n- one\n  two\n").map((block: { line: number; text: string }) => [block.line, block.text]),
      [
        [1, "# Title"],
        [3, "one two"],
      ],
    );
  });
});

describe("a page's description", () => {
  test("160 characters pass", () => {
    assert.equal(descriptionTooLong("x".repeat(MAX_DESCRIPTION_CHARACTERS)), false);
  });

  test("161 characters are reported", () => {
    assert.equal(descriptionTooLong("x".repeat(MAX_DESCRIPTION_CHARACTERS + 1)), true);
  });
});
