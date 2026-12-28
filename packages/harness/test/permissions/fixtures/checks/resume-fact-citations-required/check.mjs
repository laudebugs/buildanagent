/** Refuses a résumé when a claim cites no fact from the person's own list. */
export function check({ call, evidence }) {
  const uncited = call.input.claims.find(({ factId }) => !(factId in evidence.facts));
  return uncited === undefined
    ? { verdict: "YES", reason: "Every claim cites a fact." }
    : { verdict: "NO", reason: `This claim cites no known fact: ${uncited.text}` };
}
