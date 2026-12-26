/** Matching a text against a pattern in which `*` stands for any run of characters. */
import type { StepBudget } from "./step-budget.js";

/** A pattern as the texts between its stars. */
export type Wildcard = readonly string[];

/** The characters that a search reads in the time of about one other step. */
const CHARS_IN_A_STEP = 4;

/** The steps of a search through so many characters. */
export const searchSteps = (chars: number): number => 1 + Math.floor(chars / CHARS_IN_A_STEP);

/**
 * Whether `text` matches the pattern, where a star is any run of characters. Each piece between two stars is taken at
 * the first place it fits after the one before it, and never tried again, so for a given pattern the time grows
 * linearly with the text.
 */
export function wildcardMatches(pattern: Wildcard, text: string, budget: StepBudget): boolean {
  budget.spend(1);
  const [first, last] = [pattern[0] as string, pattern.at(-1) as string];
  if (pattern.length === 1) return text === first;
  const end = text.length - last.length;
  if (end < first.length || !text.startsWith(first) || !text.endsWith(last)) return false;
  let from = first.length;
  for (let index = 1; index < pattern.length - 1; index += 1) {
    const piece = pattern[index] as string;
    const found = text.indexOf(piece, from);
    budget.spend(searchSteps((found < 0 ? text.length : found + piece.length) - from));
    if (found < 0 || found + piece.length > end) return false;
    from = found + piece.length;
  }
  return true;
}
