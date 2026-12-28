/**
 * What a lease store remembers about one lease's operations: which calls are counted, and on which day. The memory
 * store and the file store share it, so they can't disagree on when a day is used up.
 */
import type { LeaseOperation } from "./types.js";

/**
 * One record of the log. A `hold` says that a decision counts the call, and an `undo` that the same decision takes that
 * back. A call is counted while at least one decision holds it, so undoing one decision never uncounts another's call.
 */
export type LogRecord = Pick<LeaseOperation, "day" | "callKey" | "decisionId"> & { readonly kind: "hold" | "undo" };

/**
 * Where an operation stands. `held`: its decision holds the call. `counted`: only other decisions do. `open`: the call
 * is not counted and the day has room. `used_up`: the call is not counted and the day has none.
 */
export type Standing = "held" | "counted" | "open" | "used_up";

/** The records of one lease, in the order they were added. */
export class OperationLog {
  readonly #calls = new Map<string, { readonly day: string; readonly decisionIds: Set<string> }>();
  readonly #perDay = new Map<string, number>();
  #length = 0;

  /** How many records the log holds. */
  get length(): number {
    return this.#length;
  }

  add({ kind, day, callKey, decisionId }: LogRecord): void {
    this.#length += 1;
    const counted = this.#calls.get(callKey);
    if (kind === "undo") {
      if (counted?.decisionIds.delete(decisionId) && counted.decisionIds.size === 0) {
        this.#calls.delete(callKey);
        this.#count(counted.day, -1);
      }
      return;
    }
    if (counted !== undefined) {
      counted.decisionIds.add(decisionId);
      return;
    }
    this.#calls.set(callKey, { day, decisionIds: new Set([decisionId]) });
    this.#count(day, 1);
  }

  #count(day: string, change: 1 | -1): void {
    this.#perDay.set(day, (this.#perDay.get(day) ?? 0) + change);
  }

  standing({ day, limit, callKey, decisionId }: LeaseOperation): Standing {
    const counted = this.#calls.get(callKey);
    if (counted !== undefined) return counted.decisionIds.has(decisionId) ? "held" : "counted";
    return (this.#perDay.get(day) ?? 0) < limit ? "open" : "used_up";
  }
}

/** The record that `kind` writes for an operation. */
export const recordOf = (kind: LogRecord["kind"], { day, callKey, decisionId }: LeaseOperation): LogRecord => ({
  kind,
  day,
  callKey,
  decisionId,
});
