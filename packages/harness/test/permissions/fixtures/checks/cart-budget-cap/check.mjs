import { totalOf } from "./total.mjs";

/** Keeps the cart, with the item the call adds, within the budget that the evidence states. */
export async function check({ call, evidence }) {
  const total = totalOf([...evidence.cart, { price: evidence.price, quantity: call.input.quantity }]);
  return total <= evidence.budget
    ? { verdict: "YES", reason: `The cart comes to ${total}.` }
    : { verdict: "NO", reason: `The cart would come to ${total}, over the budget of ${evidence.budget}.` };
}
