/** Pairing choosers with choices, by the algorithm of Hopcroft and Karp, for choices that several may share. */
import type { StepBudget } from "./step-budget.js";

/** How many moves away from a chooser with no choice each chooser and each choice is. */
interface Layers {
  readonly ofChooser: ReadonlyMap<number, number>;
  readonly ofChoice: ReadonlyMap<number, number>;
}

/** Who holds each choice so far. */
type Holders = Map<number, number[]>;

/**
 * Whether every chooser can hold one of its choices, when `roomOf(choice)` choosers can hold the same one. With n
 * choosers of at most n choices each, it takes about n * n * √n steps at the most.
 */
export function hasPairing(
  choosers: readonly (readonly number[])[],
  roomOf: (choice: number) => number,
  budget: StepBudget,
): boolean {
  const all = new Set(choosers);
  let room = 0;
  for (const choice of new Set([...all].flat())) room += roomOf(choice);
  if (room < choosers.length) return false;
  const holders: Holders = new Map();
  let waiting = [...choosers.keys()];
  while (waiting.length > 0) {
    const layers = layersFrom(waiting, choosers, holders, budget);
    const settled = settler(layers, choosers, holders, roomOf, budget);
    const still = waiting.filter((chooser) => !settled(chooser));
    if (still.length === waiting.length) return false;
    waiting = still;
  }
  return true;
}

/** Walks from the waiting choosers to their choices, on to the holders of those, and so on. */
function layersFrom(
  waiting: readonly number[],
  choosers: readonly (readonly number[])[],
  holders: Holders,
  budget: StepBudget,
): Layers {
  const ofChooser = new Map(waiting.map((chooser) => [chooser, 0]));
  const ofChoice = new Map<number, number>();
  // A map's iterator also visits what is added on the way.
  for (const [chooser, layer] of ofChooser) {
    const choices = choosers[chooser] as readonly number[];
    budget.spend(1 + choices.length);
    for (const choice of choices) {
      if (ofChoice.has(choice)) continue;
      ofChoice.set(choice, layer);
      for (const holder of holders.get(choice) ?? []) {
        if (!ofChooser.has(holder)) ofChooser.set(holder, layer + 1);
      }
    }
  }
  return { ofChooser, ofChoice };
}

/** Gives a function that finds a chooser a choice, moving holders one layer on where it must. */
function settler(
  { ofChooser, ofChoice }: Layers,
  choosers: readonly (readonly number[])[],
  holders: Holders,
  roomOf: (choice: number) => number,
  budget: StepBudget,
): (chooser: number) => boolean {
  // A choice that nobody could be moved from stays full for as long as these layers are used.
  const full = new Set<number>();
  const settles = (chooser: number): boolean => {
    const layer = ofChooser.get(chooser) as number;
    return (choosers[chooser] as readonly number[]).some((choice) => {
      budget.spend(1);
      if (full.has(choice) || ofChoice.get(choice) !== layer) return false;
      const held = holders.get(choice) ?? [];
      holders.set(choice, held);
      if (held.length < roomOf(choice)) {
        held.push(chooser);
        return true;
      }
      const moved = held.findIndex((holder) => ofChooser.get(holder) === layer + 1 && settles(holder));
      if (moved >= 0) held[moved] = chooser;
      else full.add(choice);
      return moved >= 0;
    });
  };
  return settles;
}
