/**
 * The app's functions that receipts need: `secrets`, the signer, `store` and `onError`. Each answer has a time limit, and
 * stopping the turn ends the wait, so no function of the app can hold a turn.
 */
import {
  type ReceiptFields,
  type SignedReceipt,
  type SignReceiptOptions,
  signReceipt,
} from "@buildanagent/agent-safety";
import { HarnessError, isHarnessError } from "../errors.js";
import { DEFAULT_RECEIPT_TIMEOUT_MS, type ReceiptFailure, type ReceiptSettings } from "./receipt-settings.js";

// How long the receipts of a turn that was already stopped may take in all. The person waits for the turn to end.
const STOPPED_TURN_MS = 1000;

const timeout = (what: string, why: string) =>
  new HarnessError("receipt_timeout", `receipts.${what} gave no answer ${why}, so the turn went on without it`);

/** Whether `error` says that a function of the app gave no answer in time. */
export const isReceiptTimeout = (error: unknown): boolean => isHarnessError(error) && error.code === "receipt_timeout";

/** What the waits of one turn share, its helpers' included, besides the limit of each. */
interface Waits {
  /** Stops the wait. */
  readonly signal?: AbortSignal | undefined;
  /** When a turn that was stopped before the writing began waits no longer. */
  readonly deadline?: number;
  /** The error of each function that gave no answer, by its name, so that the receipts after it don't wait too. */
  readonly unanswered: Map<string, unknown>;
}

/** The waits for a turn with `signal`, from now on. */
function waitsOf(signal: AbortSignal | undefined): Waits {
  const unanswered = new Map<string, unknown>();
  // The receipt of a stopped turn matters too, so a stop from before the writing ends no wait at once.
  return signal?.aborted === true ? { deadline: Date.now() + STOPPED_TURN_MS, unanswered } : { signal, unanswered };
}

/** The app's functions for as long as one writing of receipts takes. */
export class ReceiptHost {
  readonly settings: ReceiptSettings;
  readonly #waits: Waits;

  constructor(settings: ReceiptSettings, signal: AbortSignal | undefined, waits: Waits = waitsOf(signal)) {
    this.settings = settings;
    this.#waits = waits;
  }

  /** The functions of a helper's harness, whose receipts are written in the same time as this one's. */
  withSettings(settings: ReceiptSettings): ReceiptHost {
    return settings === this.settings ? this : new ReceiptHost(settings, undefined, this.#waits);
  }

  /** Whether the turn was stopped and no more time is left, so that no function of the app is called any more. */
  isOver(): boolean {
    const { signal, deadline } = this.#waits;
    return signal?.aborted === true || (deadline !== undefined && Date.now() >= deadline);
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
    const { unanswered } = this.#waits;
    if (unanswered.has(what)) throw unanswered.get(what);
    try {
      return await answer();
    } catch (error) {
      if (isReceiptTimeout(error)) unanswered.set(what, error);
      throw error;
    }
  }

  #limitMs(): number {
    const { timeoutMs = DEFAULT_RECEIPT_TIMEOUT_MS } = this.settings;
    const { deadline } = this.#waits;
    return deadline === undefined ? timeoutMs : Math.min(timeoutMs, deadline - Date.now());
  }

  #answerOf<T>(what: string, ask: () => T | Promise<T>, onLateAnswer?: (answer: T) => void): Promise<T> {
    const { signal } = this.#waits;
    const isOver = this.isOver();
    const limitMs = this.#limitMs();
    return new Promise<T>((resolve, reject) => {
      const stopped = () => endWait(timeout(what, "before the turn was stopped"));
      if (isOver) {
        reject(timeout(what, "before the turn was stopped"));
        return;
      }
      let isWaiting = true;
      const endWait = (error?: unknown) => {
        isWaiting = false;
        clearTimeout(timer);
        signal?.removeEventListener("abort", stopped);
        if (error !== undefined) reject(error);
      };
      const timer = setTimeout(() => endWait(timeout(what, `within ${limitMs} ms`)), limitMs);
      signal?.addEventListener("abort", stopped, { once: true });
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
