/**
 * Leases in the permission pipeline: whether a signed lease approves a call that would otherwise wait for a person, and
 * whether one refuses it. A lease approves only when everything it asks for is known and met, and when several active
 * leases cover a call, all of them must approve it. Any doubt, a store that fails included, leaves the call to the
 * normal question. A lease changed after it was signed is not doubt: it refuses the calls it claims to cover.
 */
import { type CapabilityLease, type ClaimedLease, type LeaseCheck, verifyLease } from "@buildanagent/agent-safety";
import { callKeyOf } from "./call-key.js";
import { OperationLog, recordOf } from "./operation-log.js";
import type { Target } from "./rules.js";
import type { Decision, LeaseConfig, LeaseOperation, LeaseStore, PolicyContext, ToolCall } from "./types.js";
import { hostCovers, type MatchFor, type WebUrl } from "./web.js";

/** The leases as they stand for one call. */
export interface OpenLeases {
  /** The denial of the first lease that refuses the call: a changed one that claims it, or one that forbids the tool. */
  refusal(): Promise<Decision | undefined>;
  /**
   * The approval of every active lease that covers the call. If one of them doesn't approve, there is none. It counts
   * the call once against each.
   */
  approval(): Promise<Decision | undefined>;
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

const onAllowedHost = (lease: ClaimedLease, url: WebUrl | undefined, use: MatchFor): boolean =>
  url !== undefined && lease.scope.allowedHosts.some((host) => hostCovers(host, url, use));

/** Whether a call reaches any host the lease names, on any port. A call whose hosts are unknown reaches none. */
const reaches = (lease: ClaimedLease, target: Target): boolean =>
  target.web?.urls.some((url) => onAllowedHost(lease, url, "restrict")) ?? false;

/** Whether the lease names the call's tool, its method and the host of every one of its URLs. */
function covers(lease: CapabilityLease, target: Target): boolean {
  const { tools, denyTools, allowedMethods } = lease.scope;
  const { web } = target;
  if (web === undefined || !namesAny(tools, target) || namesAny(denyTools, target)) return false;
  if (allowedMethods !== "unlimited") {
    const methods = allowedMethods.map((method) => method.toUpperCase());
    if (web.method === undefined || !methods.includes(web.method)) return false;
  }
  return web.urls.every((url) => onAllowedHost(lease, url, "permit"));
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
  async open(call: ToolCall, ctx: PolicyContext, target: Target): Promise<OpenLeases> {
    // Not awaited and never reported, because a slow or failed cleanup must not change a decision.
    this.#cleanUp().catch(() => undefined);
    const options = { signer: this.#config.signer, now: this.#clock };
    const checks = await Promise.all(this.#config.signed.map((lease) => verifyLease(lease, options)));
    return {
      refusal: () => this.#refusal(checks, ctx, target),
      approval: () => this.#approval(checks, call, ctx, target),
    };
  }

  async #cleanUp(): Promise<void> {
    const now = this.#clock();
    if (now.getTime() < this.#nextCleanup) return;
    this.#nextCleanup = now.getTime() + CLEANUP_EVERY_MS;
    await this.#config.store.deleteExpired(now);
  }

  async #refusal(checks: readonly LeaseCheck[], ctx: PolicyContext, target: Target): Promise<Decision | undefined> {
    for (const check of checks) {
      if (!check.ok) {
        if (check.cause !== "invalid_signature") continue;
        // What a changed lease says is untrusted, so it only ever narrows what the agent may do.
        if (namesAny(check.claimed.scope.tools, target) && reaches(check.claimed, target)) {
          return decide(
            check.claimed.leaseId,
            "deny",
            "has a signature that doesn't match its contents, so it was refused",
          );
        }
        continue;
      }
      const { lease } = check;
      const forbids = namesAny(lease.scope.denyTools, target) && reaches(lease, target);
      // While the store can't say whether the lease was revoked, the call is left to the other rules.
      if (forbids && (await this.#isActive(lease, ctx).catch(() => false)))
        return decide(lease.leaseId, "deny", "forbids this tool on this host");
    }
    return undefined;
  }

  /** Anything that throws is doubt, and doubt approves nothing. */
  async #approval(
    checks: readonly LeaseCheck[],
    call: ToolCall,
    ctx: PolicyContext,
    target: Target,
  ): Promise<Decision | undefined> {
    try {
      const leases = await this.#activeLeases(checks, ctx, target);
      const [first] = leases;
      if (first === undefined) return undefined;
      for (const lease of leases) {
        if (!(await this.#isWithinPrice(lease, call, ctx)) || !(await this.#passesChecks(lease, call, ctx))) {
          return undefined;
        }
      }
      // Last, because a count is given back only when another lease then refuses the call.
      if (!(await this.#countsAll(leases, call, ctx))) return undefined;
      const others = leases.slice(1).map(({ leaseId }) => leaseId);
      return decide(first.leaseId, "allow", ["covers this call", ...others].join(", as does "));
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
    return lease.policyVersion === ctx.policyVersion && !(await this.#config.store.isRevoked(lease.leaseId));
  }

  async #isWithinPrice(lease: CapabilityLease, call: ToolCall, ctx: PolicyContext): Promise<boolean> {
    const cap = lease.scope.maxUnitPriceUsd;
    if (cap === "unlimited") return true;
    const price = await this.#config.unitPrice?.(call, ctx);
    if (price === undefined || price.currency !== "USD") return false;
    return Number.isFinite(price.amount) && price.amount >= 0 && price.amount <= cap;
  }

  async #passesChecks(lease: CapabilityLease, call: ToolCall, ctx: PolicyContext): Promise<boolean> {
    const required = lease.scope.requireCheckPass ?? [];
    if (required.length === 0) return true;
    const verdicts = await this.#config.checkVerdicts?.(call, required, ctx);
    if (verdicts === undefined) return false;
    return required.every((id) => Object.hasOwn(verdicts, id) && verdicts[id] === "YES");
  }

  /** Counts the call against every lease with a daily limit, and says whether each had room for it. */
  async #countsAll(leases: readonly CapabilityLease[], call: ToolCall, ctx: PolicyContext): Promise<boolean> {
    const { store } = this.#config;
    const day = this.#clock().toISOString().slice(0, "2026-12-24".length);
    const key = await callKeyOf(call, ctx);
    const decision = globalThis.crypto.randomUUID();
    const operations = leases.flatMap(({ leaseId, expiresAt, scope }): LeaseOperation[] =>
      scope.maxDailyOps === "unlimited"
        ? []
        : [{ leaseId, expiresAt, day, limit: scope.maxDailyOps, call: key, decision }],
    );
    // Every lease is asked before any counts, so a lease that is used up doesn't cost the others a count.
    for (const operation of operations) if ((await store.hasRoom(operation)) !== true) return false;
    return this.#reserveAll(operations);
  }

  /** Takes every count or none. A process that dies in between leaves the counts it had taken. */
  async #reserveAll(operations: readonly LeaseOperation[]): Promise<boolean> {
    const { store } = this.#config;
    const tried: LeaseOperation[] = [];
    try {
      for (const operation of operations) {
        // Listed first, because a store that fails may have counted the call before it did.
        tried.push(operation);
        if ((await store.reserveOperation(operation)) !== "reserved") throw new Error("the day is used up");
      }
      return true;
    } catch {
      // A count that can't be undone stays taken, and the call is asked about either way.
      await Promise.allSettled(tried.map(async (operation) => store.undoReservation(operation)));
      return false;
    }
  }
}

/** The counts of one lease are kept under its id and its end, so deleting them never touches a lease signed again. */
const countKey = ({ leaseId, expiresAt }: LeaseOperation): string => JSON.stringify([leaseId, expiresAt]);

/**
 * A `LeaseStore` in this process's memory, for tests. It forgets every count and every revocation when the process
 * ends, and no other process sees them. A host that uses leases needs a store that lasts, such as `fileLeaseStore()`
 * from `@buildanagent/harness/permissions/node`.
 */
export function memoryLeaseStore(): LeaseStore {
  const logs = new Map<string, { readonly expiresAt: string; readonly log: OperationLog }>();
  const ended = new Set<string>();
  const revoked = new Set<string>();
  const standingOf = (operation: LeaseOperation) =>
    ended.has(countKey(operation))
      ? "used_up"
      : (logs.get(countKey(operation))?.log ?? new OperationLog()).standing(operation);
  return {
    // Nothing awaits between a read and its write, so each change is atomic within the process.
    async reserveOperation(operation) {
      const standing = standingOf(operation);
      if (standing === "used_up") return "used_up";
      if (standing === "held") return "reserved";
      const key = countKey(operation);
      const kept = logs.get(key) ?? { expiresAt: operation.expiresAt, log: new OperationLog() };
      kept.log.add(recordOf("hold", operation));
      logs.set(key, kept);
      return "reserved";
    },
    async undoReservation(operation) {
      if (standingOf(operation) === "held") logs.get(countKey(operation))?.log.add(recordOf("undo", operation));
    },
    async hasRoom(operation) {
      return standingOf(operation) !== "used_up";
    },
    async revokeLease(leaseId) {
      revoked.add(leaseId);
    },
    async isRevoked(leaseId) {
      return revoked.has(leaseId);
    },
    async deleteExpired(now) {
      for (const [key, { expiresAt }] of logs) {
        if (!(Date.parse(expiresAt) <= now.getTime())) continue;
        logs.delete(key);
        ended.add(key);
      }
    },
  };
}
