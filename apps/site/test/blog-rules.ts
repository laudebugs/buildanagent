// The rules a blog post must meet, as a function over its Markdown source, so the tests can run it on every post and on
// samples that break each rule. The docs-writing rules are checked by site.test.ts, over the same pages.

import { EXAMPLES_DIR, isShowable } from "../src/blog/example.js";

/** What the rules need to know of the built site. */
export interface PostContext {
  /** Today as `YYYY-MM-DD`; a post dated after it is not yet published. */
  today: string;
  /** True when the built site has a page or file at this absolute path, such as `/packages/sdk/`. */
  isBuilt: (path: string) => boolean;
  /** True when the repository has a file at this path from its root, such as `apps/site/examples/blog/a.ts`. */
  hasFile: (path: string) => boolean;
}

/**
 * The most lines a code block typed in the post may have. docs-writing.md lets a longer block come only from a tested
 * example file, which a fence names with `file="…"` (src/blog/example.ts); such a fence has no cap.
 */
export const MAX_CODE_LINES = 5;

const REQUIRED_FRONTMATTER = ["title", "description", "date"] as const;
/** A fence's `file="…"` attribute, with the path as group 1. */
const EXAMPLE_FILE = /(?:^|\s)file="([^"]*)"/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** True for a `YYYY-MM-DD` date that exists on the calendar, so `2026-13-45` is refused. */
function isRealDay(date: string): boolean {
  const parsed = new Date(`${date}T00:00:00Z`);
  return ISO_DAY.test(date) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
}

/** The unquoted value of a front-matter line such as `date: "2026-03-02"`. */
export function frontmatterValue(source: string, field: string): string {
  const frontMatter = source.split(/\n---\n/)[0] ?? "";
  const line = new RegExp(`^${field}:[ \\t]*(.*)$`, "m").exec(frontMatter)?.[1] ?? "";
  return line.trim().replace(/^(["'])(.*)\1$/, "$2");
}

/** The links of a post's prose, code blocks left out. */
export function linksOf(source: string): string[] {
  const prose = source.replace(/```[\s\S]*?```/g, "");
  return [...prose.matchAll(/\]\(([^)\s]+)[^)]*\)/g)].map((match) => match[1] ?? "");
}

/** The fenced code blocks of a post, in order: the text after the opening backticks, then the body. */
function fences(source: string): { info: string; body: string }[] {
  return [...source.matchAll(/^```([^\n]*)\n(?:([\s\S]*?)\n)??```$/gm)].map((match) => ({
    info: match[1] ?? "",
    body: match[2] ?? "",
  }));
}

/** The line counts of the code blocks typed in a post, in order; a fence that names an example file is left out. */
export function codeBlockLines(source: string): number[] {
  return fences(source)
    .filter((fence) => !EXAMPLE_FILE.test(fence.info))
    .map((fence) => fence.body.split("\n").length);
}

/** The example files a post's fences name, in order. */
export function exampleFiles(source: string): string[] {
  return fences(source).flatMap((fence) => EXAMPLE_FILE.exec(fence.info)?.[1] ?? []);
}

/** Every rule the post breaks, one sentence each; none when it meets them all. */
export function postProblems(source: string, context: PostContext): string[] {
  if (!source.startsWith("---\n")) return ["has no front matter"];
  const problems: string[] = [];
  for (const field of REQUIRED_FRONTMATTER) {
    if (frontmatterValue(source, field) === "") problems.push(`has no ${field} in its front matter`);
  }
  if (frontmatterValue(source, "layout") === "") problems.push("names no layout");
  const date = frontmatterValue(source, "date");
  if (date !== "" && !isRealDay(date)) problems.push(`dates itself ${date}, which is not YYYY-MM-DD`);
  else if (date > context.today) problems.push(`is dated ${date}, after today (${context.today})`);
  for (const lines of codeBlockLines(source)) {
    if (lines > MAX_CODE_LINES) problems.push(`has a code block of ${lines} lines, over the ${MAX_CODE_LINES} allowed`);
  }
  for (const file of exampleFiles(source)) {
    if (!isShowable(file)) problems.push(`shows ${file}, which is not a .ts or .jsonl file in ${EXAMPLES_DIR}/`);
    else if (!context.hasFile(file)) problems.push(`shows ${file}, which does not exist`);
  }
  for (const link of linksOf(source)) {
    // A post lives at /blog/<slug>/, so a relative path resolves against the wrong folder.
    if (/^https:\/\//.test(link) || link.startsWith("#")) continue;
    if (!link.startsWith("/") || link.startsWith("//"))
      problems.push(`links to ${link}, which is not an absolute URL or a site route`);
    else if (!context.isBuilt(link.replace(/[#?].*$/, "")))
      problems.push(`links to ${link}, which the site does not build`);
  }
  return problems;
}
