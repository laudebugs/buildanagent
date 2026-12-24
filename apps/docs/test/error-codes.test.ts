import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { describe, test } from "vitest";
import {
  BANNED,
  IDS,
  LEAKS,
  MAX_PARAGRAPH_WORDS,
  MAX_SENTENCE_WORDS,
  plain,
  sentencesOf,
  words,
  // @ts-expect-error: the rule module is plain JavaScript and ships no types.
} from "../../../scripts/reader-rules.mjs";
import { ERROR_PACKAGES } from "../src/error-codes/packages.js";
import { errorCodePages, PACKAGES_DIR, readSources, writeErrorCodePages } from "../src/error-codes/page.js";
import { GENERATED_MARKER, parseEntries, proseBlocks, renderErrorPages } from "../src/error-codes/transform.js";

// Each package exports a union of its error codes, and docs/error-codes.md beside the package holds one entry for each
// member. The test reads the union with the TypeScript API from the package's src/errors.ts, so it needs no build, and
// compares the two in both directions.

/** The string literals of the exported type alias `name` in `file`; an `Extract<Union, "a" | "b">` gives its picks. */
export function unionMembers(file: string, name: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const literals = (node: ts.TypeNode): string[] => {
    if (ts.isUnionTypeNode(node)) return node.types.flatMap(literals);
    if (ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)) return [node.literal.text];
    if (ts.isTypeReferenceNode(node) && node.typeName.getText() === "Extract" && node.typeArguments?.[1])
      return literals(node.typeArguments[1]);
    if (ts.isParenthesizedTypeNode(node)) return literals(node.type);
    throw new Error(`${name} in ${file} holds a type this test cannot read: ${node.getText()}`);
  };
  for (const statement of source.statements) {
    if (ts.isTypeAliasDeclaration(statement) && statement.name.text === name) return literals(statement.type);
  }
  throw new Error(`no type ${name} in ${file}`);
}

const errorsFile = (folder: string) => join(PACKAGES_DIR, folder, "src", "errors.ts");

describe("the entries and the unions", () => {
  const sources = readSources();
  for (const { pkg, entries } of sources) {
    describe(pkg.name, () => {
      const members = unionMembers(errorsFile(pkg.folder), pkg.union);
      const codes = entries.map((entry) => entry.code);

      test(`has an entry for every member of ${pkg.union}`, () => {
        assert.deepEqual(
          members.filter((member) => !codes.includes(member)),
          [],
          "a member without an entry",
        );
      });

      test(`has no entry for a code that ${pkg.union} lacks`, () => {
        assert.deepEqual(
          codes.filter((code) => !members.includes(code)),
          [],
          "an entry without a member",
        );
      });

      test("has no entry twice, and the entries follow the union's order", () => {
        assert.deepEqual(codes, members);
      });

      test("keeps each entry to the reader rules", () => {
        for (const { code, happened, why, fix } of entries) {
          // A list's lead line and each of its items count as a paragraph of their own.
          for (const block of [happened, why, fix].flatMap(proseBlocks)) {
            const text = plain(block);
            assert.equal(BANNED.exec(text)?.[0], undefined, `${code}: a banned word`);
            assert.equal(IDS.exec(text)?.[0], undefined, `${code}: an id leaked`);
            assert.equal(LEAKS.exec(text)?.[0], undefined, `${code}: a path leaked`);
            assert.ok(words(text).length <= MAX_PARAGRAPH_WORDS, `${code}: ${words(text).length} words in a paragraph`);
            for (const sentence of sentencesOf(text))
              assert.ok(
                words(sentence).length <= MAX_SENTENCE_WORDS,
                `${code}: ${words(sentence).length} words: ${sentence}`,
              );
          }
        }
      });
    });
  }

  test("reads the two narrower unions: RecordingErrorCode is a subset of SdkErrorCode, ModelErrorCode is its own", () => {
    const sdk = unionMembers(errorsFile("sdk"), "SdkErrorCode");
    const recording = unionMembers(join(PACKAGES_DIR, "sdk", "src", "testing", "recording.ts"), "RecordingErrorCode");
    assert.deepEqual(
      recording.filter((code) => !sdk.includes(code)),
      [],
    );
    assert.deepEqual(unionMembers(join(PACKAGES_DIR, "gateway", "src", "types.ts"), "ModelErrorCode"), [
      "thinking_prefix_mismatch",
    ]);
    const gateway = sources.find((source) => source.pkg.folder === "gateway")?.entries ?? [];
    assert.ok(!gateway.some((entry) => entry.code === "thinking_prefix_mismatch"));
  });

  test("reads a union from a source file, with an Extract and a literal", () => {
    const dir = mkdtempSync(join(tmpdir(), "error-codes-"));
    try {
      const file = join(dir, "x.ts");
      writeFileSync(file, 'export type A = "a_b" | "c_d";\nexport type B = Extract<A, "c_d">;\n');
      assert.deepEqual(unionMembers(file, "A"), ["a_b", "c_d"]);
      assert.deepEqual(unionMembers(file, "B"), ["c_d"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the entry parser", () => {
  const ok = "## `a_b`\n\n**What happened.** One.\n\n**Why.** Two.\n\n**Fix.** Three.\n";
  test("reads an entry", () => {
    assert.deepEqual(parseEntries(ok), [
      { code: "a_b", happened: "**What happened.** One.", why: "**Why.** Two.", fix: "**Fix.** Three." },
    ]);
  });
  test("refuses a missing label, a stray paragraph and a heading that is not a code", () => {
    assert.throws(() => parseEntries(ok.replace("**Why.**", "**Cause.**")), /needs paragraph 2/);
    assert.throws(() => parseEntries(`${ok}\nMore.\n`), /exactly three paragraphs/);
    assert.throws(() => parseEntries(ok.replace("`a_b`", "A b")), /must be a code/);
    assert.throws(() => parseEntries(`Intro.\n\n${ok}`), /before the first entry/);
  });
  test("reads a list in Why and Fix, and refuses a list in What happened or a loose line", () => {
    const list = "## `a_b`\n\n**What happened.** One.\n\n**Why.** Two:\n- a\n- b\n\n**Fix.** Three:\n- c\n";
    const [entry] = parseEntries(list);
    assert.equal(entry?.why, "**Why.** Two:\n- a\n- b");
    assert.deepEqual(proseBlocks(entry?.why ?? ""), ["**Why.** Two:", "a", "b"]);
    assert.throws(() => parseEntries(list.replace("One.", "One:\n- x")), /must be one line/);
    assert.throws(() => parseEntries(list.replace("- a\n- b", "- a\nloose")), /lead line followed/);
    assert.throws(() => parseEntries(list.replace("Two:\n- a", "Two:\ntext\n- a")), /lead line followed/);
    assert.throws(() => parseEntries(list.replace("Two:", "Two.")), /ends in a colon/);
    const page = renderErrorPages([
      { pkg: ERROR_PACKAGES[0] as (typeof ERROR_PACKAGES)[number], entries: [entry as never] },
    ]);
    assert.ok(page[1]?.text.includes("**Why.** Two:\n\n- a\n- b\n"));
  });
  test("requires a space after each label, and one line for each paragraph", () => {
    assert.throws(() => parseEntries(ok.replace("**Fix.** Three.", "**Fix.**Three.")), /and a space/);
    assert.throws(() => parseEntries(ok.replace("**Why.** Two.", "**Why.** Two\ncut.")), /must be one line/);
  });
});

describe("the pages", () => {
  const pages = errorCodePages();
  test("are one table page and one page for each package, each marked as generated", () => {
    assert.deepEqual(
      pages.map((page) => page.slug),
      ["reference/error-codes", ...ERROR_PACKAGES.map((pkg) => pkg.slug)],
    );
    for (const page of pages) assert.ok(page.text.includes(`\n${GENERATED_MARKER}\n`), page.slug);
  });
  test("list every code in the table, linked to its entry", () => {
    const table = pages[0]?.text ?? "";
    for (const { pkg, entries } of readSources())
      for (const { code } of entries)
        assert.ok(table.includes(`[\`${code}\`](/${pkg.slug}/#${code.toLowerCase()})`), code);
  });
  test("keep descriptions within 160 characters and end with a next link", () => {
    for (const page of pages) {
      const description = /^description: (.*)$/m.exec(page.text)?.[1] ?? "";
      assert.ok(JSON.parse(description).length <= 160, page.slug);
      assert.match(page.text.trimEnd().split("\n").at(-1) ?? "", /^Next, see \[[^\]]+\]\(\/[^)]+\/\)\.$/, page.slug);
    }
  });
  test("are written once, and a hand-written page of the same name is refused", () => {
    const dir = mkdtempSync(join(tmpdir(), "error-codes-content-"));
    try {
      writeErrorCodePages(dir, pages);
      writeErrorCodePages(dir, pages);
      const target = join(dir, "reference", "error-codes.md");
      assert.equal(readFileSync(target, "utf8"), pages[0]?.text);
      writeFileSync(target, "---\ntitle: Mine\n---\n\nby hand\n");
      assert.throws(() => writeErrorCodePages(dir, pages), /not generated/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test("render the same text twice", () => {
    assert.deepEqual(renderErrorPages(readSources()), pages);
  });
});
