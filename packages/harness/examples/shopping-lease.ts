// A shopping agent that browses one shop freely and asks before it changes the cart, until the owner signs a lease that
// lets it add cheap items on its own. A check still judges each item, whatever the lease says. The lease store is a
// folder, so the daily count survives a restart.
import { type ApprovalSigner, type SignedCapabilityLease, signLease } from "@buildanagent/agent-safety";
import {
  type Checks,
  createPermissionPipeline,
  type LeaseStore,
  type PermissionPipeline,
  type ToolCall,
  type UnitPrice,
} from "@buildanagent/harness/permissions";
import type { ToolRegistry } from "@buildanagent/harness/tools";
import { listingOf } from "./shopping-checks.js";

const SHOP = "https://www.shop.example";

/** The listed price of the item a call names, or `undefined` for an item the shop doesn't list. */
function priceOf(call: ToolCall): UnitPrice | undefined {
  const listing = listingOf(call);
  return listing === undefined ? undefined : { amount: listing.price, currency: "USD" };
}

// #region lease
/** Signs the owner's permission to add up to three items a day, at $50 or less each, until `expiresAt`. */
export function signCartLease(signer: ApprovalSigner, expiresAt: string, now: () => Date) {
  const scope = {
    tools: ["add_to_cart"],
    denyTools: ["place_order"],
    allowedHosts: ["www.shop.example"],
    allowedMethods: ["POST"],
    maxUnitPriceUsd: 50,
    maxDailyOps: 3,
    requireCheckPass: ["real-sale"],
  };
  return signLease({ scope, expiresAt, policyVersion: "shop-1" }, signer, { now });
}
// #endregion

/** What the pipeline needs to use the owner's leases. */
export interface LeaseSetup {
  readonly signed: readonly SignedCapabilityLease[];
  readonly signer: ApprovalSigner;
  readonly store: LeaseStore;
  readonly clock: () => Date;
}

// #region pipeline
/** The shop's rules. `webAccess` says what each tool really requests, and `leases` holds what the owner signed. */
export function shoppingPipeline(leases: LeaseSetup, checks: Checks, registry: ToolRegistry): PermissionPipeline {
  return createPermissionPipeline(
    {
      mode: "default",
      interactive: true,
      policyVersion: "shop-1",
      hooks: [checks.hook],
      webAccess: {
        browse: (call) => ({ urls: [(call.input as { url: string }).url], method: "GET", partition: "public" }),
        add_to_cart: () => ({ urls: [`${SHOP}/cart`], method: "POST", partition: "auth" }),
        place_order: () => ({ urls: [`${SHOP}/orders`], method: "POST", partition: "auth" }),
      },
      allow: [{ tool: "browse", hosts: ["*.shop.example"], methods: ["GET"], partition: "public" }],
      ask: [{ tool: "add_to_cart", reason: "The agent wants to change your cart." }],
      leasesEnabled: true,
      leases: { ...leases, unitPrice: priceOf, checkVerdicts: checks.checkVerdicts },
    },
    registry,
  );
}
// #endregion
