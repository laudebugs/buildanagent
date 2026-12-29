/** Gives each claim of a reply a logged call of its own, as far as the calls go round. */

/**
 * How many pairs of a claim and a call are looked at, at most. It is enough for 200 claims about the same 200 calls. A
 * longer list may leave a claim without a call, which can only turn a match into "can't tell".
 */
const MAX_PAIRS = 10_000_000;

/**
 * Assigns each claim one of the calls that fit it, and no call twice, so that as many claims as possible get one. An
 * earlier claim never loses out to a later one: it gives up its call only when it gets another.
 *
 * @param fitting for each claim, the calls that fit it.
 * @returns the positions of the claims that got a call.
 */
export function claimsWithOwnCall<Call>(fitting: readonly (readonly Call[])[]): ReadonlySet<number> {
  const ownerOf = new Map<Call, number>();
  const callOf = new Map<number, Call>();
  let pairsLeft = MAX_PAIRS;

  /** Finds a call for one claim, and moves other claims to other calls where that frees one. */
  function assign(newClaim: number): void {
    // Every claim here but the first would have to give up its call, which an earlier claim here wants.
    const toServe = [newClaim];
    const wantedBy = new Map<Call, number>();

    function freeCallFor(claim: number): Call | undefined {
      for (const call of fitting[claim] ?? []) {
        if (wantedBy.has(call)) continue;
        wantedBy.set(call, claim);
        const owner = ownerOf.get(call);
        if (owner === undefined) return call;
        toServe.push(owner);
      }
      return undefined;
    }

    for (const claim of toServe) {
      pairsLeft -= fitting[claim]?.length ?? 0;
      if (pairsLeft < 0) return;
      const freeCall = freeCallFor(claim);
      if (freeCall !== undefined) {
        handOver(freeCall, wantedBy);
        return;
      }
    }
  }

  /** Gives a free call to the claim that wants it, that claim's old call to the one that wants that, and so on. */
  function handOver(freeCall: Call, wantedBy: ReadonlyMap<Call, number>): void {
    for (let call: Call | undefined = freeCall; call !== undefined; ) {
      const claim = wantedBy.get(call) as number;
      const oldCall = callOf.get(claim);
      ownerOf.set(call, claim);
      callOf.set(claim, call);
      call = oldCall;
    }
  }

  for (const claim of fitting.keys()) assign(claim);
  return new Set(callOf.keys());
}
