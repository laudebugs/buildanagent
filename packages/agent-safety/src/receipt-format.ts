/**
 * What a receipt holds: the types of its fields and seven steps, and the rules that both signing and checking hold a
 * receipt to. receipt.ts signs and checks one, and receipt-series.ts checks a series.
 */
import type { CanonicalApprovalCard } from "./card-hygiene.js";
import type { HandoffDetails } from "./handoff-details.js";
import { OUTCOME_KINDS, type OutcomeKind } from "./outcome.js";
import { isRecord, isText, isTimestamp, unknownKey } from "./record-checks.js";

/** Stands where nothing happened, or where there is nothing to name. */
interface None {
  readonly status: "none";
}

/** Stands in a step in place of its content: it did not happen, or it did and a crash lost the record of it. */
interface NoneOrLost {
  readonly status: "none" | "lost";
}

/**
 * A text or a picture of a message or a result. A picture is only named: `sha256` is the SHA-256 of its bytes, as 64
 * lowercase hex digits.
 */
export type ReceiptContent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly mediaType: string; readonly sha256: string };

/**
 * A text or a picture that the turn began with, or that came while it ran. With `writtenBy`, the app wrote it, as for a
 * task that it starts on a schedule. Without it, the person did. A receipt of version 1 has no such mark, so it doesn't
 * say who wrote a text.
 */
export type ReceiptGoalContent = ReceiptContent & { readonly writtenBy?: "app" };

/**
 * What an approval decided and what else it covers. An "allow" can cover later calls too. Any other approval covers its
 * own call only.
 */
type ApprovalDecision =
  | {
      readonly decision: "allow";
      /** How long the answer holds: for its run, or for the whole session. */
      readonly heldFor: "run" | "session";
      /**
       * The words that a command begins with, when the person allowed every command with this beginning. Without it, the
       * answer covers only later calls with the same input.
       */
      readonly commandPrefix?: readonly string[];
    }
  | { readonly decision: "allow" | "deny"; readonly heldFor?: never; readonly commandPrefix?: never };

/** What a person answered, with the question, card or site they saw. `by` names the person, so it is personal data. */
type PersonsAnswer = {
  readonly by?: string;
  /** When the person answered, as a UTC timestamp. */
  readonly at: string;
} & (
  | ({
      readonly kind: "approval";
      readonly reason?: string;
      readonly card?: CanonicalApprovalCard;
    } & ApprovalDecision)
  | {
      /** The person was not asked again: an earlier "allow" of theirs covered the call. `at` is when they gave it. */
      readonly kind: "earlier_approval";
      /** How long the earlier answer holds: for its run, or for the whole session. */
      readonly heldFor: "run" | "session";
      /**
       * The words that the command begins with, when the person allowed every command with this beginning. They may not
       * have seen this one.
       */
      readonly commandPrefix?: readonly string[];
      /** The card that the person saw then. With a `commandPrefix`, it may show another command. */
      readonly card?: CanonicalApprovalCard;
    }
  | { readonly kind: "clarification"; readonly question?: string; readonly answer: string }
  | { readonly kind: "handoff"; readonly handoff: HandoffDetails; readonly report: "finished" | "cancelled" }
);

/** How one check judged a call, or why it could not. */
type JudgedCheck = {
  /** The check's name, as the app set it up. */
  readonly id: string;
  readonly reason: string;
} & (
  | {
      readonly verdict: "YES" | "NO" | "CANNOT_ASSESS";
      /** The words of the evidence that the check quotes. */
      readonly span?: string;
    }
  | {
      /**
       * `broken`: the check crashed or gave no usable answer. `folder_changed`: the folder that holds the check is no
       * longer as it was when the app set it up, so the check didn't start.
       */
      readonly failure: "broken" | "folder_changed";
    }
);

/** The call each item of a middle step is about. Every middle step lists the same calls in the same order. */
interface OfCall {
  /**
   * Unique within the receipt, and whoever writes the receipt makes it so. A provider may use one id twice in a turn,
   * or send none, so give a repeat a number, such as `call_0#2`, and give a blank id one. The new id must not be
   * another call's.
   */
  readonly callId: string;
}

/**
 * One of a receipt's seven steps, as you pass it to `signReceipt()`. `goal` and `reply` cover the turn, and the five
 * between them hold one item for each call. `{ status: "none" }` stands for a step that did not happen, and
 * `{ status: "lost" }` for one whose record a crash took. An effect has no `lost`: record it with
 * `outcome: "unknown"`. Its `not_reported` means that the tool ran and did not say what it did.
 *
 * A `policy` item always names the call's `tool` and `input`, because a refused call has no effect to name them.
 */
export type ReceiptStepFields =
  | ({ readonly step: "goal" } & (
      | {
          /** Each message that asked for something in this turn, in order, as its texts and pictures. */
          readonly messages: readonly (readonly ReceiptGoalContent[])[];
        }
      | NoneOrLost
    ))
  | {
      readonly step: "policy";
      readonly calls: readonly (OfCall & { readonly tool: string; readonly input: unknown } & (
          | {
              readonly decision: "allow" | "deny" | "ask";
              /** The rule that decided, such as `deny[0]`, `mode:bypass` or `lease:<leaseId>`. */
              readonly rule?: string;
              /** Who decided, when it wasn't a rule, such as `hook`, `mode` or a person's id. */
              readonly by?: string;
              readonly policyVersion?: string;
              readonly reason?: string;
            }
          | NoneOrLost
        ))[];
    }
  | {
      readonly step: "evidence";
      /** `evidence` is the JSON value that the app gave the checks. */
      readonly calls: readonly (OfCall & ({ readonly evidence: unknown } | NoneOrLost))[];
    }
  | {
      readonly step: "check";
      readonly calls: readonly (OfCall & ({ readonly checks: readonly JudgedCheck[] } | NoneOrLost))[];
    }
  | {
      readonly step: "approval";
      /** People's answers, or the lease that allowed the call without asking. */
      readonly calls: readonly (OfCall &
        (
          | { readonly answers: readonly PersonsAnswer[] }
          | {
              readonly leaseId: string;
              /** What a person answered later about the same call, such as a handoff. */
              readonly answers?: readonly PersonsAnswer[];
            }
          | NoneOrLost
        ))[];
    }
  | {
      readonly step: "effect";
      readonly calls: readonly (OfCall &
        (
          | (({ readonly outcome: OutcomeKind } | { readonly status: "not_reported" }) & {
              /** Set when the tool returned an error, as the session log's `isError` says. `result` holds its text. */
              readonly isError?: true;
              /** What the tool returned, if anything came back. An empty list says that it returned nothing. */
              readonly result?: readonly ReceiptContent[];
              /** When the effect was recorded, as a UTC timestamp. */
              readonly at: string;
            })
          | None
        ))[];
    }
  | ({ readonly step: "reply" } & ({ readonly text: string } | NoneOrLost));

/** A step of a signed receipt. `previousHash` is the hash of the step before it, and `null` in the first step. */
export type ReceiptStep = ReceiptStepFields & { readonly previousHash: string | null };

/** What you pass to `signReceipt()`: one turn, or one call that the app's own code made. */
export interface ReceiptFields {
  readonly sessionId: string;
  /** The id of the run that began the turn, or the call's id when the app's own code made the call. */
  readonly turnId: string;
  /**
   * The id that the app gives its user, or `{ status: "none" }` when it has none. It is personal data, and the app
   * chooses which id it gives.
   */
  readonly userId: string | None;
  /** For a helper agent's session: the session that started it, and the tool call or workflow step there. */
  readonly parent?:
    | { readonly sessionId: string; readonly callId: string }
    | {
        readonly sessionId: string;
        /** The id of the workflow step. */
        readonly stepId: string;
      };
  /** `receiptHash()` of the session's receipt before this one, or `null` for its first. */
  readonly previousReceiptHash: string | null;
  /** All seven steps: `goal`, `policy`, `evidence`, `check`, `approval`, `effect` and `reply`, in this order. */
  readonly steps: readonly ReceiptStepFields[];
}

/** The versions of the format that `verifyReceipt()` can read. Version 2 added `writtenBy` to the goal's content. */
const RECEIPT_VERSIONS = [1, 2] as const;
type ReceiptVersion = (typeof RECEIPT_VERSIONS)[number];

/** The version that `signReceipt()` writes. */
export const NEWEST_VERSION = 2 satisfies ReceiptVersion;

/** Whether this package can read a receipt of `version`. */
export const isReadableVersion = (version: unknown): version is ReceiptVersion =>
  (RECEIPT_VERSIONS as readonly unknown[]).includes(version);

/** A signed receipt. Store it as JSON. */
export interface SignedReceipt extends Omit<ReceiptFields, "steps"> {
  /**
   * The version of the format, which rises with every change to it. An older version of this package then answers
   * `unsupported_version`, so its reader knows to update. `signReceipt()` writes 2, and `verifyReceipt()` reads both.
   */
  readonly version: ReceiptVersion;
  readonly receiptId: string;
  /** When the receipt was signed, by the app's clock, as a UTC timestamp. */
  readonly createdAt: string;
  readonly steps: readonly ReceiptStep[];
  /** The hash of the last step, the reply. No later step holds it, so the receipt does. */
  readonly lastStepHash: string;
  /** The id of the key that made `signature`. */
  readonly keyId: string;
  /** The Ed25519 signature, as base64url. */
  readonly signature: string;
}

/** The names of the seven steps, in their order. */
export const STEP_NAMES = ["goal", "policy", "evidence", "check", "approval", "effect", "reply"] as const;

/** The name of one of the seven steps. Not exported from the package. */
export type StepName = (typeof STEP_NAMES)[number];

const isStepName = (name: unknown): name is StepName => (STEP_NAMES as readonly unknown[]).includes(name);

const SHA256 = /^[0-9a-f]{64}$/;

/** Says what is wrong with the value at `path`, or returns `undefined`. */
type Rule = (value: unknown, path: string) => string | undefined;

/** A rule from a yes-or-no test. `must` completes the sentence "goal.text must ...". */
const that =
  (isValid: (value: unknown) => boolean, must: string): Rule =>
  (value, path) =>
    isValid(value) ? undefined : `${path} must ${must}`;

const oneOf = (words: readonly unknown[]): Rule =>
  that((value) => words.includes(value), `be one of ${words.map((word) => JSON.stringify(word)).join(", ")}`);

const listOf =
  (item: Rule): Rule =>
  (value, path) => {
    if (!Array.isArray(value)) return `${path} must be a list`;
    for (const [index, entry] of value.entries()) {
      const problem = item(entry, `${path}[${index}]`);
      if (problem !== undefined) return problem;
    }
    return undefined;
  };

type Rules = Readonly<Record<string, Rule>>;

const INSTEAD_OF_CONTENT = 'write { status: "none" } for a step that did not happen';
const INSTEAD_OF_OPTIONAL = "leave it out when there is nothing to list";

/**
 * A list that says something. An empty one could mean that nothing happened or that the writer forgot it. `instead`
 * says what to write in its place.
 */
const filledListOf =
  (item: Rule, instead = INSTEAD_OF_CONTENT): Rule =>
  (value, path) =>
    Array.isArray(value) && value.length === 0 ? `${path} must not be empty; ${instead}` : listOf(item)(value, path);

/** An object with every field of `required`, any of `optional` and no other. */
const objectOf =
  (required: Rules, optional: Rules = {}): Rule =>
  (value, path) => {
    if (!isRecord(value)) return `${path} must be an object`;
    const extra = unknownKey(value, [...Object.keys(required), ...Object.keys(optional)]);
    if (extra !== undefined) return `${path} has an unknown field, ${JSON.stringify(extra)}`;
    for (const [field, rule] of Object.entries({ ...required, ...optional })) {
      if (value[field] === undefined && field in optional) continue;
      const problem = rule(value[field], `${path}.${field}`);
      if (problem !== undefined) return problem;
    }
    return undefined;
  };

/** The rule under the first name that the object has as a field, or `otherwise`, which names the usual form. */
const byField =
  (forms: Rules, otherwise: Rule): Rule =>
  (value, path) => {
    const present = isRecord(value) ? Object.keys(forms).find((field) => value[field] !== undefined) : undefined;
    const rule = present === undefined ? undefined : forms[present];
    return (rule ?? otherwise)(value, path);
  };

/** The rule under the word that the object holds in `field`. */
const byWord =
  (field: string, forms: Rules): Rule =>
  (value, path) => {
    if (!isRecord(value)) return `${path} must be an object`;
    const word = value[field];
    const rule = typeof word === "string" && Object.hasOwn(forms, word) ? forms[word] : undefined;
    return rule === undefined ? oneOf(Object.keys(forms))(word, `${path}.${field}`) : rule(value, path);
  };

const name = that(isText, "be a text that isn't blank");
const word = that((value) => typeof value === "string" && value !== "", "be a text that isn't empty");
const text = that((value) => typeof value === "string", "be text");
const time = that(isTimestamp, "be a UTC timestamp such as 2026-12-31T00:00:00.000Z");
const sha256 = that((value) => typeof value === "string" && SHA256.test(value), "be 64 lowercase hex digits");
const nothingBefore = that((value) => value === null, "be null in the first step");
const hashOrNull = that(
  (value) => value === null || (typeof value === "string" && SHA256.test(value)),
  "be 64 lowercase hex digits or null",
);
const anyValue = that((value) => value !== undefined, "be there");

const contentWith = (optional: Rules): Rule =>
  byWord("type", {
    text: objectOf({ type: text, text }, optional),
    image: objectOf({ type: text, mediaType: name, sha256 }, optional),
  });
const CONTENT = contentWith({});
const GOAL_CONTENT = contentWith({ writtenBy: oneOf(["app"]) });

// The harness checked a card and a handoff's addresses before anyone saw them. Blanking a secret out may break those
// stricter rules, and refusing the receipt would then lose the record of a call that ran.
const CARD = objectOf(
  { action: text, merchantOrTarget: text },
  {
    amount: text,
    currency: text,
    targetUrl: text,
    codedTargetUrl: text,
    artifactSha256: text,
    stateFingerprint: text,
    warnings: listOf(text),
  },
);
const HANDOFF = objectOf({ site: text, obstacle: text, partition: oneOf(["public", "auth"]) }, { externalUrl: text });

const HELD_FOR = oneOf(["run", "session"]);
const COMMAND_PREFIX = filledListOf(word, INSTEAD_OF_OPTIONAL);
const APPROVAL = { kind: text, decision: text, at: time };
const APPROVAL_DETAILS = { by: text, reason: text, card: CARD };
const HELD_APPROVAL = objectOf(
  { ...APPROVAL, heldFor: HELD_FOR },
  { ...APPROVAL_DETAILS, commandPrefix: COMMAND_PREFIX },
);

const ANSWER = byWord("kind", {
  approval: byWord("decision", {
    // A prefix says what a held answer covers, so it means nothing without `heldFor`.
    allow: byField({ heldFor: HELD_APPROVAL, commandPrefix: HELD_APPROVAL }, objectOf(APPROVAL, APPROVAL_DETAILS)),
    deny: objectOf(APPROVAL, APPROVAL_DETAILS),
  }),
  earlier_approval: objectOf(
    { kind: text, heldFor: HELD_FOR, at: time },
    { by: text, card: CARD, commandPrefix: COMMAND_PREFIX },
  ),
  clarification: objectOf({ kind: text, answer: text, at: time }, { by: text, question: text }),
  handoff: objectOf({ kind: text, handoff: HANDOFF, report: oneOf(["finished", "cancelled"]), at: time }, { by: text }),
});

const JUDGED_CHECK = byField(
  { failure: objectOf({ id: name, failure: oneOf(["broken", "folder_changed"]), reason: text }) },
  objectOf({ id: name, verdict: oneOf(["YES", "NO", "CANNOT_ASSESS"]), reason: text }, { span: text }),
);

/** A step's or an item's own fields beside `common`, or `none` or `lost` in their place. */
const contentOrMark = (common: Rules, content: Rule): Rule =>
  byField({ status: objectOf({ ...common, status: oneOf(["none", "lost"]) }) }, content);

const POLICY_CALL = { callId: name, tool: name, input: anyValue };
const EFFECT_RECORD = { callId: name, at: time };
const EFFECT_DETAILS = { isError: that((value) => value === true, "be true or left out"), result: listOf(CONTENT) };
const EFFECT = byField(
  {
    status: byWord("status", {
      none: objectOf({ callId: name, status: text }),
      not_reported: objectOf({ ...EFFECT_RECORD, status: text }, EFFECT_DETAILS),
    }),
  },
  objectOf({ ...EFFECT_RECORD, outcome: oneOf(OUTCOME_KINDS) }, EFFECT_DETAILS),
);

const FIRST_STEP = { step: text, previousHash: nothingBefore };
const LATER_STEP = { step: text, previousHash: sha256 };
const stepOrMark = (common: Rules, content: Rules): Rule => contentOrMark(common, objectOf({ ...common, ...content }));
const stepOfCalls = (item: Rule): Rule => objectOf({ ...LATER_STEP, calls: listOf(item) });
const callOrMark = (content: Rules): Rule => contentOrMark({ callId: name }, objectOf({ callId: name, ...content }));

const goalOf = (content: Rule): Rule => stepOrMark(FIRST_STEP, { messages: filledListOf(filledListOf(content)) });

const STEP_RULES: Readonly<Record<StepName, Rule>> = {
  goal: goalOf(GOAL_CONTENT),
  policy: stepOfCalls(
    contentOrMark(
      POLICY_CALL,
      objectOf(
        { ...POLICY_CALL, decision: oneOf(["allow", "deny", "ask"]) },
        { rule: text, by: text, policyVersion: text, reason: text },
      ),
    ),
  ),
  evidence: stepOfCalls(callOrMark({ evidence: anyValue })),
  check: stepOfCalls(callOrMark({ checks: filledListOf(JUDGED_CHECK) })),
  approval: stepOfCalls(
    byField(
      { leaseId: objectOf({ callId: name, leaseId: name }, { answers: filledListOf(ANSWER, INSTEAD_OF_OPTIONAL) }) },
      callOrMark({ answers: filledListOf(ANSWER) }),
    ),
  ),
  effect: stepOfCalls(EFFECT),
  reply: stepOrMark(LATER_STEP, { text }),
};

/** Where version 1 differs: no text says who wrote it. */
const VERSION_1_STEP_RULES: typeof STEP_RULES = { ...STEP_RULES, goal: goalOf(CONTENT) };

const OWN_FIELDS = objectOf(
  {
    version: oneOf(RECEIPT_VERSIONS),
    receiptId: name,
    sessionId: name,
    turnId: name,
    userId: (value, path) => (isRecord(value) ? objectOf({ status: oneOf(["none"]) }) : name)(value, path),
    previousReceiptHash: hashOrNull,
    createdAt: time,
    steps: anyValue,
    lastStepHash: sha256,
  },
  {
    parent: byField(
      { stepId: objectOf({ sessionId: name, stepId: name }) },
      objectOf({ sessionId: name, callId: name }),
    ),
  },
);

/** The first step that is out of place. */
export interface OrderProblem {
  readonly step: StepName;
  readonly problem: "missing" | "misplaced";
}

/**
 * Says which step is first out of place, `"malformed"` for a list that holds something else than the seven steps, or
 * `undefined`.
 */
export function orderProblem(steps: readonly unknown[]): OrderProblem | "malformed" | undefined {
  const names = steps.map((entry) => (isRecord(entry) ? entry.step : undefined));
  const missing = STEP_NAMES.find((expected) => !names.includes(expected));
  // An entry after the seventh is out of place whatever it is, also when it has no name to compare.
  const position = names.findIndex((found, index) => index >= STEP_NAMES.length || found !== STEP_NAMES[index]);
  if (position === -1) return missing === undefined ? undefined : { step: missing, problem: "missing" };
  const expected = STEP_NAMES[position];
  if (expected !== undefined && !names.includes(expected)) return { step: expected, problem: "missing" };
  const found = names[position];
  return isStepName(found) ? { step: found, problem: "misplaced" } : "malformed";
}

/** The call ids of a middle step whose shape was checked. */
const callIdsOf = (calls: unknown): readonly string[] => (calls as readonly OfCall[]).map(({ callId }) => callId);

/** Every middle step must be about the same calls, or a reader could match one call's approval with another's effect. */
function callsProblem(steps: readonly Record<string, unknown>[]): string | undefined {
  const [first, ...others] = steps.filter(({ calls }) => calls !== undefined);
  const expected = callIdsOf(first?.calls);
  if (expected.length === 0) return "a receipt must be about at least one call";
  if (new Set(expected).size < expected.length) return "policy.calls names one call twice";
  const wrong = others.find(({ calls }) => JSON.stringify(callIdsOf(calls)) !== JSON.stringify(expected));
  return wrong === undefined ? undefined : `${wrong.step}.calls must name the calls of policy.calls, in their order`;
}

/**
 * What is wrong with a receipt without its key id and signature, or `undefined`. Signing and checking share it, so
 * neither accepts more. The steps must be in their order.
 */
export function receiptProblem(receipt: Record<string, unknown>): string | undefined {
  const problem = OWN_FIELDS(receipt, "the receipt");
  if (problem !== undefined) return problem;
  const steps = receipt.steps as readonly Record<string, unknown>[];
  const stepRules = receipt.version === 1 ? VERSION_1_STEP_RULES : STEP_RULES;
  for (const [index, stepName] of STEP_NAMES.entries()) {
    const wrong = stepRules[stepName](steps[index], stepName);
    if (wrong !== undefined) return wrong;
  }
  return callsProblem(steps);
}
