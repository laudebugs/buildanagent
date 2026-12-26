/** Refuses a "sale" price that is above the item's lowest price of the last 30 days. */
export function check({ evidence }) {
  const { salePrice, lowestIn30Days, banner } = evidence;
  if (lowestIn30Days === undefined) {
    return { verdict: "CANNOT_ASSESS", reason: "The item has no price history." };
  }
  if (salePrice > lowestIn30Days) {
    return {
      verdict: "NO",
      reason: `The sale price ${salePrice} is above the 30-day low ${lowestIn30Days}.`,
      span: banner,
    };
  }
  return { verdict: "YES", reason: "The sale price is the lowest in 30 days." };
}
