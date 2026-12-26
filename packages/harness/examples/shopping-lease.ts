// A shopping agent that browses one shop freely and asks before it changes the cart, until the owner signs a lease that
// lets it add cheap items on its own. The lease store is a folder, so the daily count survives a restart.
import { type ApprovalSigner, type SignedCapabilityLease, signLease } from "@buildanagent/agent-safety";
import {
  createPermissionPipeline,
  type LeaseStore,
  type PermissionPipeline,
  type ToolCall,
  type UnitPrice,
} from "@buildanagent/harness/permissions";
import { createToolRegistry } from "@buildanagent/harness/tools";

const SHOP = "https://www.shop.example";

/** The shop's own price list, in US dollars. A real host asks the shop, and never reads a price the model wrote. */
const PRICES = new Map([
  ["socks", 9],
  ["coat", 240],
]);

/** The listed price of the item a call names, or `undefined` for an item the shop doesn't list. */
function priceOf(call: ToolCall): UnitPrice | undefined {
  const amount = PRICES.get((call.input as { item: string }).item);
  return amount === undefined ? undefined : { amount, currency: "USD" };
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
export function shoppingPipeline(leases: LeaseSetup): PermissionPipeline {
  return createPermissionPipeline(
    {
      mode: "default",
      interactive: true,
      policyVersion: "shop-1",
      webAccess: {
        browse: (call) => ({ urls: [(call.input as { url: string }).url], method: "GET", partition: "public" }),
        add_to_cart: () => ({ urls: [`${SHOP}/cart`], method: "POST", partition: "auth" }),
        place_order: () => ({ urls: [`${SHOP}/orders`], method: "POST", partition: "auth" }),
      },
      allow: [{ tool: "browse", hosts: ["*.shop.example"], methods: ["GET"], partition: "public" }],
      ask: [{ tool: "add_to_cart", reason: "The agent wants to change your cart." }],
      leasesEnabled: true,
      leases: { ...leases, unitPrice: priceOf },
    },
    createToolRegistry(),
  );
}
// #endregion
