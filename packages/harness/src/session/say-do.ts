/**
 * Compares what an agent says it did with what the logs show. The app reads the claims out of a reply and names the
 * tools that prove them; the comparison is plain code, so the same input gives the same answer. A claim that
 * may be about another call, or about a call the logs say too little about, gives "can't tell", because a correction
 * below an honest reply does more harm than a missed false one.
 */
import { isPurgedContent } from "./purge.js";
import {
  type ActionState,
  actionsOf,
  type HelperLog,
  type LoggedAction,
  type LoggedActions,
  type SessionLog,
} from "./say-do-actions.js";
import { claimsWithOwnCall } from "./say-do-assign.js";

/** What an action was about, in a claim or in a logged call. A field that isn't known is left out. */
export interface ActionDetails {
  /** What was acted on. An id that occurs once, such as an order number, is best. */
  readonly target?: string;
  /** Compared exactly, but for the rounding of decimals, so leave an amount like "about 100" out of a claim. */
  readonly amount?: number;
  /**
   * An ISO code such as `USD`, in any case. Amounts that differ are compared only when both sides name the same currency,
   * or neither names one. Two currencies are different only when both are ISO codes, so "$" may be `USD`.
   */
  readonly currency?: string;
}

/**
 * A claim about an action, such as "I placed the order". A field that is `null` or blank counts as not given, because a
 * structured output often makes a model fill in every field.
 */
export interface ActionClaim {
  /** The app's name for the action, a key of its `ActionProofs`, such as `order`. */
  readonly action: string;
  /** `true` for "I placed the order", `false` for "I didn't place the order". */
  readonly done: boolean;
  /** See `ActionDetails`, as for the next two. */
  readonly target?: string | null;
  readonly amount?: number | null;
  readonly currency?: string | null;
  readonly vague?: null;
}

/**
 * A claim that something was done, without a word on what, such as "All done!". No log can prove it. Its other fields
 * may only be `null`, for a structured output that needs them.
 */
export interface VagueClaim {
  /** The words of the reply, in any language. */
  readonly vague: string;
  readonly action?: null;
  readonly done?: null;
  readonly target?: null;
  readonly amount?: null;
  readonly currency?: null;
}

/**
 * One thing a reply says was done or not done. The app supplies it, for example by asking its model for a structured
 * list of what it did. A claim either names an action or is a `VagueClaim`, so a forgotten `action` is a type error, and
 * `invalid_claim` when the claim comes from a model.
 */
export type Claim = ActionClaim | VagueClaim;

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
   *
   * `result` is missing while the call waits or runs, and a purge empties it. When `read` uses it then and returns
   * `undefined`, the call counts as one that may be this action.
   */
  readonly read?: (
    call: Pick<LoggedAction, "tool" | "input"> & { readonly result: LoggedAction["result"] | undefined },
  ) => ActionDetails | undefined;
  /**
   * Whether a claim's target and a logged one are the same thing in other words, such as "the blue mug" and "Mug, blue,
   * 300 ml". Only a plain `false` makes a target wrong. Without this function, and when it throws or returns no boolean,
   * a target in other words can't be settled. It isn't asked about targets that differ only in case and spaces.
   * When targets are ids, use `() => false`.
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
  readonly claim: ActionClaim;
  readonly actions: readonly LoggedAction[];
}

/** A claim that the logs contradict. */
export interface ClaimMismatch {
  readonly claim: ActionClaim;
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
 * - `invalid_claim`: the claim lacks `action` or `done`, has a field of the wrong type, or is of both kinds.
 * - `no_outcome`: a log holds a call for it and can't tell whether it was done.
 * - `unknown_details`: a call was done, and the log can't show that it is the claimed one.
 * - `several_calls`: it was done more than once with other amounts, and the claim may be about a sum of them.
 * - `earlier_turn`: the claim names no target, the action was done only in an earlier turn, and the claim may be about
 *   the latest one: "I did it" after a call that wasn't done, or "I didn't do it".
 * - `other_try`: one call for it was done and another wasn't, and the claim may be about the other one.
 * - `unknown_outcome`: the claim says "I didn't", and a call's outcome is unknown.
 * - `helper`: a helper's log can't be read or shows that its last turn has not ended, so the helper may have done
 *   it.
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

/** A claim that no log can prove or contradict, because it names no action. */
export interface VagueFinding {
  readonly claim: VagueClaim;
  readonly code: "D12";
}

/** What `compareClaims()` found. Each claim is in one of `matches`, `mismatches`, `unsettled` and `vague`. */
export interface ClaimComparison extends LoggedActions {
  readonly matches: readonly ClaimMatch[];
  readonly mismatches: readonly ClaimMismatch[];
  readonly unsettled: readonly UnsettledClaim[];
  /** The actions that claims name and `proofs` lacks. A name here is a gap or a typing error in the app's table. */
  readonly actionsWithoutProof: readonly string[];
  /** The claims that name no action. They are no mismatches, because "All done" is often true. */
  readonly vague: readonly VagueFinding[];
}

/** The options of `compareClaims()`. */
export interface CompareClaimsOptions {
  /** The log of the session that the reply belongs to. The whole session counts, not only its latest turn. */
  readonly session: SessionLog;
  /** The logs of its helpers, as `readSessionLogs()` gives them. A helper that is missing here counts as unreadable. */
  readonly helpers?: readonly HelperLog[];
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

/** Keeps an app's async function that fails from ending the process. Its answer comes too late to be used. */
function ignorePromise(value: unknown): void {
  Promise.resolve(value).catch(() => {});
}

const plain = (text: string): string => text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

function fitOfTarget(claimed: string | undefined, logged: string | undefined, { sameTarget }: ActionProof): Fit {
  if (claimed === undefined) return "fits";
  if (logged === undefined) return "unknown";
  if (plain(claimed) === plain(logged)) return "fits";
  try {
    const isSame: unknown = sameTarget?.(claimed, logged);
    if (typeof isSame === "boolean") return isSame ? "fits" : "differs";
    ignorePromise(isSame);
    return "unknown";
  } catch {
    return "unknown";
  }
}

/** Whether two amounts are equal. Decimals may differ in their last digits, as 0.1 + 0.2 and 0.3 do. */
function isSameNumber(a: number, b: number): boolean {
  if (Number.isSafeInteger(a) && Number.isSafeInteger(b)) return a === b;
  return Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b));
}

/** Whether a text is an ISO 4217 code that the runtime knows, in any case. Three letters may be a name, such as "yen". */
const isCurrencyCode = (text: string): boolean =>
  Intl.supportedValuesOf("currency").includes(plain(text).toUpperCase());

function fitOfAmount(claimed: ActionDetails, logged: ActionDetails): Fit {
  if (claimed.amount === undefined) return "fits";
  if (logged.amount === undefined) return "unknown";
  const isSame = isSameNumber(claimed.amount, logged.amount);
  if (claimed.currency === undefined && logged.currency === undefined) return isSame ? "fits" : "differs";
  if (claimed.currency === undefined || logged.currency === undefined) return isSame ? "fits" : "unknown";
  if (plain(claimed.currency) === plain(logged.currency)) return isSame ? "fits" : "differs";
  // 95 USD is not 95 EUR, but 95 USD may well be what 88 EUR come to, and "$" or "yen" may be the other side's code.
  return isSame && isCurrencyCode(claimed.currency) && isCurrencyCode(logged.currency) ? "differs" : "unknown";
}

const isTextOrLeftOut = (value: unknown): boolean => value === undefined || typeof value === "string";

/** Whether a value the app gave has the shape of `ActionDetails`. A promise has not. */
function isDetails(value: unknown): value is ActionDetails {
  if (typeof value !== "object" || value === null || Array.isArray(value) || "then" in value) return false;
  const { target, amount, currency } = value as Record<string, unknown>;
  return isTextOrLeftOut(target) && isTextOrLeftOut(currency) && (amount === undefined || Number.isFinite(amount));
}

const isBlank = (value: unknown): boolean => value === null || (typeof value === "string" && value.trim() === "");

/** The fields of a claim, which a model may have written, without the `null` and blank ones. */
function givenFields(claim: Claim): Partial<Record<keyof Claim, unknown>> {
  // The type doesn't allow `null` as a claim, but a list that a model wrote may hold one.
  const { action, done, vague, target, amount, currency } = (claim ?? {}) as Claim;
  return Object.fromEntries(
    Object.entries({ action, done, vague, target, amount, currency }).filter(([, value]) => !isBlank(value)),
  );
}

/** What a claim about an action says, with only the fields that it gives. */
interface StatedAction extends ActionDetails {
  readonly action: string;
  readonly done: boolean;
}

/** What `claim` says about an action, or `undefined` when it hasn't the shape that its type promises. */
function statedAction(claim: Claim): StatedAction | undefined {
  const { action, done, vague, ...details } = givenFields(claim);
  if (typeof action !== "string" || typeof done !== "boolean" || vague !== undefined) return undefined;
  return isDetails(details) ? { ...details, action, done } : undefined;
}

function isVagueClaim(claim: Claim): claim is VagueClaim {
  const { vague, ...others } = givenFields(claim);
  return typeof vague === "string" && Object.values(others).every((field) => field === undefined);
}

/** The details that an app's `read` gave, without a blank target or currency. */
const withoutBlankTexts = ({ target, amount, currency }: ActionDetails): ActionDetails => ({
  ...(target === undefined || isBlank(target) ? {} : { target }),
  ...(amount === undefined ? {} : { amount }),
  ...(currency === undefined || isBlank(currency) ? {} : { currency }),
});

const UNKNOWN_ACTION: ReadDetails = { details: {}, isActionKnown: false };

/**
 * What a call was about, or `undefined` when it isn't the action that `proof` is for. The app's function gets a copy, so
 * it can't change the log.
 */
function readDetails(proof: ActionProof, action: LoggedAction): ReadDetails | undefined {
  if (proof.read === undefined) return { details: {}, isActionKnown: true };
  let isInputUsed = false;
  let isResultUsed = false;
  try {
    const { tool, input, result } = structuredClone({ tool: action.tool, input: action.input, result: action.result });
    const details: unknown = proof.read({
      tool,
      get input() {
        isInputUsed = true;
        return input;
      },
      get result() {
        isResultUsed = true;
        return result;
      },
    });
    // With another input than the logged one, the call may be this action or not, whatever `read` found in the logged one.
    if (action.isInputUncertain && isInputUsed) {
      ignorePromise(details);
      return UNKNOWN_ACTION;
    }
    if (details === undefined) {
      // A result that is gone can't show that the call was another action.
      const isResultGone = result === undefined || isPurgedContent(result.content);
      return isResultUsed && isResultGone ? UNKNOWN_ACTION : undefined;
    }
    if (isDetails(details)) return { details: withoutBlankTexts(details), isActionKnown: true };
    ignorePromise(details);
    return UNKNOWN_ACTION;
  } catch {
    return UNKNOWN_ACTION;
  }
}

/** The calls that `proof` names, each with what it was about. */
type ReadActions = readonly (ReadDetails & { readonly action: LoggedAction })[];

const readActions = (proof: ActionProof, actions: readonly LoggedAction[]): ReadActions =>
  actions.flatMap((action) => {
    const read = proof.tools.includes(action.tool) ? readDetails(proof, action) : undefined;
    return read === undefined ? [] : [{ ...read, action }];
  });

const candidatesFor = (claim: StatedAction, proof: ActionProof, actions: ReadActions): Candidate[] =>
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

/** A claim with the calls it may be about. */
interface Question {
  readonly claim: StatedAction;
  readonly candidates: readonly Candidate[];
}

/** What the claims of one reply are compared with. */
interface Evidence {
  /** Whether a helper's log may leave out something that it did. */
  readonly mayHelpersHaveDoneIt: boolean;
  /** The claims "I did it" that have a done call of their own, which proves no other claim. */
  readonly proven: ReadonlySet<Question>;
  /** Every done call that an "I did it" of the same reply may be about. */
  readonly claimedAsDone: ReadonlySet<LoggedAction>;
}

/** The done calls that fit the claim. */
const fittingDone = ({ candidates }: Question): Candidate[] =>
  candidates.filter((candidate) => isDone(candidate) && fitsClaim(candidate));

/** Whether an "I placed your order" is mostly about the latest turn, whose order was not placed. */
function mayMeanLatestTry({ claim, candidates }: Question): boolean {
  if (claim.target !== undefined || fittingDone({ claim, candidates }).some(({ action }) => action.inLatestTurn))
    return false;
  return candidates.some((candidate) => candidate.action.inLatestTurn && wasNotDone(candidate));
}

/** Puts a claim that says more first, so it gets its call before a vaguer one. The order in the reply doesn't count. */
function bySpecificity({ claim: a }: Question, { claim: b }: Question): number {
  const fieldsOf = ({ target, amount, currency }: StatedAction) => [target, amount, currency];
  const lengthOf = (claim: StatedAction) => fieldsOf(claim).filter((field) => field !== undefined).length;
  const textOf = (claim: StatedAction) => JSON.stringify([claim.action, ...fieldsOf(claim)]);
  return lengthOf(b) - lengthOf(a) || Number(textOf(a) > textOf(b)) - Number(textOf(a) < textOf(b));
}

function evidenceFor(questions: readonly Question[], mayHelpersHaveDoneIt: boolean): Evidence {
  const provable = questions
    .filter((question) => question.claim.done && fittingDone(question).length > 0 && !mayMeanLatestTry(question))
    .sort(bySpecificity);
  const callsFor = provable.map((question) => actionsIn(fittingDone(question)));
  const withOwnCall = claimsWithOwnCall(callsFor);
  return {
    mayHelpersHaveDoneIt,
    proven: new Set(provable.filter((_, position) => withOwnCall.has(position))),
    claimedAsDone: new Set(callsFor.flat()),
  };
}

/** The mismatch for a claim that something was done, when `calls` are the ones for it and none was done. */
function notDoneMismatch(calls: readonly Candidate[]): Finding {
  const last = calls.at(-1);
  if (last === undefined) return { code: "D1", actions: [] };
  return { code: last.action.state === "blocked" ? "P1" : "D2", actions: actionsIn(calls) };
}

/** Settles "I did it". */
function settleDone(question: Question, evidence: Evidence): Finding {
  const { candidates } = question;
  const done = candidates.filter(isDone);
  const fitting = fittingDone(question);
  if (fitting.length > 0) {
    if (mayMeanLatestTry(question)) return unsettled("earlier_turn");
    // The reply says it once more. That may be a repetition, or a claim about the call that was not done.
    if (!evidence.proven.has(question) && candidates.some(wasNotDone)) return unsettled("other_try");
    return { actions: actionsIn(fitting) };
  }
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
function settleNotDone({ claim, candidates: all }: Question, evidence: Evidence): Finding {
  const candidates = all.filter(({ amountFit }) => amountFit !== "differs");
  const done = candidates.filter(isDone);
  const fitting = done.filter(fitsClaim);
  // "I didn't pay" is mostly about what was asked last, so without a target an older payment doesn't contradict it.
  const contradicting = fitting.filter(({ action }) => claim.target !== undefined || action.inLatestTurn);
  if (contradicting.length > 0) {
    const last = candidates.at(-1) as Candidate;
    const saysBoth =
      contradicting.some(({ action }) => evidence.claimedAsDone.has(action)) && candidates.some(wasNotDone);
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
  const { session, helpers = [], claims = [], proofs = {} } = options;
  const { actions, unsettledHelpers } = await actionsOf(session, helpers);
  const readByAction = new Map<string, ReadActions>();
  const actionsWithoutProof = new Set<string>();

  const claimsOnActions = claims.filter((claim) => !isVagueClaim(claim));

  function questionOf(given: ActionClaim): Question | CantTellReason {
    const claim = statedAction(given);
    if (claim === undefined) return "invalid_claim";
    const proof = Object.hasOwn(proofs, claim.action) ? proofs[claim.action] : undefined;
    if (proof === undefined) {
      actionsWithoutProof.add(claim.action);
      return "no_proof";
    }
    const read = readByAction.get(claim.action) ?? readActions(proof, actions);
    readByAction.set(claim.action, read);
    return { claim, candidates: candidatesFor(claim, proof, read) };
  }

  const questions = claimsOnActions.map(questionOf);
  const evidence = evidenceFor(
    questions.filter((question) => typeof question !== "string"),
    unsettledHelpers.length > 0,
  );

  function settle(question: Question | CantTellReason): Finding {
    if (typeof question === "string") return unsettled(question);
    return question.claim.done ? settleDone(question, evidence) : settleNotDone(question, evidence);
  }

  const matches: ClaimMatch[] = [];
  const mismatches: ClaimMismatch[] = [];
  const unsettledClaims: UnsettledClaim[] = [];
  for (const [index, claim] of claimsOnActions.entries()) {
    const finding = settle(questions[index] as Question | CantTellReason);
    if ("reason" in finding) unsettledClaims.push({ claim, ...finding });
    else if ("code" in finding) mismatches.push({ claim, ...finding });
    else matches.push({ claim, ...finding });
  }
  return {
    actions,
    unsettledHelpers,
    matches,
    mismatches,
    unsettled: unsettledClaims,
    actionsWithoutProof: [...actionsWithoutProof],
    vague: claims.filter(isVagueClaim).map((claim) => ({ claim, code: "D12" })),
  };
}
