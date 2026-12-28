/** What the tests of web rules and of leases share: a pipeline over tools that open addresses, and signed leases. */
import {
  type ApprovalSigner,
  type LeaseScope,
  type SignedCapabilityLease,
  signLease,
} from "@buildanagent/agent-safety";
import {
  createPermissionPipeline,
  type LeaseConfig,
  memoryLeaseStore,
  type PermissionConfig,
  type Rule,
  type WebAccess,
} from "@buildanagent/harness/permissions";
import { testSigner } from "@buildanagent/sdk/testing";
import { base, call, input, registryOf } from "./helpers.js";

export const registry = registryOf(["read", "browser", "add_to_cart", "place_order"]);
export const START = "2026-12-24T10:00:00.000Z";
export const END = "2026-12-31T00:00:00.000Z";
export const ZARA = "https://www.zara.com/cart";
export const signer = testSigner();

/** The test's stand-in for the host's function: each call's input holds the web access that the test wants. */
export const webOf = ({ input }: { input: unknown }) => (input as { web: WebAccess | "not_web" }).web;
export const webAccess = { browser: webOf, add_to_cart: webOf, place_order: webOf };

export const visit = (url: string, more: Partial<WebAccess> = {}, tool = "browser") =>
  call(tool, { web: { urls: [url], ...more } });

/** The decision's kind and rule for one call under the given config. */
export async function outcome(config: Partial<PermissionConfig>, toDecide = visit(ZARA)): Promise<string> {
  const pipeline = createPermissionPipeline({ ...base, webAccess, ...config }, registry);
  const { decision, rule } = await pipeline.decide(toDecide, input());
  return `${decision} ${rule}`;
}

export const allowRule = (rule: Omit<Rule, "tool">, toDecide: ReturnType<typeof visit>) =>
  outcome({ allow: [{ tool: "browser", ...rule }] }, toDecide);
export const denyRule = (rule: Omit<Rule, "tool">, toDecide: ReturnType<typeof visit>) =>
  outcome({ deny: [{ tool: "browser", ...rule }] }, toDecide);

export const ALLOWED = "allow allow[0]";
export const DENIED = "deny deny[0]";
export const ASKED = "ask no_match";

export const SCOPE: LeaseScope = {
  tools: ["add_to_cart"],
  allowedHosts: ["www.zara.com"],
  allowedMethods: ["POST"],
  maxUnitPriceUsd: "unlimited",
  maxDailyOps: "unlimited",
};
export const buy = (web: Partial<WebAccess> = {}, tool = "add_to_cart") =>
  call(tool, { web: { urls: [ZARA], method: "POST", ...web } });

export interface LeaseChange {
  readonly scope?: Partial<LeaseScope>;
  readonly id?: string;
  readonly policyVersion?: string;
  readonly by?: ApprovalSigner;
}

export const leaseOf = ({ scope, id = "lease-1", policyVersion = "p1", by = signer }: LeaseChange = {}) =>
  signLease({ scope: { ...SCOPE, ...scope }, expiresAt: END, policyVersion }, by, {
    generateId: () => id,
    now: () => new Date(START),
  });

export const leasing = (signed: readonly SignedCapabilityLease[], more: Partial<LeaseConfig> = {}) => ({
  leasesEnabled: true,
  leases: { signed, signer, store: memoryLeaseStore(), clock: () => new Date(START), ...more },
});

/** The lease with a higher price cap than the one that was signed. */
export const tampered = (lease: SignedCapabilityLease): SignedCapabilityLease => ({
  ...lease,
  scope: { ...lease.scope, maxUnitPriceUsd: 9999 },
});

export const APPROVED = "allow lease:lease-1";
export const REFUSED = "deny lease:lease-1";
