/**
 * Leases in the permission pipeline: whether a signed lease approves a call that would otherwise wait for a person, and
 * whether one refuses it. A lease approves only when everything it asks for is known and met, and when several active
 * leases cover a call, all of them must approve it. Any doubt, a store that fails included, leaves the decision to the
 * remaining rules and the mode. A lease changed after it was signed is not doubt: it refuses the calls it claims.
 */
import {
  type CapabilityLease,
  type HostPattern,
  type LeaseCheck,
  type LeaseScope,
  parseHostPattern,
  parseHttpMethod,
  verifyLease,
} from "@buildanagent/agent-safety";
import { callKeyOf } from "./call-key.js";
import { needsPersonsYes } from "./needs-persons-yes.js";
import type { Target } from "./rules.js";
import type {
  Decision,
  LeaseConfig,
  LeaseFailure,
  LeaseOperation,
  LeaseStore,
  PolicyContext,
  ToolCall,
} from "./types.js";

/**
 * A call that leases approved, with what they counted for it, so that a second decision on it can take the first one's
 * place. A lease without a daily limit counts nothing.
 */
export interface LeasedCall {
  /** The key the call is counted under. A second decision that counts under it takes nothing more. */
  readonly callKey: string;
  /** Takes back this decision's counts. A lease that a second decision counted meanwhile keeps the call counted. */
  giveBack(runReportingFailure: RunReportingFailure): Promise<void>;
}

/** An allow that leases gave. It is a class, so that nothing a host callback returns can pass for one. */
export class LeaseApproval {
  readonly decision: Decision;
  readonly leased: LeasedCall;

  constructor(decision: Decision, leased: LeasedCall) {
    this.decision = decision;
    this.leased = leased;
  }
}

/** The leases that approve a call, and what they counted for it. */
interface Approvers {
  readonly leases: readonly CapabilityLease[];
  readonly leased: LeasedCall;
}

/** The leases as they stand for one call. */
export interface OpenLeases {
  /** The denial of the first lease that refuses the call: a changed one that names it, or one that forbids the tool. */
  refusal(): Promise<Decision | undefined>;
  /**
   * The approval of every active lease that covers the call. If one of them doesn't approve, there is none. It counts
   * the call once against each, under the key that `earlier` counted it under when the call was approved before.
   * It takes no count for a call that runs only with a person's yes, though each limit must still have room.
   */
  approval(earlier: LeasedCall | undefined): Promise<LeaseApproval | undefined>;
}

// How often a pipeline asks the store to delete the counts of expired leases.
const CLEANUP_EVERY_MS = 60 * 60 * 1000;

/** `leaseId` is `undefined` for a changed lease whose id can't be read. */
const decide = (leaseId: string | undefined, decision: "allow" | "deny", why: string): Decision => ({
  decision,
  reason: `the lease ${leaseId ?? "with an unreadable id"} ${why}`,
  rule: `lease:${leaseId ?? "unreadable"}`,
  by: "lease",
});

const namesAny = (tools: readonly string[] | undefined, target: Target): boolean =>
  (tools ?? []).some((tool) => target.names.includes(tool));

/** A lease, or what a changed one claims. */
type NamesHosts = { readonly scope: Pick<LeaseScope, "allowedHosts"> };

/** The hosts a lease names. A text that isn't a host names none. */
const hostsOf = (lease: NamesHosts): HostPattern[] =>
  lease.scope.allowedHosts.map((host) => parseHostPattern(host)).filter((host) => host !== undefined);

/** Whether a call reaches any host the lease names, on any port. A call whose hosts are unknown reaches none. */
const reaches = (lease: NamesHosts, target: Target): boolean => target.web?.reachesAny(hostsOf(lease)) ?? false;

/** Whether the lease names the call's tool, its method and the host of every one of its URLs. */
function covers(lease: CapabilityLease, target: Target): boolean {
  const { tools, denyTools, allowedMethods } = lease.scope;
  const { web } = target;
  if (web === undefined || !namesAny(tools, target) || namesAny(denyTools, target)) return false;
  if (allowedMethods !== "unlimited") {
    const methods = allowedMethods.map(parseHttpMethod);
    if (web.method === undefined || !methods.includes(web.method)) return false;
  }
  return web.staysOn(hostsOf(lease));
}

/** Runs a call to the store or to one of the app's functions. A failure is reported and then thrown on. */
export type RunReportingFailure = <T>(
  source: LeaseFailure["source"],
  leaseId: string | undefined,
  run: () => Promise<T>,
) => Promise<T>;

/** Reports the first failure of one decision to the app, and leaves the rest out, so a failing store can't flood it. */
export function failureReporter(config: LeaseConfig | undefined, tool: string): RunReportingFailure {
  let hasReported = false;
  return async (source, leaseId, run) => {
    try {
      return await run();
    } catch (error) {
      if (!hasReported) {
        hasReported = true;
        report(config, error, { source, tool, ...(leaseId === undefined ? {} : { leaseId }) });
      }
      throw error;
    }
  };
}

/** The promise of the app's function isn't awaited and its failure is ignored, so it changes no decision. */
function report(config: LeaseConfig | undefined, error: unknown, failure: LeaseFailure): void {
  // An async function, so a throw becomes a rejection too.
  const told = async (): Promise<void> => config?.onError?.(error, failure);
  told().catch(() => undefined);
}

/** Takes counts back. One that can't be taken back stays, and keeps no other. */
async function giveBack(
  store: LeaseStore,
  operations: readonly LeaseOperation[],
  runReportingFailure: RunReportingFailure,
): Promise<void> {
  await Promise.allSettled(
    operations.map((operation) =>
      runReportingFailure("store", operation.leaseId, async () => store.undoReservation(operation)),
    ),
  );
}

/** Judges calls against the leases of one pipeline. The pipeline creates it only when leases are enabled. */
export class LeaseEvaluator {
  readonly #config: LeaseConfig;
  readonly #clock: () => Date;
  #nextCleanup = Number.NEGATIVE_INFINITY;

  constructor(config: LeaseConfig) {
    this.#config = config;
    this.#clock = config.clock ?? (() => new Date());
  }

  /** Verifies every lease once for this call. */
  async open(
    call: ToolCall,
    ctx: PolicyContext,
    target: Target,
    runReportingFailure: RunReportingFailure,
  ): Promise<OpenLeases> {
    // Not awaited, because a slow or failed cleanup must not change a decision.
    this.#cleanUp(runReportingFailure).catch(() => undefined);
    const options = { signer: this.#config.signer, now: this.#clock };
    const checks = await Promise.all(this.#config.signed.map((lease) => verifyLease(lease, options)));
    // Every lease that could cover the call, so that the order of the leases never decides the limit.
    const mayCover = checks.flatMap((check) =>
      check.ok && namesAny(check.lease.scope.tools, target) ? check.lease : [],
    );
    target.web?.countLeaseHosts(mayCover.reduce((sum, { scope }) => sum + scope.allowedHosts.length, 0));
    const judge = new LeaseJudge(this.#config, this.#clock, runReportingFailure);
    return {
      refusal: () => judge.refusal(checks, ctx, target),
      approval: (earlier) => judge.approval(checks, call, ctx, target, earlier),
    };
  }

  async #cleanUp(runReportingFailure: RunReportingFailure): Promise<void> {
    const now = this.#clock();
    if (now.getTime() < this.#nextCleanup) return;
    this.#nextCleanup = now.getTime() + CLEANUP_EVERY_MS;
    await runReportingFailure("store", undefined, async () => this.#config.store.deleteExpired(now));
  }
}

/** Judges one call against the verified leases. */
class LeaseJudge {
  readonly #config: LeaseConfig;
  readonly #clock: () => Date;
  readonly #runReportingFailure: RunReportingFailure;

  constructor(config: LeaseConfig, clock: () => Date, runReportingFailure: RunReportingFailure) {
    this.#config = config;
    this.#clock = clock;
    this.#runReportingFailure = runReportingFailure;
  }

  async refusal(checks: readonly LeaseCheck[], ctx: PolicyContext, target: Target): Promise<Decision | undefined> {
    for (const check of checks) {
      if (!check.ok) {
        if (check.cause !== "invalid_signature") continue;
        // What a changed lease says is untrusted, so it only ever narrows what the agent may do.
        const { tools, denyTools } = check.claimed.scope;
        if (namesAny([...tools, ...denyTools], target) && reaches(check.claimed, target)) {
          return decide(check.claimed.leaseId, "deny", "is not what was signed, so it was refused");
        }
        continue;
      }
      const { lease } = check;
      const forbids = namesAny(lease.scope.denyTools, target) && reaches(lease, target);
      // While the store can't say whether the lease was revoked, the call is left to the other rules.
      if (forbids && (await this.#isActive(lease, ctx).catch(() => false))) {
        return decide(lease.leaseId, "deny", "forbids this tool on this host");
      }
    }
    return undefined;
  }

  /** Anything that throws is doubt, and doubt approves nothing. */
  async approval(
    checks: readonly LeaseCheck[],
    call: ToolCall,
    ctx: PolicyContext,
    target: Target,
    earlier: LeasedCall | undefined,
  ): Promise<LeaseApproval | undefined> {
    try {
      const leases = await this.#activeLeases(checks, ctx, target);
      for (const lease of leases) {
        if (!(await this.#isWithinPrice(lease, call, ctx)) || !(await this.#passesChecks(lease, call, ctx))) {
          return undefined;
        }
      }
      // Last, because a count is given back only when a lease then doesn't approve the call.
      const callKey = earlier?.callKey ?? (await callKeyOf(call, ctx));
      const approvers = needsPersonsYes(call, ctx)
        ? await this.#approversWithoutCount(leases, callKey, ctx)
        : await this.#countAndRecheck(leases, callKey, ctx);
      if (approvers === undefined) return undefined;
      const [approving, ...others] = approvers.leases;
      if (approving === undefined) return undefined;
      const names = others.map(({ leaseId }) => leaseId);
      const decision = decide(approving.leaseId, "allow", ["covers this call", ...names].join(", as does "));
      return new LeaseApproval(decision, approvers.leased);
    } catch {
      return undefined;
    }
  }

  /** The leases that cover the call and are in force. */
  async #activeLeases(checks: readonly LeaseCheck[], ctx: PolicyContext, target: Target): Promise<CapabilityLease[]> {
    const active: CapabilityLease[] = [];
    for (const check of checks) {
      if (check.ok && covers(check.lease, target) && (await this.#isActive(check.lease, ctx))) active.push(check.lease);
    }
    return active;
  }

  /** Whether the lease was signed for the current policy and is not revoked. Rejects when the store can't tell. */
  async #isActive(lease: CapabilityLease, ctx: PolicyContext): Promise<boolean> {
    if (lease.policyVersion !== ctx.policyVersion) return false;
    return !(await this.#askStore(lease, (store) => store.isRevoked(lease.leaseId)));
  }

  /** Makes one call to the store about a lease. */
  #askStore<T>({ leaseId }: { readonly leaseId: string }, ask: (store: LeaseStore) => Promise<T>): Promise<T> {
    return this.#runReportingFailure("store", leaseId, async () => ask(this.#config.store));
  }

  async #isWithinPrice(lease: CapabilityLease, call: ToolCall, ctx: PolicyContext): Promise<boolean> {
    const cap = lease.scope.maxUnitPriceUsd;
    if (cap === "unlimited") return true;
    return this.#runReportingFailure("unitPrice", lease.leaseId, async () => {
      const price = await this.#config.unitPrice?.(call, ctx);
      if (price === undefined || price.currency !== "USD") return false;
      return Number.isFinite(price.amount) && price.amount >= 0 && price.amount <= cap;
    });
  }

  async #passesChecks(lease: CapabilityLease, call: ToolCall, ctx: PolicyContext): Promise<boolean> {
    const required = lease.scope.requireCheckPass ?? [];
    if (required.length === 0) return true;
    return this.#runReportingFailure("checkVerdicts", lease.leaseId, async () => {
      const verdicts = await this.#config.checkVerdicts?.(call, required, ctx);
      if (verdicts === undefined) return false;
      return required.every((id) => Object.hasOwn(verdicts, id) && verdicts[id] === "YES");
    });
  }

  /**
   * Counts the call against every lease with a daily limit, and returns the leases that approve it, if any. A lease
   * may end or be revoked while the prices, the checks and the counts are read, so each is looked at once more
   * afterwards. One that is no longer in force plays no part, so the counts are given back and taken again without it.
   */
  async #countAndRecheck(
    leases: readonly CapabilityLease[],
    callKey: string,
    ctx: PolicyContext,
  ): Promise<Approvers | undefined> {
    let remaining = leases;
    while (remaining.length > 0) {
      const operations = this.#operationsOf(remaining, callKey);
      if (!(await this.#reserveAll(operations))) return undefined;
      // A store that can't say whether a lease was revoked is doubt, and doubt approves nothing.
      const inForce = await this.#stillInForce(remaining, ctx).catch(() => []);
      if (inForce.length === remaining.length) {
        const { store } = this.#config;
        return { leases: remaining, leased: { callKey, giveBack: (run) => giveBack(store, operations, run) } };
      }
      await this.#giveBack(operations);
      remaining = inForce;
    }
    return undefined;
  }

  /**
   * The leases that would approve the call, as `#countAndRecheck()` finds them, with nothing written to the store. So
   * there is no count to give back, and none that a process that dies could leave behind.
   */
  async #approversWithoutCount(
    leases: readonly CapabilityLease[],
    callKey: string,
    ctx: PolicyContext,
  ): Promise<Approvers | undefined> {
    if (!(await this.#haveRoom(this.#operationsOf(leases, callKey)))) return undefined;
    const inForce = await this.#stillInForce(leases, ctx);
    return { leases: inForce, leased: { callKey, giveBack: async () => {} } };
  }

  async #stillInForce(leases: readonly CapabilityLease[], ctx: PolicyContext): Promise<CapabilityLease[]> {
    const inForce: CapabilityLease[] = [];
    for (const lease of leases) {
      const isActive = await this.#isActive(lease, ctx);
      // Written as "before the end", so a clock with no valid time counts as past it.
      if (isActive && this.#clock().getTime() < Date.parse(lease.expiresAt)) inForce.push(lease);
    }
    return inForce;
  }

  #operationsOf(leases: readonly CapabilityLease[], callKey: string): LeaseOperation[] {
    const day = this.#clock().toISOString().slice(0, "2026-12-24".length);
    const decisionId = globalThis.crypto.randomUUID();
    return leases.flatMap(({ leaseId, expiresAt, scope }) =>
      scope.maxDailyOps === "unlimited"
        ? []
        : [{ leaseId, expiresAt, day, limit: scope.maxDailyOps, callKey, decisionId }],
    );
  }

  /** Takes every count or none. A process that dies in between leaves the counts it had taken. */
  async #reserveAll(operations: readonly LeaseOperation[]): Promise<boolean> {
    // Every lease is asked before any counts, so a lease that is used up doesn't cost the others a count.
    if (!(await this.#haveRoom(operations))) return false;
    const tried: LeaseOperation[] = [];
    for (const operation of operations) {
      // Listed first, because a store that fails may have counted the call before it did.
      tried.push(operation);
      if (await this.#reserves(operation)) continue;
      await this.#giveBack(tried);
      return false;
    }
    return true;
  }

  async #haveRoom(operations: readonly LeaseOperation[]): Promise<boolean> {
    for (const operation of operations) {
      if ((await this.#askStore(operation, (store) => store.hasRoom(operation))) !== true) return false;
    }
    return true;
  }

  async #reserves(operation: LeaseOperation): Promise<boolean> {
    try {
      return (await this.#askStore(operation, (store) => store.reserveOperation(operation))) === "reserved";
    } catch {
      return false;
    }
  }

  #giveBack(operations: readonly LeaseOperation[]): Promise<void> {
    return giveBack(this.#config.store, operations, this.#runReportingFailure);
  }
}
