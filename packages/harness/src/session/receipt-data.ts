/**
 * The `receipt_data` entries: a JSON text that a receipt needs, cut into parts that a store takes, and joined again.
 * The parts stand in the log in their order. A crash can leave the first ones alone, and those count as nothing.
 */
import type { ReceiptDataEntry, SessionEntry } from "@buildanagent/protocol";
import { EntryTooLargeError } from "./errors.js";
import { DEFAULT_MAX_ENTRY_BYTES } from "./store.js";

/** One text to save, or one that was read back. */
export interface ReceiptData extends Pick<ReceiptDataEntry, "about" | "subjectId" | "json"> {}

/** Writes one entry at the end of the log. */
export type AppendData = (body: ReceiptDataEntry) => Promise<SessionEntry>;

// Room for an entry's other fields, without `subjectId`, whose length isn't ours to choose.
const OTHER_FIELDS_BYTES = 1024;
// What one character takes at most when JSON escapes it, as in `\u0000`.
const MAX_ESCAPED_BYTES = 6;

/** The bytes that a character of a text takes in an entry, where it is JSON inside JSON. */
function bytesInEntry(codePoint: number): number {
  if (codePoint < 0x20) return MAX_ESCAPED_BYTES;
  if (codePoint === 0x22 || codePoint === 0x5c) return 2; // A quotation mark or a backslash gets a backslash.
  if (codePoint < 0x80) return 1;
  if (codePoint < 0x800) return 2;
  return codePoint < 0x10000 ? 3 : 4;
}

/** `text` in parts that each take `room` bytes at most, and never end inside a character. */
function partsOf(text: string, room: number): string[] {
  const parts: string[] = [];
  let start = 0;
  let size = 0;
  for (let at = 0; at < text.length; ) {
    const codePoint = text.codePointAt(at) as number;
    const bytes = bytesInEntry(codePoint);
    if (size + bytes > room && at > start) {
      parts.push(text.slice(start, at));
      start = at;
      size = 0;
    }
    size += bytes;
    at += codePoint > 0xffff ? 2 : 1;
  }
  return [...parts, text.slice(start)];
}

/** Writes `data` in as many entries as it needs, and returns the id of the last. A store with a lower limit gets more. */
export async function appendReceiptData(append: AppendData, { about, subjectId, json }: ReceiptData): Promise<string> {
  const appendWithin = async (maxBytes: number): Promise<string> => {
    const room = maxBytes - OTHER_FIELDS_BYTES - subjectId.length * MAX_ESCAPED_BYTES;
    const parts = partsOf(json, room);
    let lastId = "";
    for (const [part, text] of parts.entries()) {
      ({ id: lastId } = await append({
        type: "receipt_data",
        about,
        subjectId,
        part,
        parts: parts.length,
        json: text,
      }));
    }
    return lastId;
  };
  try {
    return await appendWithin(DEFAULT_MAX_ENTRY_BYTES);
  } catch (error) {
    if (!(error instanceof EntryTooLargeError)) throw error;
    return appendWithin(error.maxBytes);
  }
}

/** Joins the parts of each text as they come in the log's order. */
export class ReceiptDataReader {
  // A code call can write its own text between two parts of a turn's.
  readonly #begun = new Map<string, readonly string[]>();

  /** The whole text, once `entry` is its last part. `json` is empty for one that couldn't be saved or was purged. */
  read({ about, subjectId, part, parts, json }: ReceiptDataEntry): ReceiptData | undefined {
    const key = JSON.stringify([about, subjectId]);
    const before = part === 0 ? [] : (this.#begun.get(key) ?? []);
    if (part !== before.length) return undefined;
    const read = [...before, json];
    if (read.length < parts) {
      this.#begun.set(key, read);
      return undefined;
    }
    this.#begun.delete(key);
    return { about, subjectId, json: read.join("") };
  }
}

/** The texts about `about` that `entries` hold, by what they are about. Of two about the same, the later one counts. */
export function receiptDataIn(
  entries: readonly SessionEntry[],
  about: ReceiptDataEntry["about"],
): ReadonlyMap<string, string> {
  const reader = new ReceiptDataReader();
  const found = new Map<string, string>();
  for (const entry of entries) {
    const data = entry.type === "receipt_data" ? reader.read(entry) : undefined;
    if (data?.about === about) found.set(data.subjectId, data.json);
  }
  return found;
}
