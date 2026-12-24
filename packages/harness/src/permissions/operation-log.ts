/**
 * What a lease store remembers about one lease's operations: how many each day holds, and which calls were counted.
 * The memory store and the file store share it, so they can't disagree on when a day is used up.
 */
import type { LeaseOperation, LeaseReservation } from "./types.js";

/** The part of an operation that a store keeps. */
export type CountedOperation = Pick<LeaseOperation, "day" | "call">;

/** The counted operations of one lease, in the order they were added. */
export class OperationLog {
  readonly #perDay = new Map<string, number>();
  readonly #calls = new Set<string>();
  #length = 0;

  /** How many operations the log holds. */
  get length(): number {
    return this.#length;
  }

  add({ day, call }: CountedOperation): void {
    this.#perDay.set(day, (this.#perDay.get(day) ?? 0) + 1);
    this.#calls.add(call);
    this.#length += 1;
  }

  /** Where an operation stands: `reserved` when its call was counted on any day, and `open` when it still fits. */
  standing({ day, limit, call }: LeaseOperation): LeaseReservation | "open" {
    if (this.#calls.has(call)) return "reserved";
    return (this.#perDay.get(day) ?? 0) < limit ? "open" : "used_up";
  }
}
