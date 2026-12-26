/** Whether the query of an address has every part that a pattern names, in any order. */
import { hasPairing } from "./pairing.js";
import type { StepBudget } from "./step-budget.js";
import { searchSteps, type Wildcard, wildcardMatches } from "./wildcard.js";

/** `name=` as `name`. A server gives both an empty value. */
export const withoutEmptyValue = (part: string): string => (/^[^=]+=$/.test(part) ? part.slice(0, -1) : part);
/** `name` as `name=`. */
export const withEmptyValue = (part: string): string => (part === "" || part.includes("=") ? part : `${part}=`);

/** A part of a pattern with a star in it. */
interface StarredPart {
  readonly text: string;
  readonly wildcard: Wildcard;
  /** The longest text between two stars, which a part of an address must hold. */
  readonly longest: string;
  /** How often the pattern names it. */
  readonly times: number;
}

/** The parts that a pattern's query names. */
export interface NamedParts {
  readonly count: number;
  /** Each part without a star, in its `name` form, and how often it is named. */
  readonly plain: ReadonlyMap<string, number>;
  readonly starred: readonly StarredPart[];
}

/**
 * The parts of an address's query, made for finding the few that a pattern matches without trying each. Parts that are
 * the same, or differ only as `name` and `name=` do, form a kind, because a pattern can't tell them apart.
 */
export interface QueryParts {
  readonly count: number;
  /** How many parts there are of each kind. */
  readonly sizes: readonly number[];
  /** Every way to write a part, with its kind. */
  readonly kindOf: ReadonlyMap<string, number>;
  /** The keys of `kindOf`, one after another in one text, and where each starts in it. */
  readonly forms: readonly string[];
  readonly allForms: string;
  readonly starts: readonly number[];
  /** The kinds already found for a starred part, by how many were asked for, because many patterns name the same one. */
  readonly found: Map<number, Map<string, readonly number[]>>;
}

function countEach(texts: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const text of texts) counts.set(text, (counts.get(text) ?? 0) + 1);
  return counts;
}

export function namedPartsOf(parts: readonly string[]): NamedParts {
  const isStarred = (part: string) => part.includes("*");
  return {
    count: parts.length,
    plain: countEach(parts.filter((part) => !isStarred(part)).map(withoutEmptyValue)),
    starred: [...countEach(parts.filter(isStarred))].map(([text, times]) => {
      const wildcard = text.split("*");
      const longest = wildcard.reduce((one, other) => (other.length > one.length ? other : one));
      return { text, wildcard, longest, times };
    }),
  };
}

export function queryPartsOf(parts: readonly string[]): QueryParts {
  const kinds = countEach(parts.map(withoutEmptyValue));
  const kindOf = new Map<string, number>();
  for (const [kind, text] of [...kinds.keys()].entries()) {
    kindOf.set(text, kind);
    kindOf.set(withEmptyValue(text), kind);
  }
  const forms = [...kindOf.keys()];
  const starts: number[] = [];
  let start = 0;
  for (const form of forms) {
    starts.push(start);
    start += form.length + 1;
  }
  return {
    count: parts.length,
    sizes: [...kinds.values()],
    kindOf,
    forms,
    allForms: forms.join("&"),
    starts,
    found: new Map(),
  };
}

/** Whether the query has a part of its own for each part the pattern names. The cheapest checks come first. */
export function hasEachPart(named: NamedParts, query: QueryParts, budget: StepBudget): boolean {
  budget.spend(1 + named.plain.size);
  if (query.count < named.count) return false;
  const taken = new Map<number, number>();
  for (const [text, times] of named.plain) {
    const kind = query.kindOf.get(text);
    if (kind === undefined || times > (query.sizes[kind] as number)) return false;
    taken.set(kind, times);
  }
  // Most addresses lack some part altogether, and one kind for each part shows that much sooner than all of them.
  if (named.starred.some((part) => kindsOf(part, query, 1, budget).length === 0)) return false;
  const roomOf = (kind: number): number => (query.sizes[kind] as number) - (taken.get(kind) ?? 0);
  const choosers: (readonly number[])[] = [];
  for (const part of named.starred) {
    const kinds = kindsOf(part, query, named.count, budget);
    // One is always free, whatever the other parts take.
    if (kinds.length === named.count) continue;
    budget.spend(kinds.length);
    const open = kinds.filter((kind) => roomOf(kind) > 0);
    for (let time = 0; time < part.times; time += 1) choosers.push(open);
  }
  return hasPairing(choosers, roomOf, budget);
}

/** The steps that a search takes beside those for the text it reads. */
const STEPS_TO_START_A_SEARCH = 10;

/**
 * At most `most` kinds of part that match. It searches all parts at once for the pattern's longest text, and compares
 * the pattern only with parts that hold it.
 */
function kindsOf(
  { text, wildcard, longest }: StarredPart,
  query: QueryParts,
  most: number,
  budget: StepBudget,
): readonly number[] {
  budget.spend(1);
  const byText = query.found.get(most) ?? new Map<string, readonly number[]>();
  query.found.set(most, byText);
  const known = byText.get(text);
  if (known !== undefined) return known;
  const { kindOf, forms, allForms, starts } = query;
  budget.spend(STEPS_TO_START_A_SEARCH);
  const kinds = new Set<number>();
  let next = 0;
  while (next < forms.length && kinds.size < most) {
    const from = starts[next] as number;
    const at = allForms.indexOf(longest, from);
    budget.spend(searchSteps((at < 0 ? allForms.length : at) - from));
    if (at < 0) break;
    // Often the very next form holds it, and then no search for the form is needed.
    const index = at < (starts[next + 1] ?? Number.POSITIVE_INFINITY) ? next : lastAtOrBefore(starts, at);
    const form = forms[index] as string;
    if (wildcardMatches(wildcard, form, budget)) kinds.add(kindOf.get(form) as number);
    next = index + 1;
  }
  const found = [...kinds];
  byText.set(text, found);
  return found;
}

/** The index of the last of some rising numbers that is at most `limit`. The first number always is. */
function lastAtOrBefore(numbers: readonly number[], limit: number): number {
  let [low, high] = [0, numbers.length - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((numbers[middle] as number) <= limit) low = middle;
    else high = middle - 1;
  }
  return low;
}
