// What the blog's layout and index read from a post's front matter and text.

/** The front matter every post carries. */
export interface PostFrontmatter {
  title: string;
  description: string;
  /** The publication day. Astro parses an unquoted YAML date into a `Date`; a quoted one stays a string. */
  date: string | Date;
}

const WORDS_PER_MINUTE = 220;

/** The publication day as `YYYY-MM-DD`, whether the front matter held a string or a parsed date. */
export function isoDate(date: string | Date): string {
  return date instanceof Date ? date.toISOString().slice(0, 10) : date;
}

/** The day as a reader writes it, such as "4 December 2026", in UTC so the build machine's time zone never moves it. */
export function displayDate(date: string | Date): string {
  return new Date(`${isoDate(date)}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Whole minutes to read the Markdown, at least one; code blocks count as words too. */
export function readingMinutes(markdown: string): number {
  const words = markdown.split(/\s+/).filter((word) => word !== "").length;
  return Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));
}
