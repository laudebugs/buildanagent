/**
 * `createApprovals()`: the pause and resume of a call that waits for a person. A gate `ask` ends a turn
 * `awaiting_approval`, and a tool that asks a person to take over ends one `awaiting_handoff`. Either way the signed
 * request is in the log, as an `approval_requested` entry written before the harness's own observers hear of it, and a
 * code call that asks writes the same entry. `pending()` reads the requests that still wait, and `resolve()` answers
 * them from any process that can open the session and load the key ring, because the log holds everything the resume
 * needs. A turn's answers resume the turn; a code call's answer runs the call with no model step. An answer may also
 * cover more than its own call (sticky and grouped answers), and a quorum policy may need several answers before a call
 * runs. If the app names lockout owners, several denials in a row by a person make the denial lockout refuse every
 * answer to that tool's requests until an owner unlocks it.
 */
import type { SessionEntry } from "@buildanagent/protocol";
import { type Resolution, type SignedPendingRequest, verifyResolution } from "@buildanagent/sdk";
import { refuseEd25519Signer } from "../approval-signer.js";
import { HarnessError } from "../errors.js";
import type { CodeCallResult, Harness } from "../harness.js";
import type { ApprovalReuse } from "../tools/types.js";
import {
  checkCodeCallRequest,
  checkCurrentCard,
  codeCallEffectKey,
  finishCodeCall,
  inCodeCallQueue,
  ioOf,
} from "./code-call.js";
import { codeCallRequestIds, pendingCodeCalls, type WaitingCodeCall } from "./code-call-log.js";
import {
  type DenialLockout,
  type DenialLockoutOptions,
  type DenialUnlock,
  denialLockout,
  type LockedAnswer,
  lockedAnswers,
  POLICY_APPROVER,
  refuseReservedApprover,
} from "./denial-lockout.js";
import { allowedRequests, type PendingApproval, pendingApprovals } from "./rebuild.js";
import { recordingReceipts } from "./receipt-writer.js";
import { type ResolutionRecord, type ResumeOptions, resumeTurn, type TurnResult } from "./runner.js";
import type { Session } from "./session.js";
import { checkReuse, checkSticky, groupIdOf } from "./sticky.js";

/** What a quorum policy says about one request: its answers are enough, not yet, a refusal, or too old. */
export type QuorumVerdict = "met" | "pending" | "rejected" | "expired";

/**
 * Decides when a request has enough answers. `resolutions` are every answer written for the request so far, oldest
 * first. The policy keeps its own clock, so it can expire a request by age or because the policy changed. `met` runs
 * the call, `rejected` and `expired` turn it into a denial, and `pending` leaves it waiting.
 */
export interface QuorumPolicy {
  /** Decides one waiting request from every answer recorded for it so far, oldest first. */
  evaluate(request: SignedPendingRequest, resolutions: readonly Resolution[]): Promise<QuorumVerdict> | QuorumVerdict;
}

const isDeny = (resolution: Resolution): boolean => "decision" in resolution && resolution.decision === "deny";

/** The default policy: the latest answer decides. Any answer that is not a deny runs the call, and a deny refuses it. */
export const oneResolution: QuorumPolicy = {
  evaluate(_request, resolutions) {
    const latest = resolutions.at(-1);
    if (latest === undefined) return "pending";
    return isDeny(latest) ? "rejected" : "met";
  },
};

/**
 * A policy that needs `needed` allows from distinct approvers, named by `Resolution.by`. A deny as the latest answer
 * refuses the call, and the allows before it do not count. An allow with no `by` counts as one anonymous approver, so a
 * quorum above one needs the host to name them. Throws `invalid_permission_config` unless `needed` is a whole number
 * of at least one.
 */
export function quorumOf(needed: number): QuorumPolicy {
  if (!Number.isInteger(needed) || needed < 1) {
    throw new HarnessError(
      "invalid_permission_config",
      `a quorum needs a whole number of approvers of at least 1, got ${needed}`,
    );
  }
  return {
    evaluate(_request, resolutions) {
      if (resolutions.length === 0) return "pending";
      if (isDeny(resolutions.at(-1) as Resolution)) return "rejected";
      const approvers = new Set(
        resolutions.filter((resolution) => !isDeny(resolution)).map((resolution) => resolution.by ?? "(unnamed)"),
      );
      return approvers.size >= needed ? "met" : "pending";
    },
  };
}

/**
 * The settings a resume takes besides the answers: a turn's settings, and what the answers cover. A code call's
 * resolution reads `hostContext`, `signal`, `clock`, `newId`, `sticky`, `group` and `requesterId`, and ignores the
 * rest: it makes no model call, so `budgetUsd` and the model settings have nothing to apply to.
 */
export interface ResolveOptions<H = unknown> extends Omit<ResumeOptions<H>, "resolutions" | "records"> {
  /**
   * Make each `allow` cover the same call again, for this run or for this session. A call whose approval card then
   * differs from the one this person approved asks again. An allow that is refused, such as one whose card has changed,
   * covers nothing.
   */
  readonly sticky?: "run" | "session";
  /**
   * For a shell tool, cover every command that starts with these words, not only the one approved. When the request has
   * a card, a command whose own card differs still asks.
   */
  readonly commandPrefix?: readonly string[];
  /**
   * Counts the answers as one, where the tool's `approvalReuse` allows it. `true` applies each answer to every pending
   * request of the step that has the same tool, the same input and the same approval card. A question must also have the
   * same wording, and never shares an answer with an approval. `"named"` adds no request: the resolutions must already
   * name requests of one such group, each with the one answer a person gave for all of them.
   */
  readonly group?: boolean | "named";
  /**
   * Who asked the agent. An answer whose `by` is this id is refused with `approver_is_requester`, because nobody
   * approves their own request. A handoff is the exception: whoever asked may report it as finished or cancelled.
   */
  readonly requesterId?: string;
}

/**
 * What `Approvals.resolve()` returns: the result of the turn or of the code call, and the answers a denial lockout
 * refused. Read `locked` after every call, because the harness reports a lock there and never throws for it.
 */
export type ResolveResult = (TurnResult | CodeCallResult) & {
  /** The answers that were not applied, because their request's case is locked. Empty when every answer was. */
  readonly locked: readonly LockedAnswer[];
};

/** The options of `createApprovals()`. */
export interface ApprovalsOptions extends DenialLockoutOptions {
  /** When a request has enough answers. Default `oneResolution`. It is never asked about a handoff. */
  readonly quorum?: QuorumPolicy;
  /** The secret values the host's credential store knows. A sticky allowance that covers one is refused. */
  readonly secrets?: () => readonly string[] | Promise<readonly string[]>;
}

/** The approvals of one harness. */
export interface Approvals<H = unknown> {
  /**
   * The requests of the session that still wait, each with the input its call would run with once approved: a paused
   * turn's, then the code calls', in the order they asked. An entry with `held: true` has its approval already and waits
   * only for the answer to a question or a handoff, so don't ask about it again.
   */
  pending(session: Session): Promise<PendingApproval[]>;
  /**
   * Answers waiting requests and resumes the turn. Each answer is written as an `approval_resolved` entry first. The
   * quorum policy then decides each request: `met` goes to the SDK, which verifies the request's signature, call and
   * input, so a tampered request runs nothing and is asked again; `rejected` and `expired` become denials; `pending`
   * leaves the call waiting, and the turn ends `awaiting_approval` again. Each approved call goes through the
   * permission pipeline again, and a deny now turns the approval into a denial. An approved call that waits behind an
   * open question or handoff runs only once that has its answer. Its approval stays valid, and the `resolve()` that
   * brings the answer uses it. When the handoff is cancelled or wasn't done, the call doesn't run. Calling it with no answers evaluates
   * the policy for every request of a paused turn, which is how such a request expires. It leaves a code call's request
   * waiting: the policy decides that call when it is next answered, so a late allow for an expired call comes back
   * `denied`.
   *
   * An answer to a code call's request resolves that call alone and returns a `CodeCallResult`. The request is checked
   * against its signature, the host context it binds, the call's recorded input and its card before anything is
   * written, and a request that fails throws `approval_refused` and runs nothing. The answer is then written and the
   * quorum policy decides. `met` decides the call again with the pipeline, so a deny written since the pause wins, and
   * then runs the tool with `options.hostContext` and `options.signal`, with no model call; `rejected` and `expired`
   * deny it; `pending` returns `awaiting_approval`. A request whose call already has a result, or started before a
   * crash, no longer waits, so its tool runs at most once.
   *
   * A handoff takes `{ requestId, report }`, with the report `finished` or `cancelled`, and its tool doesn't run again.
   * After `finished`, the harness's `checkHandoff` says what really happened. A handoff's signature, host context and
   * input are checked before anything is written, and one that fails throws `approval_refused` and keeps waiting. One
   * report is enough: the quorum policy is never asked, so it can't expire a handoff either. The denial lockout, a
   * sticky allowance and a grouped answer never cover one.
   *
   * Once `ApprovalsOptions.lockoutOwners` names someone, a person who denies one tool three times in a row locks it
   * (`maxConsecutiveDenials` and `denialCaseId` change the number and what is counted). Without owners nothing ever
   * locks. While a tool is locked, an answer to any of its requests, a denial included, is not applied and not written.
   * The result's `locked` lists each such answer with the code `APPROVAL_DENIAL_FLOOD`, and the other answers of the
   * same call are applied. The locked requests keep waiting, whatever the quorum policy says, until
   * `unlockDenialLockout()`, and a session whose turn waits on one takes no new turn. The model may still ask, and
   * calls that need no approval still run.
   *
   * An approval takes a `decision`, a question an `answer` and a handoff a `report`. Any other answer, and one that
   * gives two of them, throws `approval_refused` before anything is written.
   *
   * Throws `approval_not_pending` for a request that does not wait, `approval_unavailable` without a signer,
   * `approver_is_requester` when an approver is the requester, `approver_name_reserved` for a `by` of `policy`, the
   * name the harness signs its own refusals with, `approval_reuse_refused` when a tool's `approvalReuse` forbids a
   * sticky or grouped answer, `sticky_refused` for an interpreter prefix or a secret, and `invalid_code_call` for
   * answers that name a code call together with any other request. The host fills `Resolution.by` only after it has
   * authenticated the approver; the harness trusts what it is given.
   */
  resolve(session: Session, resolutions: readonly Resolution[], options?: ResolveOptions<H>): Promise<ResolveResult>;
  /**
   * Unlocks a case that a person denied too many times in a row, and starts its count over. It writes a
   * `denial_lockout_unlocked` entry with the case and the owner, so the unlock holds after a restart. The session must
   * be open with its lock. Before the session's first turn nothing can be locked, so an owner's unlock succeeds and
   * writes nothing. Call it from your own code for a person you have authenticated, and never offer it as a tool.
   *
   * Throws `unlock_refused` for a `by` that is not in `ApprovalsOptions.lockoutOwners`, for every caller when that list
   * is empty or not set, and for an empty case.
   */
  unlockDenialLockout(session: Session, unlock: DenialUnlock): Promise<void>;
}

const decisionOf = (resolution: Resolution): "allow" | "deny" | undefined =>
  "decision" in resolution ? resolution.decision : undefined;

/** Copies an answer to the other requests of its group, each with the same decision, reason and approver. */
function expandGroup(
  resolutions: readonly Resolution[],
  groups: ReadonlyMap<string, string[]>,
  groupOf: ReadonlyMap<string, string>,
): Resolution[] {
  const out = new Map<string, Resolution>(resolutions.map((resolution) => [resolution.requestId, resolution]));
  for (const resolution of resolutions) {
    for (const other of groups.get(groupOf.get(resolution.requestId) ?? "") ?? []) {
      if (!out.has(other)) out.set(other, { ...resolution, requestId: other });
    }
  }
  return [...out.values()];
}

/** The answers already written for each request, oldest first. */
export function answersByRequest(path: readonly SessionEntry[]): Map<string, Resolution[]> {
  const answers = new Map<string, Resolution[]>();
  for (const entry of path) {
    if (entry.type === "approval_resolved") {
      answers.set(entry.resolution.requestId, [...(answers.get(entry.resolution.requestId) ?? []), entry.resolution]);
    }
  }
  return answers;
}

/**
 * The kinds of answer a resolution gives. Its type allows one, but a host's data may hold more, or an undefined one.
 */
function answerKindsOf(resolution: Resolution): string[] {
  const { decision, answer, report } = resolution as Partial<Record<"decision" | "answer" | "report", unknown>>;
  return Object.entries({ decision, answer, report }).flatMap(([kind, value]) => (value === undefined ? [] : [kind]));
}

const refusedAnswer = (requestId: string, cause: string) =>
  new HarnessError(
    "approval_refused",
    `the answer to request ${requestId} failed its check (${cause}), so nothing was written`,
  );

/**
 * Refuses an answer set that can't be applied: no signer, an answer twice, a request that doesn't wait, a
 * self-approval, an answer signed with the harness's own name, which would keep a person's denial out of the
 * lockout's count, or an answer of two kinds, such as an allow that also reports a handoff.
 */
export function checkAnswers<H>(
  harness: Harness<H>,
  waiting: readonly SignedPendingRequest[],
  resolutions: readonly Resolution[],
  requesterId: string | undefined,
): void {
  if (harness.signer === undefined) {
    throw new HarnessError("approval_unavailable", "the harness has no signer, so no approval can be checked");
  }
  refuseEd25519Signer(harness.signer);
  const requests = new Map(waiting.map((request) => [request.id, request]));
  const named = new Set<string>();
  for (const resolution of resolutions) {
    if (named.has(resolution.requestId)) {
      throw new HarnessError("approval_not_pending", `request ${resolution.requestId} is answered twice in one resume`);
    }
    named.add(resolution.requestId);
    const request = requests.get(resolution.requestId);
    if (request === undefined) {
      throw new HarnessError("approval_not_pending", `no request ${resolution.requestId} is waiting in this session`);
    }
    refuseReservedApprover(resolution);
    // The person who asked the agent is usually the one who signs in, so they may answer a handoff. The request decides
    // that, never the answer: a report added to an allow would otherwise let them approve their own request.
    if (requesterId !== undefined && resolution.by === requesterId && request.kind !== "handoff") {
      throw new HarnessError("approver_is_requester", `the approver ${resolution.by} is the one who asked`);
    }
    if (answerKindsOf(resolution).length > 1) throw refusedAnswer(request.id, "resolution_mismatch");
  }
}

/**
 * Whether an answer is of the one kind that an approval or a question takes: a decision or a text. A handoff's answer
 * gets the full check of `refuseUnusableAnswers()` instead. A quorum policy sees no answer that fails this, because
 * `quorumOf()` counts every answer that isn't a denial. `fitsKind()` in agent-safety holds the same rule, but it is
 * private to `verifyResolution()`, so a change to one needs a change to the other.
 */
function fitsRequest({ kind }: SignedPendingRequest, resolution: Resolution): boolean {
  if (answerKindsOf(resolution).length !== 1) return false;
  // The value comes from a host or an older log, so its type is no proof of what it holds.
  const { decision, answer } = resolution as Partial<Record<"decision" | "answer", unknown>>;
  return kind === "approval" ? decision === "allow" || decision === "deny" : typeof answer === "string";
}

/**
 * Throws `approval_refused`, with the cause, for the first answer that could not count, so that the log never holds it:
 * one of a kind its request doesn't take, or any answer to a handoff whose signature, host context or input fails its
 * check. An approval's signature is checked later, when the turn resumes, because a tampered one is asked again. Call
 * `checkAnswers()` first: it makes sure that there is a signer and that every answer names a waiting request.
 */
async function refuseUnusableAnswers<H>(
  harness: Harness<H>,
  waiting: readonly PendingApproval[],
  resolutions: readonly Resolution[],
  hostContext: H | undefined,
): Promise<void> {
  const pendingById = new Map(waiting.map((pending) => [pending.request.id, pending]));
  for (const resolution of resolutions) {
    // `checkAnswers()` refused every answer to a request that doesn't wait.
    const { request, input } = pendingById.get(resolution.requestId) as PendingApproval;
    if (request.kind !== "handoff") {
      if (fitsRequest(request, resolution)) continue;
      throw refusedAnswer(request.id, "resolution_mismatch");
    }
    const check = await verifyResolution(request, resolution, {
      // `checkAnswers()` refused a harness without a signer.
      signer: harness.signer as NonNullable<Harness<H>["signer"]>,
      call: { callId: request.callId, tool: request.tool, input },
      ...(hostContext === undefined ? {} : { app: hostContext }),
    });
    if (!check.ok) throw refusedAnswer(request.id, check.cause);
  }
}

/** The synthetic denial for a request the policy refused or let expire, with the record that puts it in the log. */
function denial(requestId: string, verdict: "rejected" | "expired"): ResolutionRecord {
  const reason = verdict === "expired" ? "the approval expired" : "the approval was rejected";
  return { resolution: { requestId, decision: "deny", reason, by: POLICY_APPROVER } };
}

/** An answer without what it would cover: a sticky allowance only takes effect once the quorum is met and the call runs. */
const plain = ({ resolution, groupId }: ResolutionRecord): ResolutionRecord => ({
  resolution,
  ...(groupId === undefined ? {} : { groupId }),
});

/** What the SDK is given for one request, and the entries to write for it, once the quorum policy has decided. */
function outcomeOf(
  verdict: QuorumVerdict,
  requestId: string,
  answers: readonly Resolution[],
  fresh: readonly ResolutionRecord[],
  isAllowInLog: boolean,
): { forRun?: Resolution; records: ResolutionRecord[] } {
  const latest = answers.at(-1);
  if (verdict === "met" && latest !== undefined) {
    const given = answers.findLast((answer) => !isDeny(answer)) ?? latest;
    // A verdict that flips with no new answer (a clock, a policy) still writes the answer the run is given, unmarked.
    // An allow that is in the log unmarked isn't written again, because its call has only waited for another answer.
    return { forRun: given, records: fresh.length > 0 || isAllowInLog ? [...fresh] : [{ resolution: given }] };
  }
  if (verdict === "rejected" || verdict === "expired") {
    // A person's own deny is already in the log; a refusal or an expiry by the policy gets an entry of its own.
    if (verdict === "rejected" && latest !== undefined && isDeny(latest))
      return { forRun: latest, records: fresh.map(plain) };
    const refusal = denial(requestId, verdict);
    return { forRun: refusal.resolution, records: [...fresh.map(plain), refusal] };
  }
  return { records: fresh.map((record) => ({ ...plain(record), quorum: "pending" as const })) };
}

/**
 * What each waiting request gets once the quorum policy has looked at it. The policy never sees a handoff, which gets
 * its report or keeps waiting. Every other request gets the answer the SDK applies for `met`, a denial for `rejected`
 * and `expired`, and nothing for `pending`, whose new answers are marked as waited on so a crash of this resume never
 * counts them as given. `allowedInLog` holds the requests that the log already says were allowed. The records returned are the entries to write, denials by the policy included, so the log tells
 * an expiry from any other refusal.
 */
export async function settled(
  policy: QuorumPolicy,
  waiting: readonly Pick<PendingApproval, "request">[],
  earlier: ReadonlyMap<string, Resolution[]>,
  records: readonly ResolutionRecord[],
  allowedInLog: ReadonlySet<string> = new Set(),
): Promise<{ forRun: Resolution[]; records: ResolutionRecord[] }> {
  const forRun: Resolution[] = [];
  const out: ResolutionRecord[] = [];
  for (const { request } of waiting) {
    const fresh = records.filter((record) => record.resolution.requestId === request.id);
    if (request.kind === "handoff") {
      // One person's report settles a handoff, and nothing else does: a denial would say nothing about what they did.
      forRun.push(...fresh.map((record) => record.resolution));
      out.push(...fresh);
      continue;
    }
    // A log from an earlier release may hold an answer that doesn't fit.
    const answers = [...(earlier.get(request.id) ?? []), ...fresh.map((record) => record.resolution)].filter((answer) =>
      fitsRequest(request, answer),
    );
    const verdict = await policy.evaluate(request, answers);
    const outcome = outcomeOf(verdict, request.id, answers, fresh, allowedInLog.has(request.id));
    if (outcome.forRun !== undefined) forRun.push(outcome.forRun);
    out.push(...outcome.records);
  }
  return { forRun, records: out };
}

/** `settled()` for a paused turn: an approval in the log counts again while its call waits for another answer. */
const settledWithLog = (
  policy: QuorumPolicy,
  waiting: readonly PendingApproval[],
  path: readonly SessionEntry[],
  records: readonly ResolutionRecord[],
) => settled(policy, waiting, answersByRequest(path), records, allowedRequests(path));

/** The harness and quorum policy each `Approvals` was made with, so a sandbox escalation shares them. */
const made = new WeakMap<object, { readonly harness: Harness<never>; readonly quorum: QuorumPolicy }>();

/** The harness and quorum policy `approvals` was made with, or `undefined` for one `createApprovals()` did not make. */
export function approvalsBinding<H>(
  approvals: Approvals<H>,
): { readonly harness: Harness<H>; readonly quorum: QuorumPolicy } | undefined {
  return made.get(approvals) as { readonly harness: Harness<H>; readonly quorum: QuorumPolicy } | undefined;
}

/**
 * Creates the approvals of `harness`, which needs a `signer` to check the requests it resumes.
 *
 * Throws `invalid_permission_config` for a `signer` that uses Ed25519, for a `maxConsecutiveDenials` that is not a
 * whole number of at least 1 or is set without `lockoutOwners`, for a `lockoutOwners` that is not an array, and for an
 * id in it that is not a non-empty string.
 */
export function createApprovals<H = unknown>(harness: Harness<H>, settings: ApprovalsOptions = {}): Approvals<H> {
  refuseEd25519Signer(harness.signer);
  const policy = settings.quorum ?? oneResolution;
  const lockout = denialLockout(harness.registry, settings);
  const approvals: Approvals<H> = {
    async pending(session) {
      const path = await session.path();
      return [...pendingApprovals(path), ...pendingCodeCalls(path).map(({ call: _call, ...pending }) => pending)];
    },
    async resolve(session, resolutions, options = {}) {
      if (options.sticky !== undefined && settings.quorum !== undefined) {
        throw new HarnessError(
          "sticky_refused",
          "a sticky allowance needs the default policy: one approver's click would otherwise skip the quorum on every later call",
        );
      }
      const path = await session.path();
      const codeRequests = codeCallRequestIds(path);
      if (resolutions.some((resolution) => codeRequests.has(resolution.requestId))) {
        if (resolutions.length !== 1) {
          throw new HarnessError(
            "invalid_code_call",
            "a code call's request is answered on its own, in a resolve() that answers nothing else",
          );
        }
        const only = resolutions[0] as Resolution;
        return inCodeCallQueue(session, () =>
          recordingReceipts(session, harness, options, () =>
            resolveCodeCall(harness, session, { policy, lockout, settings }, only, options),
          ),
        );
      }
      const waiting = pendingApprovals(path);
      checkAnswers(
        harness,
        waiting.map(({ request }) => request),
        resolutions,
        options.requesterId,
      );
      await refuseUnusableAnswers(harness, waiting, resolutions, options.hostContext);
      const records = await recordsFor(harness, waiting, resolutions, options, await (settings.secrets?.() ?? []));
      const caseByLockedRequest = lockout.lockedRequests(path, waiting);
      const locked = lockedAnswers(
        caseByLockedRequest,
        records.map((record) => record.resolution.requestId),
      );
      // `settled()` drops the answers to a request it isn't given, so a locked request keeps waiting and nothing is
      // written for it. The policy isn't asked about it either, because an answer it already has could let the call
      // run.
      const open = waiting.filter(({ request }) => !caseByLockedRequest.has(request.id));
      const { forRun, records: toWrite } = await settledWithLog(policy, open, path, records);
      const result = await resumeTurn(session, harness, { ...options, resolutions: forRun, records: toWrite });
      return { ...result, locked };
    },
    async unlockDenialLockout(session, unlock) {
      lockout.checkUnlock(unlock);
      const { caseId, by } = unlock;
      await inCodeCallQueue(session, async () => {
        // A session's first entry must be its header, which its first turn or code call writes.
        if ((await session.path()).length === 0) return;
        await ioOf(session, unlock).write("user", { type: "denial_lockout_unlocked", caseId, by });
      });
    },
  };
  made.set(approvals, { harness: harness as Harness<never>, quorum: policy });
  return approvals;
}

const nameOf = <H>(harness: Harness<H>, tool: string): string => harness.registry.get(tool)?.canonicalName ?? tool;
const reuseOf = <H>(harness: Harness<H>, tool: string): ApprovalReuse =>
  harness.registry.get(tool)?.approvalReuse ?? "both";

/**
 * The group each waiting request belongs to: its requests, and the id each request's group has. A handoff is a group of
 * its own, because a report on one step says nothing about another. An approval and a question never share a group,
 * because neither takes the other's answer.
 */
async function groupsOf<H>(harness: Harness<H>, waiting: readonly PendingApproval[]) {
  const groups = new Map<string, string[]>();
  const groupOf = new Map<string, string>();
  for (const { request, input } of waiting) {
    const id = request.kind === "handoff" ? request.id : await groupIdOf(nameOf(harness, request.tool), input, request);
    groupOf.set(request.id, id);
    groups.set(id, [...(groups.get(id) ?? []), request.id]);
  }
  return { groups, groupOf };
}

/** One entry to write: the answer, and, for an allow that is sticky, what it covers once the refusals have passed. */
function recordOf<H>(
  harness: Harness<H>,
  pending: PendingApproval,
  resolution: Resolution,
  groupId: string | undefined,
  options: ResolveOptions<H>,
  secrets: readonly string[],
): ResolutionRecord {
  const grouped = groupId === undefined ? {} : { groupId };
  if (decisionOf(resolution) !== "allow" || options.sticky === undefined) return { resolution, ...grouped };
  const { request, input } = pending;
  checkReuse(request.tool, reuseOf(harness, request.tool), "sticky");
  checkSticky(input, options.commandPrefix, secrets);
  const match =
    options.commandPrefix === undefined
      ? { inputHash: request.inputHash }
      : { commandPrefix: [...options.commandPrefix] };
  const version = request.policyVersion === undefined ? {} : { policyVersion: request.policyVersion };
  const card = request.cardHash === undefined ? {} : { cardHash: request.cardHash };
  return {
    resolution,
    sticky: options.sticky,
    allowance: { tool: nameOf(harness, request.tool), ...match, ...version, ...card },
    ...grouped,
  };
}

/** The entries to write: each answer, expanded to its group, with what it covers beyond its own call. */
async function recordsFor<H>(
  harness: Harness<H>,
  waiting: readonly PendingApproval[],
  resolutions: readonly Resolution[],
  options: ResolveOptions<H>,
  secrets: readonly string[],
): Promise<ResolutionRecord[]> {
  const isGrouped = options.group === true || options.group === "named";
  const { groups, groupOf } = isGrouped
    ? await groupsOf(harness, waiting)
    : { groups: new Map<string, string[]>(), groupOf: new Map<string, string>() };
  const expanded = options.group === true ? expandGroup(resolutions, groups, groupOf) : [...resolutions];
  if (options.group === "named" && new Set(resolutions.map(({ requestId }) => groupOf.get(requestId))).size > 1) {
    throw new HarnessError(
      "approval_reuse_refused",
      "one answer to named requests must be for calls that are the same and show the same card, and questions must ask the same thing",
    );
  }
  const byId = new Map(waiting.map((entry) => [entry.request.id, entry]));
  // Only a group that really joins requests needs its tool to allow one answer for several calls.
  for (const resolution of expanded) {
    const group = groups.get(groupOf.get(resolution.requestId) ?? "") ?? [];
    const joined = options.group === "named" ? resolutions.length : group.length;
    const tool = (byId.get(resolution.requestId) as PendingApproval).request.tool;
    if (joined > 1) checkReuse(tool, reuseOf(harness, tool), "group");
  }
  return expanded.map((resolution) =>
    recordOf(
      harness,
      byId.get(resolution.requestId) as PendingApproval,
      resolution,
      groupOf.get(resolution.requestId),
      options,
      secrets,
    ),
  );
}

/** What decides an answer: the quorum policy, the denial lockout and the host's settings. */
interface ResolveRules {
  readonly policy: QuorumPolicy;
  readonly lockout: DenialLockout;
  readonly settings: ApprovalsOptions;
}

/**
 * Resolves one code call: the answer is checked against the call's signed request, written with what it covers, and
 * settled by the quorum policy, and the call then waits, is denied, or runs with no model step.
 */
async function resolveCodeCall<H>(
  harness: Harness<H>,
  session: Session,
  { policy, lockout, settings }: ResolveRules,
  resolution: Resolution,
  options: ResolveOptions<H>,
): Promise<ResolveResult> {
  const path = await session.path();
  const waiting = pendingCodeCalls(path);
  checkAnswers(
    harness,
    waiting.map(({ request }) => request),
    [resolution],
    options.requesterId,
  );
  const call = waiting.find((entry) => entry.request.id === resolution.requestId) as WaitingCodeCall;
  const effectKey = () => codeCallEffectKey(session, harness, harness.registry.get(call.call.tool), call.call);
  const locked = lockedAnswers(lockout.lockedRequests(path, [call]), [resolution.requestId]);
  if (locked.length > 0) {
    const { callId } = call.call;
    return { status: "awaiting_approval", callId, pending: call.request, effectKey: await effectKey(), locked };
  }
  await checkCodeCallRequest(harness, call, resolution, options.hostContext);
  if (options.group === true) checkReuse(call.request.tool, reuseOf(harness, call.request.tool), "group");
  const record = recordOf(harness, call, resolution, undefined, options, await (settings.secrets?.() ?? []));
  const outcome = await settled(policy, [call], answersByRequest(path), [record]);
  await checkCurrentCard(harness, call, outcome.forRun[0], options.hostContext);
  const result = await finishCodeCall(
    harness,
    session,
    call,
    { forRun: outcome.forRun[0], records: outcome.records, effectKey: await effectKey() },
    options,
  );
  return { ...result, locked };
}
