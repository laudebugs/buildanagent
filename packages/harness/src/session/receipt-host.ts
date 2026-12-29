/**
 * The app's functions that receipts need: `secrets`, the signer, `store` and `onError`. Each answer has a time limit, and
 * stopping the turn ends the wait soon, so no function of the app can hold a turn.
 */
import {
  type ReceiptFields,
  type SignedReceipt,
  type SignReceiptOptions,
  signReceipt,
} from "@buildanagent/agent-safety";
import { HarnessError, isHarnessError } from "../errors.js";
import { DEFAULT_RECEIPT_TIMEOUT_MS, type ReceiptFailure, type ReceiptSettings } from "./receipt-settings.js";

// How long the receipts of a turn may still take in all once a person stops it. The person waits for the turn to end.
const STOPPED_TURN_MS = 1000;

const timeout = (what: string, why: string) =>
  new HarnessError("receipt_timeout", `receipts.${what} gave no answer ${why}, so the turn went on without it`);

/** Whether `error` says that a function of the app gave no answer in time. */
export const isReceiptTimeout = (error: unknown): boolean => isHarnessError(error) && error.code === "receipt_timeout";

/** What every writing of receipts during one turn shares, its helpers' included, besides the limit of each wait. */
export interface TurnWaits {
  /** The error of each function that gave no answer, by its name, so that the receipts after it don't wait too. */
  readonly unanswered: Map<string, unknown>;
  /** How long the app's functions may still take in all once a person stops the turn. */
  leftMs: number;
  /** The writings that go on after the stop, and since when there is one. Time in which several do passes once. */
  readonly afterStop: { count: number; since: number };
}

export const newTurnWaits = (): TurnWaits => ({
  unanswered: new Map(),
  leftMs: STOPPED_TURN_MS,
  afterStop: { count: 0, since: 0 },
});

/**
 * Runs `write` with the app's functions for writing receipts during a turn. The receipt of a stopped turn matters too, so
 * a stop leaves them a second in all: from the stop, or from now for a turn that was stopped before.
 */
export async function withReceiptHost<T>(
  settings: ReceiptSettings,
  signal: AbortSignal | undefined,
  waits: TurnWaits,
  write: (host: ReceiptHost) => Promise<T>,
): Promise<T> {
  const end = new AbortController();
  const { afterStop } = waits;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isStopped = false;
  const endSoon = () => {
    isStopped = true;
    if (afterStop.count === 0) afterStop.since = Date.now();
    afterStop.count += 1;
    const leftMs = waits.leftMs - (Date.now() - afterStop.since);
    if (leftMs <= 0) end.abort();
    else timer = setTimeout(() => end.abort(), leftMs);
  };
  if (signal?.aborted === true) endSoon();
  else signal?.addEventListener("abort", endSoon, { once: true });
  try {
    return await write(new ReceiptHost(settings, end.signal, waits.unanswered));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", endSoon);
    if (isStopped) afterStop.count -= 1;
    if (isStopped && afterStop.count === 0) waits.leftMs -= Date.now() - afterStop.since;
  }
}

/** The app's functions for as long as one writing of receipts, or one turn, takes. */
export class ReceiptHost {
  readonly settings: ReceiptSettings;
  readonly #end: AbortSignal | undefined;
  readonly #unanswered: TurnWaits["unanswered"];

  /** `end` ends every wait at once. */
  constructor(
    settings: ReceiptSettings,
    end: AbortSignal | undefined,
    unanswered: TurnWaits["unanswered"] = new Map(),
  ) {
    this.settings = settings;
    this.#end = end;
    this.#unanswered = unanswered;
  }

  /** The functions of a helper's harness, whose receipts are written in the same time as this one's. */
  withSettings(settings: ReceiptSettings): ReceiptHost {
    return settings === this.settings ? this : new ReceiptHost(settings, this.#end, this.#unanswered);
  }

  /** Whether the turn was stopped and no more time is left, so that no function of the app is called any more. */
  isOver(): boolean {
    return this.#end?.aborted === true;
  }

  /** Tells the app of a failure. An error of its own is ignored, because it must not fail the turn. */
  report(failure: ReceiptFailure): void {
    try {
      const returned: unknown = this.settings.onError(failure);
      Promise.resolve(returned).catch(() => undefined);
    } catch {
      // The app's own report failed, and the turn must not.
    }
  }

  /** The known secrets. A turn needs them for each changed input, so it asks again after a wait without an answer. */
  async secrets(): Promise<readonly string[]> {
    const known: unknown = await this.#answerOf("secrets", () => this.settings.secrets());
    if (Array.isArray(known) && known.every((secret) => typeof secret === "string")) return known;
    throw new TypeError("receipts.secrets must return a list of texts, so nothing was written for a receipt");
  }

  /** The known secrets for receipts. Once `secrets` gave no answer, it isn't called again. */
  secretsForReceipts(): Promise<readonly string[]> {
    return this.#unlessUnanswered("secrets", () => this.secrets());
  }

  /** Signs a receipt. Once the signer gave no answer, it isn't called again. */
  sign(fields: ReceiptFields, options: SignReceiptOptions): Promise<SignedReceipt> {
    const answer = () => this.#answerOf("signer", () => signReceipt(fields, this.settings.signer, options));
    return this.#unlessUnanswered("signer", answer);
  }

  /**
   * Passes a receipt to the app's store and returns what the store gives back. An answer that comes after the wait has
   * ended goes to `onLateAnswer`. Once `store` gave no answer, it isn't called again.
   */
  store(receipt: SignedReceipt, onLateAnswer: (held: unknown) => void): Promise<unknown> {
    const answer = () => this.#answerOf<unknown>("store", () => this.settings.store(receipt), onLateAnswer);
    return this.#unlessUnanswered("store", answer);
  }

  async #unlessUnanswered<T>(what: string, answer: () => Promise<T>): Promise<T> {
    if (this.#unanswered.has(what)) throw this.#unanswered.get(what);
    try {
      return await answer();
    } catch (error) {
      if (isReceiptTimeout(error)) this.#unanswered.set(what, error);
      throw error;
    }
  }

  #answerOf<T>(what: string, ask: () => T | Promise<T>, onLateAnswer?: (answer: T) => void): Promise<T> {
    const end = this.#end;
    const isOver = this.isOver();
    const { timeoutMs = DEFAULT_RECEIPT_TIMEOUT_MS } = this.settings;
    return new Promise<T>((resolve, reject) => {
      const stopped = () => endWait(timeout(what, "before the stopped turn had to end"));
      if (isOver) {
        reject(timeout(what, "before the stopped turn had to end"));
        return;
      }
      let isWaiting = true;
      const endWait = (error?: unknown) => {
        isWaiting = false;
        clearTimeout(timer);
        end?.removeEventListener("abort", stopped);
        if (error !== undefined) reject(error);
      };
      const timer = setTimeout(() => endWait(timeout(what, `within ${timeoutMs} ms`)), timeoutMs);
      end?.addEventListener("abort", stopped, { once: true });
      const answer = (async () => ask())();
      answer.then(
        (value) => {
          if (!isWaiting) return onLateAnswer?.(value);
          endWait();
          resolve(value);
        },
        (error: unknown) => {
          if (isWaiting) endWait(error ?? new Error(`receipts.${what} failed without an error`));
        },
      );
    });
  }
}
