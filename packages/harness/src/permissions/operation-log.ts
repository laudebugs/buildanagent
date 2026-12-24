/**
 * What a lease store remembers about one lease's operations: which calls are counted, and on which day. The memory
 * store and the file store share it, so they can't disagree on when a day is used up.
 */
import type { LeaseOperation } from "./types.js";

/**
 * One record of the log. A `hold` says that a decision counts the call, and an `undo` that the same decision takes that
 * back. A call is counted while at least one decision holds it, so undoing one decision never uncounts another's call.
 */
export type LogRecord = Pick<LeaseOperation, "day" | "call" | "decision"> & { readonly kind: "hold" | "undo" };

/**
 * Where an operation stands. `held`: its decision holds the call. `counted`: only other decisions do. `open`: the call
 * is not counted and the day has room. `used_up`: the call is not counted and the day has none.
 */
export type Standing = "held" | "counted" | "open" | "used_up";

/** The records of one lease, in the order they were added. */
export class OperationLog {
  readonly #calls = new Map<string, { readonly day: string; readonly decisions: Set<string> }>();
  readonly #perDay = new Map<string, number>();
  #length = 0;

  /** How many records the log holds. */
  get length(): number {
    return this.#length;
  }

  add({ kind, day, call, decision }: LogRecord): void {
    this.#length += 1;
    const counted = this.#calls.get(call);
    if (kind === "undo") {
      if (counted?.decisions.delete(decision) && counted.decisions.size === 0) {
        this.#calls.delete(call);
        this.#count(counted.day, -1);
      }
      return;
    }
    if (counted !== undefined) {
      counted.decisions.add(decision);
      return;
    }
    this.#calls.set(call, { day, decisions: new Set([decision]) });
    this.#count(day, 1);
  }

  #count(day: string, change: 1 | -1): void {
    this.#perDay.set(day, (this.#perDay.get(day) ?? 0) + change);
  }

  standing({ day, limit, call, decision }: LeaseOperation): Standing {
    const counted = this.#calls.get(call);
    if (counted !== undefined) return counted.decisions.has(decision) ? "held" : "counted";
    return (this.#perDay.get(day) ?? 0) < limit ? "open" : "used_up";
  }
}

/** The record that `kind` writes for an operation. */
export const recordOf = (kind: LogRecord["kind"], { day, call, decision }: LeaseOperation): LogRecord => ({
  kind,
  day,
  call,
  decision,
});
