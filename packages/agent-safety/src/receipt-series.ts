/** Checks a session's receipts together. Each names the one before it by its hash, so a missing one leaves a gap. */
import { type ReceiptCheck, receiptHash, type VerifyReceiptOptions, verifyReceipt } from "./receipt.js";
import type { SignedReceipt } from "./receipt-format.js";

/** The options of `verifyReceiptSeries()`. */
export interface VerifyReceiptSeriesOptions extends VerifyReceiptOptions {
  /** `receiptHash()` of the newest receipt you know of. With it, the check can tell when that receipt is missing. */
  readonly lastHash?: string;
}

/**
 * What is wrong with a series. `position` and `otherPosition` count from 0 in the list you passed. `invalid`: the
 * receipt fails `verifyReceipt()`, and `check` says why. `gap`: one or more receipts are missing right before this one.
 * `repeated`: the same receipt stands earlier in the list. `same_predecessor`: this receipt and an earlier one name
 * the same receipt before them, or both say that none came before. `other_session`: the receipt belongs to another
 * session than the first valid one. `last_missing`: no receipt has the hash `lastHash`.
 */
export type ReceiptSeriesProblem =
  | {
      readonly problem: "invalid";
      readonly position: number;
      readonly check: Extract<ReceiptCheck, { readonly ok: false }>;
    }
  | { readonly problem: "gap" | "other_session"; readonly position: number }
  | {
      readonly problem: "repeated" | "same_predecessor";
      readonly position: number;
      readonly otherPosition: number;
    }
  | { readonly problem: "last_missing" };

/** What `verifyReceiptSeries()` returns: that the series is whole, or every problem in it, in the list's order. */
export type ReceiptSeriesCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly problems: readonly ReceiptSeriesProblem[] };

/** The record's hash, or `undefined` when it has no JSON form. */
async function hashOf(record: unknown): Promise<string | undefined> {
  try {
    return await receiptHash(record as SignedReceipt);
  } catch {
    return undefined;
  }
}

/** Finds the problem of each valid receipt of one session in turn, and remembers what it has seen. */
class SeriesWalk {
  /** Every hash in the list. A record that fails counts too: when the next receipt names its hash, it isn't missing. */
  readonly #hashes: ReadonlySet<string | undefined>;
  readonly #positionByHash = new Map<string, number>();
  readonly #positionByPredecessor = new Map<string | null, number>();
  #sessionId: string | undefined;

  constructor(hashes: readonly (string | undefined)[]) {
    this.#hashes = new Set(hashes);
  }

  next(position: number, hash: string, receipt: SignedReceipt): ReceiptSeriesProblem | undefined {
    const { previousReceiptHash: previous } = receipt;
    this.#sessionId ??= receipt.sessionId;
    if (receipt.sessionId !== this.#sessionId) return { problem: "other_session", position };
    const twin = this.#positionByHash.get(hash);
    if (twin !== undefined) return { problem: "repeated", position, otherPosition: twin };
    this.#positionByHash.set(hash, position);
    const sibling = this.#positionByPredecessor.get(previous);
    if (sibling !== undefined) return { problem: "same_predecessor", position, otherPosition: sibling };
    this.#positionByPredecessor.set(previous, position);
    return previous === null || this.#hashes.has(previous) ? undefined : { problem: "gap", position };
  }
}

/**
 * Checks each receipt of one session with `verifyReceipt()`, and that none is missing between them. The list may be in
 * any order. It returns every problem it found, and never throws for a bad record.
 *
 * It can't count the receipts that a gap hides. It sees that the newest receipts are missing only when you pass
 * `lastHash`, and without it an empty list passes.
 */
export async function verifyReceiptSeries(
  records: readonly unknown[],
  options: VerifyReceiptSeriesOptions,
): Promise<ReceiptSeriesCheck> {
  const { verifier, lastHash } = options;
  const checks = await Promise.all(records.map((record) => verifyReceipt(record, { verifier })));
  const hashes = await Promise.all(records.map(hashOf));
  const walk = new SeriesWalk(hashes);
  const problems = checks.flatMap((check, position): ReceiptSeriesProblem[] => {
    const problem = check.ok
      ? walk.next(position, check.hash, check.receipt)
      : ({ problem: "invalid", position, check } as const);
    return problem === undefined ? [] : [problem];
  });
  if (lastHash !== undefined && !hashes.includes(lastHash)) problems.push({ problem: "last_missing" });
  return problems.length === 0 ? { ok: true } : { ok: false, problems };
}
