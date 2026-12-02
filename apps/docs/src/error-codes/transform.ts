/** Turns the six packages' error-code source files into docs pages. Pure: it reads and writes nothing. */
import { ERROR_PACKAGES, type ErrorPackage, TABLE_SLUG } from "./packages.js";

/** The first line after the front matter of a generated page, which marks it as ours to rewrite and delete. */
export const GENERATED_MARKER =
  "<!-- Generated from the packages' error-codes.md files by src/error-codes/. Do not edit. -->";

/** One entry of a source file. */
export interface Entry {
  readonly code: string;
  readonly happened: string;
  readonly why: string;
  readonly fix: string;
}

/** A page this module makes. */
export interface ErrorPage {
  readonly slug: string;
  readonly text: string;
}

const LABELS = ["What happened.", "Why.", "Fix."] as const;

/** The `-` list items of a paragraph's lines after its first line, or `undefined` when the paragraph is one line. */
const BULLET = /^- \S/;

/** The blocks of prose in a paragraph: its one line, or its lead line and then each list item. */
export function proseBlocks(paragraph: string): string[] {
  return paragraph.split("\n").map((line) => line.replace(/^- /, ""));
}

/**
 * A paragraph is one line, because a line break would split a row of the table page. Why and Fix may instead be a lead
 * line followed by list items, each `- ` and one line. What happened is always one line, since the table shows it.
 */
function checkShape(paragraph: string, index: number, where: string): void {
  const lines = paragraph.split("\n");
  if (lines.length === 1) return;
  if (index === 0) throw new Error(`${where} must be one line`);
  const [lead = "", ...items] = lines;
  if (BULLET.test(lead) || !lead.endsWith(":") || !items.every((item) => BULLET.test(item))) {
    throw new Error(
      `${where} must be one line, or a lead line followed by one-line "- " items, with a lead line that ends in a colon`,
    );
  }
}

/** Puts a blank line between a lead line and its list, so every Markdown reader starts the list. */
const spaced = (paragraph: string): string => paragraph.replace(/\n(?=- )/, "\n\n");

/** Reads a source file: one `## \`code\`` heading for each entry, then a paragraph for each of the three labels. */
export function parseEntries(markdown: string, where = "error-codes.md"): Entry[] {
  const chunks = markdown.split(/^## /m);
  if (chunks[0]?.trim() !== "") throw new Error(`${where}: text before the first entry heading`);
  return chunks.slice(1).map((chunk) => {
    const [heading = "", ...rest] = chunk.split("\n");
    const code = /^`([a-z]+(?:_[a-z]+)*)`$/.exec(heading.trim())?.[1];
    if (code === undefined) throw new Error(`${where}: the heading "${heading}" must be a code in backticks`);
    const paragraphs = rest
      .join("\n")
      .split(/\n{2,}/)
      .map((paragraph) => paragraph.trim())
      .filter((paragraph) => paragraph !== "");
    const values = LABELS.map((label, index) => {
      const paragraph = paragraphs[index] ?? "";
      if (!paragraph.startsWith(`**${label}** `))
        throw new Error(`${where}: ${code} needs paragraph ${index + 1} to start **${label}** and a space`);
      checkShape(paragraph, index, `${where}: ${code} paragraph ${index + 1}`);
      return paragraph;
    });
    if (paragraphs.length !== LABELS.length) throw new Error(`${where}: ${code} must have exactly three paragraphs`);
    const [happened = "", why = "", fix = ""] = values;
    return { code, happened, why, fix };
  });
}

const strip = (paragraph: string, label: string): string => paragraph.replace(`**${label}**`, "").trim();

/** A source file, with each package's entries. */
export interface Source {
  readonly pkg: ErrorPackage;
  readonly entries: readonly Entry[];
}

function frontMatter(title: string, description: string): string[] {
  return [
    "---",
    `title: ${JSON.stringify(title)}`,
    `description: ${JSON.stringify(description)}`,
    "---",
    "",
    GENERATED_MARKER,
    "",
  ];
}

function packagePage({ pkg, entries }: Source): ErrorPage {
  const title = `${pkg.label} error codes`;
  const description = `Every code that ${pkg.name} sets on a ${pkg.errorClass}: what happened, why and how to fix it.`;
  const lines = [
    ...frontMatter(title, description),
    `\`${pkg.name}\` throws a \`${pkg.errorClass}\` and sets \`code\` to one of these ${entries.length} values. Read \`error.code\` to tell the causes apart, and test for the class with \`${pkg.guard}\`, which also works across two copies of the package. The [table of all error codes](/${TABLE_SLUG}/) lists every package.`,
    "",
  ];
  for (const { code, happened, why, fix } of entries)
    lines.push(`## \`${code}\``, "", happened, "", spaced(why), "", spaced(fix), "");
  lines.push(`Next, see [${pkg.next.label}](/${pkg.next.slug}/).`, "");
  return { slug: pkg.slug, text: lines.join("\n") };
}

const cell = (text: string): string => text.replace(/\|/g, "\\|");

function tablePage(sources: readonly Source[]): ErrorPage {
  const total = sources.reduce((sum, { entries }) => sum + entries.length, 0);
  const lines = [
    ...frontMatter(
      "Error codes",
      `All ${total} error codes of the six packages, by package, each linked to what happened, why and how to fix it.`,
    ),
    `Each package sets a \`code\` on its error class, and this page lists the ${total} codes by package. Pick the package that threw the error, find the code in its table, and follow the link for the cause and the fix.`,
    "",
  ];
  for (const { pkg, entries } of sources) {
    lines.push(
      `## ${pkg.label}`,
      "",
      `\`${pkg.name}\` has ${entries.length} codes, on a \`${pkg.errorClass}\`. [Read them on one page](/${pkg.slug}/).`,
      "",
      "| Code | What happened |",
      "| --- | --- |",
      ...entries.map(
        ({ code, happened }) => `| [\`${code}\`](/${pkg.slug}/#${code}) | ${cell(strip(happened, "What happened."))} |`,
      ),
      "",
    );
  }
  lines.push(
    "## Two narrower unions",
    "",
    "The gateway's `ModelErrorCode` and the SDK's `RecordingErrorCode` have no entries of their own. `ModelErrorCode` is the field `code` on a failed model message, and no error class carries it, so nothing is thrown with it. Its one member, `thinking_prefix_mismatch`, says the provider rejected a reasoning block because the transcript before it changed. `RecordingErrorCode` is a subset of the SDK's codes, `invalid_recording`, `recording_expired` and `recording_mismatch`, which the SDK page covers.",
    "",
    `Next, see [the ${ERROR_PACKAGES[0]?.label.toLowerCase()} error codes](/${ERROR_PACKAGES[0]?.slug}/).`,
    "",
  );
  return { slug: TABLE_SLUG, text: lines.join("\n") };
}

/** The table page and the six package pages, in sidebar order. */
export function renderErrorPages(sources: readonly Source[]): ErrorPage[] {
  return [tablePage(sources), ...sources.map(packagePage)];
}
