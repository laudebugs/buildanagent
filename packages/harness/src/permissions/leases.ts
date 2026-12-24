/**
 * Leases in the permission pipeline: whether a signed lease approves a call that would otherwise wait for a person, and
 * whether one refuses it. A lease approves only when everything it asks for is known and met. Any doubt, a store that
 * fails included, leaves the call to the normal question. A lease changed after it was signed is not doubt: it refuses
 * the calls it claims to cover.
 */
import { type CapabilityLease, type LeaseCheck, verifyLease } from "@buildanagent/agent-safety";
import type { Target } from "./rules.js";
import type { Decision, LeaseConfig, LeaseStore, PolicyContext, ToolCall } from "./types.js";
import { hostCovers, type MatchFor, type WebUrl } from "./web.js";

/** The leases as they stand for one call. */
export interface OpenLeases {
  /** The denial of the first lease that refuses the call: a changed one that claims it, or one that forbids the tool. */
  refusal(): Promise<Decision | undefined>;
  /** The approval of the first lease that covers the call. It takes one of that lease's daily operations. */
  approval(): Promise<Decision | undefined>;
}

const decide = (lease: CapabilityLease, decision: "allow" | "deny", why: string): Decision => ({
  decision,
  reason: `the lease ${lease.leaseId} ${why}`,
  rule: `lease:${lease.leaseId}`,
  by: "lease",
});

const namesAny = (tools: readonly string[] | undefined, target: Target): boolean =>
  (tools ?? []).some((tool) => target.names.includes(tool));

const onAllowedHost = (lease: CapabilityLease, url: WebUrl | undefined, use: MatchFor): boolean =>
  url !== undefined && lease.scope.allowedHosts.some((host) => hostCovers(host, url, use));

/** Whether a call reaches any host the lease names, on any port. A call whose hosts are unknown reaches none. */
const reaches = (lease: CapabilityLease, target: Target): boolean =>
  target.web?.urls.some((url) => onAllowedHost(lease, url, "restrict")) ?? false;

/** Whether the lease names the call's tool, its method and the host of every one of its URLs. */
function covers(lease: CapabilityLease, target: Target): boolean {
  const { tools, denyTools, allowedMethods } = lease.scope;
  const { web } = target;
  if (web === undefined || !namesAny(tools, target) || namesAny(denyTools, target)) return false;
  const methods = allowedMethods?.map((method) => method.toUpperCase());
  if (methods !== undefined && (web.method === undefined || !methods.includes(web.method))) return false;
  return web.urls.every((url) => onAllowedHost(lease, url, "permit"));
}

/** Judges calls against the leases of one pipeline. The pipeline creates it only when leases are enabled. */
export class LeaseEvaluator {
  readonly #config: LeaseConfig;
  readonly #clock: () => Date;

  constructor(config: LeaseConfig) {
    this.#config = config;
    this.#clock = config.clock ?? (() => new Date());
  }

  /** Verifies every lease once for this call. */
  async open(call: ToolCall, ctx: PolicyContext, target: Target): Promise<OpenLeases> {
    const options = { signer: this.#config.signer, now: this.#clock };
    const checks = await Promise.all(this.#config.signed.map((lease) => verifyLease(lease, options)));
    return {
      refusal: () => this.#refusal(checks, ctx, target),
      approval: () => this.#approval(checks, call, ctx, target),
    };
  }

  async #refusal(checks: readonly LeaseCheck[], ctx: PolicyContext, target: Target): Promise<Decision | undefined> {
    for (const check of checks) {
      if (!check.ok) {
        if (check.cause !== "invalid_signature") continue;
        // What a changed lease says is untrusted, so it only ever narrows what the agent may do.
        if (namesAny(check.claimed.scope.tools, target) && reaches(check.claimed, target)) {
          return decide(check.claimed, "deny", "has a signature that doesn't match its contents, so it was refused");
        }
        continue;
      }
      const { lease } = check;
      const forbids = namesAny(lease.scope.denyTools, target) && reaches(lease, target);
      if (forbids && (await this.#isActive(lease, ctx))) return decide(lease, "deny", "forbids this tool on this host");
    }
    return undefined;
  }

  async #approval(
    checks: readonly LeaseCheck[],
    call: ToolCall,
    ctx: PolicyContext,
    target: Target,
  ): Promise<Decision | undefined> {
    for (const check of checks) {
      if (check.ok && covers(check.lease, target) && (await this.#approves(check.lease, call, ctx))) {
        return decide(check.lease, "allow", "covers this call");
      }
    }
    return undefined;
  }

  /** Whether a lease that covers the call approves it. Anything that throws is doubt, and doubt approves nothing. */
  async #approves(lease: CapabilityLease, call: ToolCall, ctx: PolicyContext): Promise<boolean> {
    try {
      return (
        (await this.#isActive(lease, ctx)) &&
        (await this.#isWithinPrice(lease, call, ctx)) &&
        (await this.#passesChecks(lease, call, ctx)) &&
        // Last, because a count that was taken is never given back.
        (await this.#takeOperation(lease))
      );
    } catch {
      return false;
    }
  }

  /** Whether the lease was signed for the current policy and is known not to be revoked. */
  async #isActive(lease: CapabilityLease, ctx: PolicyContext): Promise<boolean> {
    if (lease.policyVersion !== ctx.policyVersion) return false;
    try {
      return (await this.#config.store.isRevoked(lease.leaseId)) === false;
    } catch {
      return false;
    }
  }

  async #isWithinPrice(lease: CapabilityLease, call: ToolCall, ctx: PolicyContext): Promise<boolean> {
    const cap = lease.scope.maxUnitPriceUsd;
    if (cap === undefined) return true;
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

  async #takeOperation(lease: CapabilityLease): Promise<boolean> {
    const limit = lease.scope.maxDailyOps;
    if (limit === undefined) return true;
    const day = this.#clock().toISOString().slice(0, "2026-12-24".length);
    return (await this.#config.store.reserveOperation(lease.leaseId, day, limit)) === "reserved";
  }
}

/**
 * A `LeaseStore` in this process's memory, for tests. It forgets every count and every revocation when the process
 * ends, and no other process sees them. A host that uses leases needs a store that lasts, such as `fileLeaseStore()`
 * from `@buildanagent/harness/permissions/node`.
 */
export function memoryLeaseStore(): LeaseStore {
  const counts = new Map<string, number>();
  const revoked = new Set<string>();
  return {
    // Nothing awaits between the read and the write, so the count is atomic within the process.
    async reserveOperation(leaseId, day, limit) {
      const key = JSON.stringify([leaseId, day]);
      const used = counts.get(key) ?? 0;
      if (used >= limit) return "used_up";
      counts.set(key, used + 1);
      return "reserved";
    },
    async revokeLease(leaseId) {
      revoked.add(leaseId);
    },
    async isRevoked(leaseId) {
      return revoked.has(leaseId);
    },
  };
}
