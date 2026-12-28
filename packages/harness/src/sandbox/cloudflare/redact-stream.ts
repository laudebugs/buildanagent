/**
 * A byte stream transform that replaces each of a set of strings with `[REDACTED]` as the bytes pass, however the
 * stream is split. It holds back at most one string's length less a byte between pieces, so a string cut across two
 * pieces is still caught. It is pure and portable.
 */
import { REDACTED } from "@buildanagent/agent-safety/secrets";

const ENCODER = new TextEncoder();
const MARKER = ENCODER.encode(REDACTED);

/** How `needle` meets `data` at `at`: whole, cut off by the end of `data`, or not at all. */
function matchAt(data: Uint8Array, needle: Uint8Array, at: number): "whole" | "cut" | "none" {
  for (let index = 0; index < needle.length; index += 1) {
    if (at + index >= data.length) return "cut";
    if (data[at + index] !== needle[index]) return "none";
  }
  return "whole";
}

/** The length of the needle that starts at `at`, `0` for none, or `-1` when a longer one may still start there. */
function needleAt(data: Uint8Array, needles: readonly Uint8Array[], at: number, ended: boolean): number {
  // The needles are longest first, so a longer one that the end of the data cut off is waited for before a shorter
  // whole one is taken.
  for (const needle of needles) {
    const match = matchAt(data, needle, at);
    if (match === "whole") return needle.length;
    if (match === "cut" && !ended) return -1;
  }
  return 0;
}

/** The bytes of `data` to send now, with every needle replaced, and the tail to hold until more data arrives. */
function scan(
  data: Uint8Array,
  needles: readonly Uint8Array[],
  ended: boolean,
): { readonly out: Uint8Array[]; readonly rest: Uint8Array } {
  const out: Uint8Array[] = [];
  let start = 0;
  let at = 0;
  while (at < data.length) {
    const length = needleAt(data, needles, at, ended);
    if (length < 0) break;
    if (length === 0) {
      at += 1;
      continue;
    }
    out.push(data.subarray(start, at), MARKER);
    at += length;
    start = at;
  }
  out.push(data.subarray(start, at));
  return { out, rest: data.slice(at) };
}

/** Joins two byte arrays. */
function join(left: Uint8Array, right: Uint8Array): Uint8Array {
  const joined = new Uint8Array(left.length + right.length);
  joined.set(left);
  joined.set(right, left.length);
  return joined;
}

/** A transform that replaces every one of `secrets` in a byte stream with `[REDACTED]`. */
export function redactingStream(secrets: readonly string[]): TransformStream<Uint8Array, Uint8Array> {
  const needles = [...new Set(secrets)]
    .filter((secret) => secret !== "")
    .map((secret) => ENCODER.encode(secret))
    .sort((a, b) => b.length - a.length);
  let held: Uint8Array = new Uint8Array(0);
  const emit = (controller: TransformStreamDefaultController<Uint8Array>, parts: readonly Uint8Array[]) => {
    for (const part of parts) if (part.length > 0) controller.enqueue(part);
  };
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const { out, rest } = scan(join(held, chunk), needles, false);
      held = rest;
      emit(controller, out);
    },
    flush(controller) {
      emit(controller, scan(held, needles, true).out);
      held = new Uint8Array(0);
    },
  });
}
