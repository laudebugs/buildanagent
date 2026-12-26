/** The limit on the work that one decision may put into matching web addresses. */

/**
 * The most steps one decision may take. Nothing else runs in the process while it matches, and an agent chooses the
 * addresses, so hostile ones could stop it for minutes. Steps are counted and not time, so that every machine gives the
 * same answer. The slowest call found takes about a second to use them all. 200 rules with five starred parts each and
 * 800 short plain addresses use a seventeenth of them, but encoded addresses and rules with stars in the path use more.
 */
export const MOST_STEPS = 25_000_000;

/** Thrown when a decision has no steps left. It never leaves the web access of the call. */
export class OutOfSteps extends Error {}

/**
 * Counts the steps of one decision. The sum decides whether they run out, and the caller takes every step of a call
 * before it uses any answer, so the order of the rules and of the addresses makes no difference.
 */
export class StepBudget {
  #left = MOST_STEPS;

  spend(steps: number): void {
    this.#left -= steps;
    if (this.#left < 0) throw new OutOfSteps();
  }
}
