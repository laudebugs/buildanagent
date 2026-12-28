// A check that keeps a shopping agent from buying a "sale" that isn't one. It compares the price with the item's lowest
// of the last 30 days, and a person decides when the shop gives no price history.
import { fileURLToPath } from "node:url";
import { type Checks, createChecks, type ToolCall } from "@buildanagent/harness/permissions";
import { createCheckRunner } from "@buildanagent/harness/permissions/node";
import { createToolRegistry, type ToolRegistry } from "@buildanagent/harness/tools";
import { defineTool } from "@buildanagent/sdk";

/** What the shop's page says about an item, in US dollars. */
interface Listing {
  readonly price: number;
  readonly lowestIn30Days?: number;
  readonly banner: string;
}

/** The shop's own price list. A real host asks the shop, and never reads a price the model wrote. */
const LISTINGS = new Map<string, Listing>([
  ["socks", { price: 9, lowestIn30Days: 9, banner: "Now $9" }],
  ["coat", { price: 240, lowestIn30Days: 240, banner: "Now $240" }],
  ["hat", { price: 30, lowestIn30Days: 20, banner: "SALE! Now $30" }],
  ["scarf", { price: 15, banner: "SALE! Was $40, now $15" }],
]);

/** The listing of the item a call names, or `undefined` for an item the shop doesn't list. */
export const listingOf = (call: ToolCall): Listing | undefined => LISTINGS.get((call.input as { item: string }).item);

/** The registry with the tool that the check judges. A check can name only a registered tool. */
export function shopTools(): ToolRegistry {
  const registry = createToolRegistry();
  registry.register(
    defineTool({
      name: "add_to_cart",
      description: "Add one item to the cart.",
      inputSchema: {
        type: "object",
        properties: { item: { type: "string" } },
        required: ["item"],
        additionalProperties: false,
      },
      execute: async () => ({ content: [{ type: "text", text: "Added." }] }),
    }),
  );
  return registry;
}

// #region checks
/** Starts the shop's one check. Its evidence comes from the shop's listing, never from the call's input. */
export function saleChecks(registry: ToolRegistry): Promise<Checks> {
  const file = fileURLToPath(new URL("./checks/real-sale/check.ts", import.meta.url));
  return createChecks({
    checks: [{ id: "real-sale", file, tools: ["add_to_cart"] }],
    createRunner: createCheckRunner,
    // An item the shop doesn't list has no price history either, so the check can't decide and a person is asked.
    evidence: (call) => listingOf(call) ?? {},
    registry,
  });
}
// #endregion
