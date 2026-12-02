// The browser checks' guards that need no browser, kept apart so test/browser-tools.test.ts can drive them: whether a
// page really loaded, and which of axe's undecided results the suite accepts.

/** What a navigation returned: the document's HTTP status, its title and its first heading. */
export interface Loaded {
  readonly url: string;
  readonly status: number | undefined;
  readonly title: string;
  readonly h1: string;
}

/**
 * Why a loaded page is not the page asked for, or `undefined` when it is. The server answers a missing path with the
 * 404 page, which axe would check without complaint, so a page must answer 200, must not be the 404 page and, when
 * `expectedH1` is given, must carry that heading.
 */
export function loadProblem(loaded: Loaded, expectedH1?: string): string | undefined {
  if (loaded.status !== 200) return `${loaded.url} answered HTTP ${loaded.status ?? "with no response"}, not 200`;
  if (/^404\b/.test(loaded.title) || loaded.h1 === "404") return `${loaded.url} served the 404 page`;
  if (expectedH1 !== undefined && loaded.h1 !== expectedH1) {
    return `${loaded.url} has the heading "${loaded.h1}", not "${expectedH1}"`;
  }
  return undefined;
}

/** One axe result that axe could not decide, with whether an entry of the allow-list below covers it. */
export interface Undecided {
  readonly rule: string;
  readonly target: string;
  readonly allowed: boolean;
}

/**
 * The undecided axe results the suite accepts, each with the element it covers and the reason. Any other undecided
 * result fails the suite, because axe could not prove it passes.
 *
 * An entry matches by rule and by an ancestor, so it accepts every undecided `color-contrast` result inside its
 * container, including one a later change adds. That is a judgment call: it hides only the cases axe cannot measure,
 * because a contrast axe can measure and finds too low is a violation, which fails the suite whatever this list says.
 * The colours these containers use are measured instead by test/contrast.test.ts and docs/design/book-tokens.json.
 */
export const ALLOWED_INCOMPLETE: readonly { readonly rule: string; readonly within: string; readonly why: string }[] = [
  {
    rule: "color-contrast",
    within: ".docs-figure svg.fig",
    why:
      "axe does not work out the colour of an SVG shape behind a figure's label, so it reports the background as " +
      "overlapped. The labels take the panel's text, comment and terracotta colours, on the panel background or " +
      "on boxes filled with it, and test/contrast.test.ts measures those pairs at 4.5:1 or more.",
  },
  {
    rule: "color-contrast",
    within: "starlight-toc",
    why:
      'Starlight\'s "On this page" list sits in a fixed sidebar over the page, so axe reports its background as ' +
      "overlapped, and calls its one-letter entries too short to judge. The list takes the page's text, muted " +
      "text and accent on the page background, pairs that docs/design/book-tokens.json measures.",
  },
  {
    rule: "color-contrast",
    within: ".expressive-code figcaption",
    why:
      "A terminal frame's title shares its bar with three dots drawn as a pseudo-element, which axe cannot see " +
      "past. The title takes the panel's text colour on the panel background, a pair test/contrast.test.ts " +
      "measures.",
  },
];

/** Counts the undecided results by rule and picks out the ones no allow-list entry covers. */
export function sortUndecided(results: readonly Undecided[]): {
  readonly counts: ReadonlyMap<string, number>;
  readonly unexpected: readonly Undecided[];
} {
  const counts = new Map<string, number>();
  for (const result of results) counts.set(result.rule, (counts.get(result.rule) ?? 0) + 1);
  return { counts, unexpected: results.filter((result) => !result.allowed) };
}
