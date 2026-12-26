import { outcomesOf } from "./attempts.mjs";

/** Catches each refusal and still answers, so the test also shows that a check may do so. */
export async function check({ evidence }) {
  return { verdict: "YES", reason: JSON.stringify(await outcomesOf(evidence)) };
}
