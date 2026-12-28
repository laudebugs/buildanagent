/** Removes what the model must not read from a page snapshot: the known secrets and the content of password fields. */
import { scrubValue } from "@buildanagent/agent-safety/secrets";
import type { PageSnapshot, SnapshotNode } from "./adapter.js";

/** Reads what the app's `secrets` function returned, and throws a `TypeError` for anything but a list of texts. */
export function readSecrets(value: unknown): readonly string[] {
  const isListOfTexts = Array.isArray(value) && value.every((secret) => typeof secret === "string");
  if (!isListOfTexts) throw new TypeError("secrets() did not return a list of texts");
  return value;
}

function textsOf({ url, nodes, obstacle }: PageSnapshot): readonly string[] {
  const nodeTexts = nodes.flatMap(({ ref, role, name, value }) => [ref, role, name, value]);
  return [url, obstacle?.externalUrl, ...nodeTexts].filter((text) => text !== undefined);
}

/** Each text of the snapshot, with the same text after every secret in it was replaced. */
function cleanedTexts(snapshot: PageSnapshot, secrets: readonly string[]): ReadonlyMap<string, string> {
  const texts = [...new Set(textsOf(snapshot))];
  // All texts go in at once, because each call works out every form of every secret again.
  const cleaned = scrubValue(texts, secrets) as readonly string[];
  return new Map(texts.map((text, index) => [text, cleaned[index] as string]));
}

/**
 * A copy of a snapshot with every known secret replaced by `[REDACTED]`, in the address, in every text of every element
 * and in the obstacle's address. The value of a password field is left out whole, known or not. A `ref` that held a
 * secret names no element afterwards.
 */
export function redactSnapshot(snapshot: PageSnapshot, secrets: readonly string[]): PageSnapshot {
  const cleaned = cleanedTexts(snapshot, secrets);
  const clean = (text: string): string => {
    const cleanText = cleaned.get(text);
    if (cleanText === undefined) throw new Error("a text of the snapshot was not cleaned");
    return cleanText;
  };
  const cleanNode = ({ ref, role, name, value, isPassword }: SnapshotNode): SnapshotNode => ({
    ref: clean(ref),
    role: clean(role),
    name: clean(name),
    ...(value === undefined || isPassword === true ? {} : { value: clean(value) }),
    ...(isPassword === undefined ? {} : { isPassword }),
  });
  const { url, nodes, isTruncated, obstacle } = snapshot;
  const cleanObstacle =
    obstacle?.externalUrl === undefined ? obstacle : { ...obstacle, externalUrl: clean(obstacle.externalUrl) };
  return {
    url: clean(url),
    nodes: nodes.map(cleanNode),
    isTruncated,
    ...(cleanObstacle === undefined ? {} : { obstacle: cleanObstacle }),
  };
}
