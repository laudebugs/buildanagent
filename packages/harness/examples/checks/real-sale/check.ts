// The shopping agent's check. It runs in a restricted Node process, which strips the types and imports nothing of ours.
// #region check
interface Listing {
  readonly price: number;
  readonly lowestIn30Days?: number;
  readonly banner: string;
}

/** Refuses a price above the item's lowest of the last 30 days, and can't decide without that history. */
export function check({ evidence }: { evidence: Listing }) {
  const { price, lowestIn30Days, banner } = evidence;
  if (lowestIn30Days === undefined) {
    return { verdict: "CANNOT_ASSESS", reason: "The shop gives no price history.", span: banner };
  }
  return price > lowestIn30Days
    ? { verdict: "NO", reason: `The price ${price} is above the 30-day low of ${lowestIn30Days}.` }
    : { verdict: "YES", reason: "The price is the lowest in 30 days." };
}
// #endregion
