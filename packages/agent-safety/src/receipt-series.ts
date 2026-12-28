/** Checks a session's receipts together. Each names the one before it by its hash, so a missing one leaves a gap. */
import { type ReceiptCheck, receiptHash, type VerifyReceiptOptions, verifyReceipt } from "./receipt.js";
import type { SignedReceipt } from "./receipt-format.js";

/** The options of `verifyReceiptSeries()`. */
export interface VerifyReceiptSeriesOptions extends VerifyReceiptOptions {
  /** `receiptHash()` of the newest receipt you know of. With it, the check can tell when that receipt is missing. */
  readonly lastReceiptHash?: string;
}

/**
 * What is wrong with a series. `position` and `otherPosition` count from 0 in the list you passed. `invalid`: the
 * receipt fails `verifyReceipt()`, and `check` says why. `gap`: one or more receipts are missing right before this one.
 * `repeated`: the same receipt stands earlier in the list. `same_predecessor`: this receipt and an earlier one name
 * the same receipt before them, or both say that none came before. `other_session`: the receipt belongs to another
 * session than the first valid one. `last_missing`: no receipt has the hash `lastReceiptHash`.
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

/** The hash of a record that fails its check, or `undefined` when it has no JSON form. */
async function hashOfFailed(record: unknown): Promise<string | undefined> {
  try {
    // receiptHash() takes any JSON value, whatever its type says.
    return await receiptHash(record as SignedReceipt);
  } catch (error) {
    if (error instanceof RangeError) throw error;
    return undefined;
  }
}

/** What the walk needs of a receipt. The receipts themselves can be large, so they are not kept. */
interface Link {
  readonly hash: string;
  readonly sessionId: string;
  readonly previousReceiptHash: string | null;
}

/** Finds the problem of each valid receipt of one session in turn, and remembers what it has seen. */
class SeriesWalk {
  /** Every hash in the list. A record that fails counts too: when the next receipt names its hash, it isn't missing. */
  readonly #hashes: ReadonlySet<string | undefined>;
  readonly #positionByHash = new Map<string, number>();
  readonly #positionByPredecessor = new Map<string | null, number>();
  #sessionId: string | undefined;

  constructor(hashes: ReadonlySet<string | undefined>) {
    this.#hashes = hashes;
  }

  visit(position: number, link: Link): ReceiptSeriesProblem | undefined {
    const { hash, sessionId, previousReceiptHash: previous } = link;
    this.#sessionId ??= sessionId;
    if (sessionId !== this.#sessionId) return { problem: "other_session", position };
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
 * any order. It returns every problem it found, and never throws for a bad record, except as `verifyReceipt()` does.
 *
 * It can't count the receipts that a gap hides. It sees that the newest receipts are missing only when you pass
 * `lastReceiptHash`, and without it an empty list passes. It doesn't report two receipts with one `receiptId`, which
 * only the key's holder can sign, so tell receipts apart by their hash.
 */
export async function verifyReceiptSeries(
  records: readonly unknown[],
  options: VerifyReceiptSeriesOptions,
): Promise<ReceiptSeriesCheck> {
  const { verifier, lastReceiptHash } = options;
  // A hole becomes `undefined`, which fails its check, where flatMap() would skip it.
  const list = Array.from(records);
  const failures = new Map<number, ReceiptSeriesProblem>();
  const links = new Map<number, Link>();
  const hashes = new Set<string | undefined>();
  // One at a time, so that only one receipt's copy is in memory.
  for (const [position, record] of list.entries()) {
    const check = await verifyReceipt(record, { verifier });
    if (check.ok) {
      const { sessionId, previousReceiptHash } = check.receipt;
      links.set(position, { hash: check.hash, sessionId, previousReceiptHash });
      hashes.add(check.hash);
    } else {
      failures.set(position, { problem: "invalid", position, check });
      hashes.add(await hashOfFailed(record));
    }
  }
  const walk = new SeriesWalk(hashes);
  const problems = list.flatMap((_record, position): ReceiptSeriesProblem[] => {
    const link = links.get(position);
    const problem = link === undefined ? failures.get(position) : walk.visit(position, link);
    return problem === undefined ? [] : [problem];
  });
  if (lastReceiptHash !== undefined && !hashes.has(lastReceiptHash)) problems.push({ problem: "last_missing" });
  return problems.length === 0 ? { ok: true } : { ok: false, problems };
}
