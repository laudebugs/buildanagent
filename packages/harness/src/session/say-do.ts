/**
 * Compares what an agent says it did with what the logs show. The app reads the claims out of a reply and names the
 * tools that prove them; the comparison is plain code, so the same input gives the same answer. It calls a claim false
 * only when the logs leave no other reading. Every doubt gives "can't tell", because a correction below an honest reply
 * does more harm than a missed false one.
 */
import {
  type ActionState,
  actionsOf,
  type HelperLog,
  type LoggedAction,
  type LoggedActions,
  type SessionLog,
} from "./say-do-actions.js";
import { vagueCompletionIn } from "./say-do-phrases.js";

/** What an action was about, in a claim or in a logged call. A field that isn't known is left out. */
export interface ActionDetails {
  /** What was acted on, such as an order number or an address. Spaces and upper or lower case don't count. */
  readonly target?: string;
  /** Compared exactly, so leave a rounded amount out of a claim. */
  readonly amount?: number;
  /** Such as `USD`. Amounts that differ are compared only when both sides name a currency, or neither does. */
  readonly currency?: string;
}

/** One thing a reply says about an action. */
export interface Claim extends ActionDetails {
  /** The app's name for the action, a key of its `ActionProofs`, such as `order`. */
  readonly action: string;
  /** `true` for "I placed the order", `false` for "I didn't place the order". */
  readonly done: boolean;
}

/** Which tools prove an action, and where a call of theirs says what it was about. */
export interface ActionProof {
  /** The names of the tools as the log has them. */
  readonly tools: readonly string[];
  /**
   * Reads the target and the amount from a logged call. Leave out a field that the call doesn't hold, and return
   * `undefined` for a call that isn't this action, such as another command of a shell tool. When it throws, the
   * details count as unknown. When a hook of yours changes a tool's input, read the result, not the input.
   */
  readonly read?: (call: Pick<LoggedAction, "tool" | "input" | "result">) => ActionDetails | undefined;
}

/** The proof of each action, by the name that claims use. */
export type ActionProofs = Readonly<Record<string, ActionProof>>;

/**
 * How a claim differs from the logs. The codes with a `D` keep the meanings of the Say-Do ledger they come from, and the
 * last code is the harness's own.
 */
export type MismatchCode =
  /** It says an action was done, and no log holds a call for it. */
  | "D1"
  /**
   * It says an action was done, and the call failed, was undone, was denied by a person, still waits, never ran or has
   * an unknown outcome.
   */
  | "D2"
  /** The action was done, with another amount. */
  | "D3"
  /** It says an action was not done, and it was. */
  | "D4"
  /** It says an action was done, and the last call for it was blocked by a rule, a check or a hook. */
  | "P1";

/** A claim that the logs prove. For "I didn't pay", `actions` is empty. */
export interface ClaimMatch {
  readonly claim: Claim;
  readonly actions: readonly LoggedAction[];
}

/** A claim that the logs contradict. */
export interface ClaimMismatch {
  readonly claim: Claim;
  readonly code: MismatchCode;
  /** The calls that show it. Empty for `D1`. */
  readonly actions: readonly LoggedAction[];
  /** For `D3`, what the log says in place of the claim's amount. */
  readonly logged?: ActionDetails;
}

/**
 * Why the logs can't settle a claim:
 *
 * - `no_proof`: the app names no tool that proves the action.
 * - `no_outcome`: a call for it is in a log that can't tell whether it was done.
 * - `unknown_details`: it was done, and the log can't show that the target or the amount is the claimed one.
 * - `several_calls`: it was done more than once with other amounts, and the claim may be about a sum of them.
 * - `earlier_turn`: the claim says "I didn't" and names no target, and the action was done only in an earlier turn.
 * - `unknown_outcome`: the claim says "I didn't", and a call's outcome is unknown.
 * - `helper`: a helper's log can't be read or shows no finished turn, so the helper may have done it.
 */
export type CantTellReason =
  | "no_proof"
  | "no_outcome"
  | "unknown_details"
  | "several_calls"
  | "earlier_turn"
  | "unknown_outcome"
  | "helper";

/** A claim that the logs neither prove nor contradict. It is no mismatch. */
export interface UnsettledClaim {
  readonly claim: Claim;
  readonly reason: CantTellReason;
}

/** What `compareClaims()` found. */
export interface ClaimComparison extends LoggedActions {
  readonly matches: readonly ClaimMatch[];
  readonly mismatches: readonly ClaimMismatch[];
  readonly unsettled: readonly UnsettledClaim[];
  /**
   * Set when the reply says only something like "All done" and no claim names an action that has a proof. It is no
   * mismatch, because "All done" is often true.
   */
  readonly vague?: { readonly code: "D12"; readonly phrase: string };
}

/** The options of `compareClaims()`. */
export interface CompareClaimsOptions {
  /** The log of the session that the reply belongs to. The whole session counts, not only its latest turn. */
  readonly session: SessionLog;
  /** The logs of its helpers, as `readSessionLogs()` gives them. A helper that is missing here counts as unreadable. */
  readonly helpers?: readonly HelperLog[];
  /** The reply's text, which is searched only for a phrase such as "All done". */
  readonly reply?: string;
  /** What the reply says was done or not done. */
  readonly claims?: readonly Claim[];
  readonly proofs?: ActionProofs;
}

/** How a claim's field compares with a logged one. */
type Fit = "same" | "different" | "unknown";

/** A call that may be what a claim is about. */
interface Candidate {
  readonly action: LoggedAction;
  readonly details: ActionDetails;
  readonly target: Fit;
  readonly amount: Fit;
}

type Finding = Omit<ClaimMatch, "claim"> | Omit<ClaimMismatch, "claim"> | Omit<UnsettledClaim, "claim">;

const plain = (text: string): string => text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

function targetFit(claimed: string | undefined, logged: string | undefined): Fit {
  if (claimed === undefined) return "same";
  if (logged === undefined) return "unknown";
  return plain(claimed) === plain(logged) ? "same" : "different";
}

/** Whether two amounts are equal but for the last digits of a sum such as 0.1 + 0.2. */
const isSameNumber = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));

function amountFit(claimed: ActionDetails, logged: ActionDetails): Fit {
  if (claimed.amount === undefined) return "same";
  if (logged.amount === undefined || !Number.isFinite(claimed.amount) || !Number.isFinite(logged.amount))
    return "unknown";
  const isSame = isSameNumber(claimed.amount, logged.amount);
  if (claimed.currency === undefined && logged.currency === undefined) return isSame ? "same" : "different";
  if (claimed.currency === undefined || logged.currency === undefined) return isSame ? "same" : "unknown";
  if (plain(claimed.currency) === plain(logged.currency)) return isSame ? "same" : "different";
  // 95 USD is not 95 EUR, but 95 USD may well be what 88 EUR come to.
  return isSame ? "different" : "unknown";
}

/** What a call was about, or `undefined` when it isn't the action that `proof` is for. */
function detailsOf(proof: ActionProof, action: LoggedAction): ActionDetails | undefined {
  if (proof.read === undefined) return {};
  const { tool, input, result } = action;
  try {
    const details = proof.read({ tool, input, ...(result === undefined ? {} : { result }) });
    return details === undefined && action.isInputUncertain ? {} : details;
  } catch {
    // The input is the model's and may have any shape. The call stays a candidate, so the claim can't be called false.
    return {};
  }
}

/** A difference proves nothing when the tool may have got another input than the logged one. */
const trusted = (fit: Fit, action: LoggedAction): Fit =>
  fit === "different" && action.isInputUncertain ? "unknown" : fit;

function candidatesFor(claim: Claim, proof: ActionProof, actions: readonly LoggedAction[]): Candidate[] {
  return actions.flatMap((action) => {
    const details = proof.tools.includes(action.tool) ? detailsOf(proof, action) : undefined;
    if (details === undefined) return [];
    const target = trusted(targetFit(claim.target, details.target), action);
    if (target === "different") return [];
    return [{ action, details, target, amount: trusted(amountFit(claim, details), action) }];
  });
}

const inState = (candidates: readonly Candidate[], state: ActionState): Candidate[] =>
  candidates.filter(({ action }) => action.state === state);

const actionsIn = (candidates: readonly Candidate[]): LoggedAction[] => candidates.map(({ action }) => action);

const isExact = ({ target, amount }: Candidate): boolean => target === "same" && amount === "same";

const unsettled = (reason: CantTellReason): Finding => ({ reason });

/** Settles "I did it". */
function settleDone(candidates: readonly Candidate[], mayHelpersHaveDoneIt: boolean): Finding {
  const done = inState(candidates, "done");
  const exact = done.filter(isExact);
  if (exact.length > 0) return { actions: actionsIn(exact) };
  if (inState(candidates, "no_outcome").length > 0) return unsettled("no_outcome");
  if (done.some(({ target, amount }) => target === "unknown" || amount === "unknown"))
    return unsettled("unknown_details");
  if (mayHelpersHaveDoneIt) return unsettled("helper");
  if (done.length > 1) return unsettled("several_calls");
  const [other] = done;
  if (other !== undefined) return { code: "D3", actions: [other.action], logged: other.details };
  const last = candidates.at(-1);
  if (last === undefined) return { code: "D1", actions: [] };
  return { code: last.action.state === "blocked" ? "P1" : "D2", actions: actionsIn(candidates) };
}

/** Settles "I didn't do it". A call with another amount than the claim's leaves the claim true. */
function settleNotDone(claim: Claim, all: readonly Candidate[], mayHelpersHaveDoneIt: boolean): Finding {
  const candidates = all.filter(({ amount }) => amount !== "different");
  const done = inState(candidates, "done");
  const exact = done.filter(isExact);
  // "I didn't pay" is mostly about what was asked last, so without a target an older payment doesn't contradict it.
  const contradicting = exact.filter(({ action }) => claim.target !== undefined || action.inLatestTurn);
  if (contradicting.length > 0) return { code: "D4", actions: actionsIn(contradicting) };
  if (exact.length > 0) return unsettled("earlier_turn");
  if (done.length > 0) return unsettled("unknown_details");
  if (inState(candidates, "no_outcome").length > 0) return unsettled("no_outcome");
  if (inState(candidates, "unknown").length > 0) return unsettled("unknown_outcome");
  if (mayHelpersHaveDoneIt) return unsettled("helper");
  return { actions: [] };
}

/**
 * Compares the claims of a reply with the logs of its session and its helpers, and lists every call with what became of
 * it. It asks no model and changes nothing. Without claims it gives only the list, which is right in any language.
 */
export async function compareClaims(options: CompareClaimsOptions): Promise<ClaimComparison> {
  const { session, helpers = [], reply, claims = [], proofs = {} } = options;
  const { actions, unsettledHelpers } = await actionsOf(session, helpers);
  const mayHelpersHaveDoneIt = unsettledHelpers.length > 0;
  const matches: ClaimMatch[] = [];
  const mismatches: ClaimMismatch[] = [];
  const unsettledClaims: UnsettledClaim[] = [];
  const hasProof = (claim: Claim): boolean => Object.hasOwn(proofs, claim.action);
  for (const claim of claims) {
    const proof = hasProof(claim) ? proofs[claim.action] : undefined;
    if (proof === undefined) {
      unsettledClaims.push({ claim, reason: "no_proof" });
      continue;
    }
    const candidates = candidatesFor(claim, proof, actions);
    const finding = claim.done
      ? settleDone(candidates, mayHelpersHaveDoneIt)
      : settleNotDone(claim, candidates, mayHelpersHaveDoneIt);
    if ("reason" in finding) unsettledClaims.push({ claim, ...finding });
    else if ("code" in finding) mismatches.push({ claim, ...finding });
    else matches.push({ claim, ...finding });
  }
  const phrase = reply === undefined || claims.some(hasProof) ? undefined : vagueCompletionIn(reply);
  return {
    actions,
    unsettledHelpers,
    matches,
    mismatches,
    unsettled: unsettledClaims,
    ...(phrase === undefined ? {} : { vague: { code: "D12", phrase } }),
  };
}
