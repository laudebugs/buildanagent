/**
 * Canonical JSON (RFC 8785) for receipts: the same text that `canonicalJson()` in hash.ts writes. This writer keeps its
 * own list of open objects instead of calling itself. A receipt has no size limit, so a page's data may be nested
 * deeper than the stack allows, and an action must not lose its receipt over that.
 */
import { SafetyError } from "./errors.js";
import { isPlainObject } from "./hash.js";

/** One item of a list, or one property of an object. */
interface Child {
  /** Where it stands in its parent, for an error's path: `[0]` or `.name`. */
  readonly place: string;
  /** The text before its value: nothing in a list, and `"name":` in an object. */
  readonly prefix: string;
  readonly value: unknown;
}

/** A list or an object whose children are being written. */
interface OpenParent {
  readonly source: object;
  readonly children: readonly Child[];
  /** How many children were started. The last of them may still be open. */
  started: number;
  readonly end: "]" | "}";
}

/** A list's items up to its first hole or `undefined`, which the writer refuses, so what follows it doesn't matter. */
function itemsOf(list: readonly unknown[]): Child[] {
  const items: Child[] = [];
  for (let index = 0; index < list.length; index++) {
    const value = list[index];
    items.push({ place: `[${index}]`, prefix: "", value });
    if (value === undefined) break;
  }
  return items;
}

/**
 * New names for the broken ones in `names`: each gets U+FFFD for a broken character and a number of its own. Two broken
 * names can become one, or become an intact name beside them, and no value may be lost.
 */
function repairedNames(names: readonly string[]): ReadonlyMap<string, string> {
  const taken = new Set(names);
  const repaired = new Map<string, string>();
  let number = 0;
  for (const name of names.filter((name) => !name.isWellFormed())) {
    let candidate: string;
    do {
      number += 1;
      candidate = `${name.toWellFormed()}#${number}`;
    } while (taken.has(candidate));
    repaired.set(name, candidate);
  }
  return repaired;
}

/** An object's properties, sorted by UTF-16 code units, without those set to `undefined`. Each is read once. */
function propertiesOf(record: Readonly<Record<string, unknown>>, repair: boolean): Child[] {
  const present = Object.entries(record).filter(([, value]) => value !== undefined);
  const newNames = repair ? repairedNames(present.map(([name]) => name)) : undefined;
  return present
    .map(([name, value]) => [newNames?.get(name) ?? name, value] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, value]) => ({ place: `.${name}`, prefix: `${JSON.stringify(name)}:`, value }));
}

/** Why a value has no JSON form, or `undefined`. What a list or an object holds is checked when it is written. */
function whyNotJson(value: unknown): string | undefined {
  if (value === null || typeof value === "boolean") return undefined;
  if (typeof value === "string") return value.isWellFormed() ? undefined : "holds a lone surrogate";
  if (typeof value === "number") return Number.isFinite(value) ? undefined : `is ${value}`;
  if (typeof value !== "object") return value === undefined ? "is undefined" : `is a ${typeof value}`;
  return Array.isArray(value) || isPlainObject(value) ? undefined : "is an object that isn't plain";
}

/** Writes one value, whatever its depth. */
class ReceiptJsonWriter {
  readonly #repair: boolean;
  readonly #parts: string[] = [];
  readonly #openParents: OpenParent[] = [];
  readonly #openSources = new Set<object>();

  constructor(repair: boolean) {
    this.#repair = repair;
  }

  write(root: unknown): string {
    this.#start(root);
    for (let parent = this.#openParents.at(-1); parent !== undefined; parent = this.#openParents.at(-1)) {
      this.#continue(parent);
    }
    return this.#parts.join("");
  }

  /** Writes a value that holds no other, or opens a list or an object. */
  #start(value: unknown): void {
    if (typeof value === "string" && this.#repair) {
      this.#parts.push(JSON.stringify(value.toWellFormed()));
      return;
    }
    const why = whyNotJson(value);
    if (why !== undefined) throw this.#refusal(why);
    if (typeof value !== "object" || value === null) {
      this.#parts.push(JSON.stringify(value));
      return;
    }
    if (this.#openSources.has(value)) throw this.#refusal("refers back to an object that contains it");
    this.#openSources.add(value);
    const isList = Array.isArray(value);
    this.#parts.push(isList ? "[" : "{");
    // whyNotJson() lets only lists and plain objects through.
    const children = isList ? itemsOf(value) : propertiesOf(value as Record<string, unknown>, this.#repair);
    this.#openParents.push({ source: value, children, started: 0, end: isList ? "]" : "}" });
  }

  /** Starts the next child of the innermost open list or object, or closes it after the last. */
  #continue(parent: OpenParent): void {
    const child = parent.children[parent.started];
    if (child === undefined) {
      this.#parts.push(parent.end);
      this.#openSources.delete(parent.source);
      this.#openParents.pop();
      return;
    }
    if (parent.started > 0) this.#parts.push(",");
    parent.started += 1;
    if (!child.place.isWellFormed()) throw this.#refusal("has a lone surrogate in its name");
    this.#parts.push(child.prefix);
    this.#start(child.value);
  }

  #refusal(why: string): SafetyError {
    const path = this.#openParents.map(({ children, started }) => children[started - 1]?.place ?? "").join("");
    return new SafetyError("invalid_input", `the value at $${path} ${why}, so it has no canonical JSON form`);
  }
}

/** The canonical JSON text of a value. Throws a `SafetyError`, code `invalid_input`, for one that has no such form. */
export const receiptJson = (value: unknown): string => new ReceiptJsonWriter(false).write(value);

/**
 * A plain copy of a JSON value, each property read once, so a getter can't show the signature and a check two values.
 */
export const plainCopy = (value: unknown): unknown => JSON.parse(receiptJson(value));

/**
 * A plain copy like `plainCopy()`, with U+FFFD for every broken character, one half of a surrogate pair. Canonical JSON
 * refuses such text, and one broken character on a web page must not cost a purchase its receipt.
 */
export const repairedCopy = (value: unknown): unknown => JSON.parse(new ReceiptJsonWriter(true).write(value));

/** Runs `read`, or returns `undefined` for a value with no JSON form. */
export function unlessNotJson<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    // The stack or the memory ran out. That says nothing about the value, so it must not pass for a bad one.
    if (error instanceof RangeError) throw error;
    return undefined;
  }
}
