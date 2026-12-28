/** Checks and copies that the signed records share: the lease in lease.ts and the receipt in receipt.ts. */
import { canonicalJson } from "./hash.js";

export const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/** Whether a value is a UTC timestamp exactly as `Date.prototype.toISOString()` writes it. */
export function isTimestamp(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The first key of `record` that isn't in `known`. */
export const unknownKey = (record: Record<string, unknown>, known: readonly string[]): string | undefined =>
  Object.keys(record).find((key) => !known.includes(key));

/**
 * A plain copy of a JSON value, each property read once, so a getter can't show the signature and a check two values.
 */
export const snapshot = (value: unknown): unknown => JSON.parse(canonicalJson(value));

/** Runs `read`, or returns `undefined` when it throws. */
export function attempt<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}
