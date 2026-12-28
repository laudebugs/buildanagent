/** What the conformance suites of this package share. */

/** What a call rejected with, or `undefined` when it resolved. */
export async function rejectionOf(call: Promise<unknown>): Promise<{ readonly reason: unknown } | undefined> {
  try {
    await call;
    return undefined;
  } catch (reason) {
    return { reason };
  }
}

/**
 * Every text that logging `value` in full could show: its own fields at any depth, symbol keys and the entries of a Map
 * or a Set included, and an error's cause and stack too.
 */
export function textIn(value: unknown, seen = new Set<unknown>()): string {
  if (typeof value !== "object" || value === null) return String(value);
  if (seen.has(value)) return "";
  seen.add(value);
  const keys = Reflect.ownKeys(value);
  const parts: unknown[] = [...keys, ...keys.map((key) => (value as Readonly<Record<PropertyKey, unknown>>)[key])];
  if (value instanceof Map) parts.push(...value.keys(), ...value.values());
  if (value instanceof Set) parts.push(...value);
  // An error's message can come from its class, as a DOMException's does, so it is no field of its own.
  const ownText = value instanceof Error ? String(value) : "";
  return [ownText, ...parts.map((part) => textIn(part, seen))].join("\n");
}
