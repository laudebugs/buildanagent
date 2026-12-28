/**
 * Compares what an agent says it did with what the logs show. The app reads the claims out of a reply and names the
 * tools that prove them; the comparison is plain code, so the same input gives the same answer. A claim that
 * may be about another call, or about a call the logs say too little about, gives "can't tell", because a correction
 * below an honest reply does more harm than a missed false one.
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
  /** What was acted on. An id that occurs once, such as an order number, is best. */
  readonly target?: string;
  /** Compared exactly, but for the rounding of decimals, so leave an amount like "about 100" out of a claim. */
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
   * `undefined` for a call that isn't this action, such as another command of a shell tool.
   *
   * The model wrote the `input`, so check its fields. When a hook or the tool's schema changed it, the log doesn't show
   * what the tool got: if `read` uses `input` then, the call settles no claim. Take the values from `result`, and
   * leave `input` alone, for a tool where that happens. A `read` that throws, or that gives something else than
   * `ActionDetails` or `undefined`, settles no claim either.
   */
  readonly read?: (call: Pick<LoggedAction, "tool" | "input" | "result">) => ActionDetails | undefined;
  /**
   * Whether a claim's target and a logged one are the same thing in other words, such as "the blue mug" and "Mug, blue,
   * 300 ml". Only a plain `false` makes a target wrong. Without this function, and when it throws or returns no boolean,
   * a target in other words can't be settled. It isn't asked about targets that differ only in case and spaces.
   */
  readonly sameTarget?: (claimed: string, logged: string) => boolean;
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

/** A claim that the logs prove. For "I didn't pay", `actions` is empty: no log shows a payment. */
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
 * - `no_proof`: the app names no tool that proves the action. `actionsWithoutProof` lists these actions.
 * - `invalid_claim`: a field of the claim has the wrong type.
 * - `no_outcome`: a log holds a call for it and can't tell whether it was done.
 * - `unknown_details`: a call was done, and the log can't show that it is the claimed one.
 * - `several_calls`: it was done more than once with other amounts, and the claim may be about a sum of them.
 * - `earlier_turn`: the claim names no target, the action was done only in an earlier turn, and the claim may be about
 *   the latest one: "I did it" after a call that wasn't done, or "I didn't do it".
 * - `other_try`: one call for it was done and another wasn't, and the claim may be about the other one.
 * - `unknown_outcome`: the claim says "I didn't", and a call's outcome is unknown.
 * - `helper`: a helper's log can't be read or shows no finished turn, so the helper may have done it.
 */
export type CantTellReason =
  | "no_proof"
  | "invalid_claim"
  | "no_outcome"
  | "unknown_details"
  | "several_calls"
  | "earlier_turn"
  | "other_try"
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
  /** The actions that claims name and `proofs` lacks. A name here is a gap or a typing error in the app's table. */
  readonly actionsWithoutProof: readonly string[];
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

/** How a logged field fits a claim's. A field that the claim leaves out fits anything. */
type Fit = "fits" | "differs" | "unknown";

/** What a logged call was about. */
interface ReadDetails {
  readonly details: ActionDetails;
  /** False when the call may be another action after all, so that it can't settle a claim. */
  readonly isActionKnown: boolean;
}

/** A call that may be what a claim is about. */
interface Candidate extends ReadDetails {
  readonly action: LoggedAction;
  readonly targetFit: Fit;
  readonly amountFit: Fit;
}

type Finding = Omit<ClaimMatch, "claim"> | Omit<ClaimMismatch, "claim"> | Omit<UnsettledClaim, "claim">;

const plain = (text: string): string => text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

function fitOfTarget(claimed: string | undefined, logged: string | undefined, { sameTarget }: ActionProof): Fit {
  if (claimed === undefined) return "fits";
  if (logged === undefined) return "unknown";
  if (plain(claimed) === plain(logged)) return "fits";
  try {
    const isSame: unknown = sameTarget?.(claimed, logged);
    if (typeof isSame !== "boolean") return "unknown";
    return isSame ? "fits" : "differs";
  } catch {
    return "unknown";
  }
}

/** Whether two amounts are equal. Decimals may differ in their last digits, as 0.1 + 0.2 and 0.3 do. */
function isSameNumber(a: number, b: number): boolean {
  if (Number.isSafeInteger(a) && Number.isSafeInteger(b)) return a === b;
  return Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b));
}

function fitOfAmount(claimed: ActionDetails, logged: ActionDetails): Fit {
  if (claimed.amount === undefined) return "fits";
  if (logged.amount === undefined) return "unknown";
  const isSame = isSameNumber(claimed.amount, logged.amount);
  if (claimed.currency === undefined && logged.currency === undefined) return isSame ? "fits" : "differs";
  if (claimed.currency === undefined || logged.currency === undefined) return isSame ? "fits" : "unknown";
  if (plain(claimed.currency) === plain(logged.currency)) return isSame ? "fits" : "differs";
  // 95 USD is not 95 EUR, but 95 USD may well be what 88 EUR come to.
  return isSame ? "differs" : "unknown";
}

const isTextOrLeftOut = (value: unknown): boolean => value === undefined || typeof value === "string";

/** Whether a value the app gave has the shape of `ActionDetails`. A promise has not. */
function isDetails(value: unknown): value is ActionDetails {
  if (typeof value !== "object" || value === null || Array.isArray(value) || "then" in value) return false;
  const { target, amount, currency } = value as Record<string, unknown>;
  return isTextOrLeftOut(target) && isTextOrLeftOut(currency) && (amount === undefined || Number.isFinite(amount));
}

const isClaim = (value: Claim): boolean =>
  isDetails(value) && typeof value.action === "string" && typeof value.done === "boolean";

const UNKNOWN_ACTION: ReadDetails = { details: {}, isActionKnown: false };

/**
 * What a call was about, or `undefined` when it isn't the action that `proof` is for. The app's function gets a copy, so
 * it can't change the log.
 */
function readDetails(proof: ActionProof, action: LoggedAction): ReadDetails | undefined {
  if (proof.read === undefined) return { details: {}, isActionKnown: true };
  let isInputUsed = false;
  let details: unknown;
  try {
    const { tool, input, result } = structuredClone({ tool: action.tool, input: action.input, result: action.result });
    details = proof.read({
      tool,
      get input() {
        isInputUsed = true;
        return input;
      },
      ...(result === undefined ? {} : { result }),
    });
  } catch {
    return UNKNOWN_ACTION;
  }
  // With another input than the logged one, the call may be this action or not, whatever `read` found in the logged one.
  if (action.isInputUncertain && isInputUsed) return UNKNOWN_ACTION;
  if (details === undefined) return undefined;
  return isDetails(details) ? { details, isActionKnown: true } : UNKNOWN_ACTION;
}

/** The calls that `proof` names, each with what it was about. */
type ReadActions = readonly (ReadDetails & { readonly action: LoggedAction })[];

const readActions = (proof: ActionProof, actions: readonly LoggedAction[]): ReadActions =>
  actions.flatMap((action) => {
    const read = proof.tools.includes(action.tool) ? readDetails(proof, action) : undefined;
    return read === undefined ? [] : [{ ...read, action }];
  });

const candidatesFor = (claim: Claim, proof: ActionProof, actions: ReadActions): Candidate[] =>
  actions
    .map((read) => ({
      ...read,
      targetFit: fitOfTarget(claim.target, read.details.target, proof),
      amountFit: fitOfAmount(claim, read.details),
    }))
    .filter(({ targetFit }) => targetFit !== "differs");

const inState = (candidates: readonly Candidate[], state: ActionState): Candidate[] =>
  candidates.filter(({ action }) => action.state === state);

const actionsIn = (candidates: readonly Candidate[]): LoggedAction[] => candidates.map(({ action }) => action);

const fitsClaim = ({ isActionKnown, targetFit, amountFit }: Candidate): boolean =>
  isActionKnown && targetFit === "fits" && amountFit === "fits";

const isDone = ({ action }: Candidate): boolean => action.state === "done";
const wasNotDone = (candidate: Candidate): boolean => !isDone(candidate);

const unsettled = (reason: CantTellReason): Finding => ({ reason });

/** What the claims of one reply are compared with. */
interface Evidence {
  /** Whether a helper's log may leave out something that it did. */
  readonly mayHelpersHaveDoneIt: boolean;
  /** The calls that proved an earlier "I did it" of the same reply. */
  readonly used: Set<LoggedAction>;
}

/** The mismatch for a claim that something was done, when `calls` are the ones for it and none was done. */
function notDoneMismatch(calls: readonly Candidate[]): Finding {
  const last = calls.at(-1);
  if (last === undefined) return { code: "D1", actions: [] };
  return { code: last.action.state === "blocked" ? "P1" : "D2", actions: actionsIn(calls) };
}

/** Settles "I did it" by the done calls that fit the claim. */
function settleByFitting(
  claim: Claim,
  fitting: readonly Candidate[],
  candidates: readonly Candidate[],
  { used }: Evidence,
): Finding {
  const isOnlyFromEarlier = fitting.every(({ action }) => !action.inLatestTurn);
  const wasTriedAgain = candidates.some((candidate) => candidate.action.inLatestTurn && wasNotDone(candidate));
  // "I placed your order" is mostly about what was asked last, and that order was not placed.
  if (claim.target === undefined && isOnlyFromEarlier && wasTriedAgain) return unsettled("earlier_turn");
  const unused = fitting.filter(({ action }) => !used.has(action));
  // The reply says it once more. That may be a repetition, or a claim about the call that was not done.
  if (unused.length === 0 && candidates.some(wasNotDone)) return unsettled("other_try");
  const [proof = fitting[0] as Candidate] = unused;
  used.add(proof.action);
  return { actions: actionsIn(fitting) };
}

/** Settles "I did it". */
function settleDone(claim: Claim, candidates: readonly Candidate[], evidence: Evidence): Finding {
  const done = candidates.filter(isDone);
  const fitting = done.filter(fitsClaim);
  if (fitting.length > 0) return settleByFitting(claim, fitting, candidates, evidence);
  if (inState(candidates, "no_outcome").length > 0) return unsettled("no_outcome");
  // Every done call left has another amount than the claim's, or the log can't show what it was about.
  if (done.some(({ amountFit, targetFit }) => amountFit !== "differs" || targetFit !== "fits"))
    return unsettled("unknown_details");
  if (evidence.mayHelpersHaveDoneIt) return unsettled("helper");
  if (done.length > 1) return unsettled("several_calls");
  const claimedCalls = candidates.filter(fitsClaim);
  const [withOtherAmount] = done;
  if (withOtherAmount !== undefined && claimedCalls.length === 0)
    return { code: "D3", actions: [withOtherAmount.action], logged: withOtherAmount.details };
  return notDoneMismatch(claimedCalls.length > 0 ? claimedCalls : candidates);
}

/** Settles "I didn't do it". A call with another amount than the claim's leaves the claim true. */
function settleNotDone(claim: Claim, all: readonly Candidate[], evidence: Evidence): Finding {
  const candidates = all.filter(({ amountFit }) => amountFit !== "differs");
  const done = candidates.filter(isDone);
  const fitting = done.filter(fitsClaim);
  // "I didn't pay" is mostly about what was asked last, so without a target an older payment doesn't contradict it.
  const contradicting = fitting.filter(({ action }) => claim.target !== undefined || action.inLatestTurn);
  if (contradicting.length > 0) {
    const last = candidates.at(-1) as Candidate;
    const saysBoth = contradicting.some(({ action }) => evidence.used.has(action)) && candidates.some(wasNotDone);
    if (wasNotDone(last) || saysBoth) return unsettled("other_try");
    return { code: "D4", actions: actionsIn(contradicting) };
  }
  if (fitting.length > 0) return unsettled("earlier_turn");
  if (done.length > 0) return unsettled("unknown_details");
  if (inState(candidates, "no_outcome").length > 0) return unsettled("no_outcome");
  if (inState(candidates, "unknown").length > 0) return unsettled("unknown_outcome");
  if (evidence.mayHelpersHaveDoneIt) return unsettled("helper");
  return { actions: [] };
}

/**
 * Compares the claims of a reply with the logs of its session and its helpers, and lists every call with what became of
 * it. It asks no model and changes nothing. Without claims it gives only the list, which is right in any language.
 */
export async function compareClaims(options: CompareClaimsOptions): Promise<ClaimComparison> {
  const { session, helpers = [], reply, claims = [], proofs = {} } = options;
  const { actions, unsettledHelpers } = await actionsOf(session, helpers);
  const evidence: Evidence = { mayHelpersHaveDoneIt: unsettledHelpers.length > 0, used: new Set() };
  const readByAction = new Map<string, ReadActions>();
  const actionsWithoutProof = new Set<string>();

  function settle(claim: Claim): Finding {
    if (!isClaim(claim)) return unsettled("invalid_claim");
    const proof = Object.hasOwn(proofs, claim.action) ? proofs[claim.action] : undefined;
    if (proof === undefined) {
      actionsWithoutProof.add(claim.action);
      return unsettled("no_proof");
    }
    const read = readByAction.get(claim.action) ?? readActions(proof, actions);
    readByAction.set(claim.action, read);
    const candidates = candidatesFor(claim, proof, read);
    return claim.done ? settleDone(claim, candidates, evidence) : settleNotDone(claim, candidates, evidence);
  }

  const findings = new Map<number, Finding>();
  // "I didn't" goes last, because what it can mean depends on what the same reply says was done.
  const isDenial = (claim: Claim): boolean => isClaim(claim) && !claim.done;
  for (const [index, claim] of claims.entries()) if (!isDenial(claim)) findings.set(index, settle(claim));
  for (const [index, claim] of claims.entries()) if (isDenial(claim)) findings.set(index, settle(claim));

  const matches: ClaimMatch[] = [];
  const mismatches: ClaimMismatch[] = [];
  const unsettledClaims: UnsettledClaim[] = [];
  for (const [index, claim] of claims.entries()) {
    const finding = findings.get(index) as Finding;
    if ("reason" in finding) unsettledClaims.push({ claim, ...finding });
    else if ("code" in finding) mismatches.push({ claim, ...finding });
    else matches.push({ claim, ...finding });
  }
  const phrase = reply === undefined || readByAction.size > 0 ? undefined : vagueCompletionIn(reply);
  return {
    actions,
    unsettledHelpers,
    matches,
    mismatches,
    unsettled: unsettledClaims,
    actionsWithoutProof: [...actionsWithoutProof],
    ...(phrase === undefined ? {} : { vague: { code: "D12", phrase } }),
  };
}
