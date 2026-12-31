/** Removes what the model must not read from a shell's answers: known secrets, and what password fields hold. */
import { scrubString, scrubValue } from "@buildanagent/agent-safety/secrets";
import type { NavigateResult, Obstacle, PageSnapshot, SnapshotNode } from "./adapter.js";

/**
 * Copies what the app's `secrets` function returned, because the app may change its own list while a page is read. It
 * throws a `TypeError` for anything but a list of texts.
 */
export function readSecrets(value: unknown): readonly string[] {
  // `Array.from()` fills holes with `undefined`, which `every()` would skip.
  const secrets: readonly unknown[] = Array.isArray(value) ? Array.from(value) : [undefined];
  const isText = (secret: unknown): secret is string => typeof secret === "string";
  if (!secrets.every(isText)) throw new TypeError("secrets() did not return a list of texts");
  return secrets;
}

/**
 * The `code` of an error, or `undefined` unless it is one short word that holds no known secret, whatever the case of its
 * letters.
 */
function safeCodeOf(error: Error, secrets: readonly string[]): string | undefined {
  let code: unknown;
  try {
    code = (error as { readonly code?: unknown }).code;
  } catch {
    return undefined;
  }
  if (typeof code !== "string" || !/^[A-Za-z_]{1,40}$/.test(code)) return undefined;
  const lowerCode = code.toLowerCase();
  const lowerSecrets = secrets.map((secret) => secret.toLowerCase());
  // Also as written, because an encoded secret, such as one in base64, depends on case.
  const isSafe = scrubString(code, secrets) === code && scrubString(lowerCode, lowerSecrets) === lowerCode;
  return isSafe ? code : undefined;
}

/**
 * An error to show in place of one that can hold a known secret. It keeps the name and the message, cleaned, and a
 * `code` that is one short word without a known secret. It drops every other field and the stack, because either can repeat
 * the text.
 */
export function cleanedError(error: unknown, secrets: readonly string[]): Error {
  if (!(error instanceof Error)) return new Error("The shell threw something that is no error.");
  const cleaned = new Error(scrubString(String(error.message), secrets));
  cleaned.name = scrubString(String(error.name), secrets);
  const code = safeCodeOf(error, secrets);
  return code === undefined ? cleaned : Object.assign(cleaned, { code });
}

/** A copy of the obstacles, in their order, with each address cleaned by `clean`. */
const cleanObstacles = (obstacles: readonly Obstacle[], clean: (text: string) => string): readonly Obstacle[] =>
  obstacles.map((obstacle) =>
    obstacle.externalUrl === undefined ? obstacle : { ...obstacle, externalUrl: clean(obstacle.externalUrl) },
  );

/** A copy of a result with every known secret replaced by `[REDACTED]` in its addresses. */
export function redactNavigateResult(result: NavigateResult, secrets: readonly string[]): NavigateResult {
  const clean = (text: string) => scrubString(text, secrets);
  const { finalUrl, status, obstacles } = result;
  return {
    finalUrl: clean(finalUrl),
    status,
    obstacles: cleanObstacles(obstacles, clean),
  };
}

/** A copy of a snapshot without what its fields hold, which a person can have typed. */
export const withoutFieldContents = (snapshot: PageSnapshot): PageSnapshot => ({
  ...snapshot,
  nodes: snapshot.nodes.map(({ value: _typed, ...node }) => node),
});

function textsOf({ url, nodes, obstacles }: PageSnapshot): readonly string[] {
  const nodeTexts = nodes.flatMap(({ ref, role, name, value, frames = [] }) => [ref, role, name, value, ...frames]);
  const addresses = obstacles.map(({ externalUrl }) => externalUrl);
  return [url, ...addresses, ...nodeTexts].filter((text) => text !== undefined);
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
 * and in the obstacles' addresses. The sites of the frames around an element count as its texts. The value of a password
 * field is left out whole, known or not. A `ref` that held a secret names no element afterwards.
 */
export function redactSnapshot(snapshot: PageSnapshot, secrets: readonly string[]): PageSnapshot {
  const cleaned = cleanedTexts(snapshot, secrets);
  const clean = (text: string): string => {
    const cleanText = cleaned.get(text);
    if (cleanText === undefined) throw new Error("a text of the snapshot was not cleaned");
    return cleanText;
  };
  const cleanNode = ({ ref, role, name, value, isPassword, frames }: SnapshotNode): SnapshotNode => ({
    ref: clean(ref),
    role: clean(role),
    name: clean(name),
    ...(value === undefined || isPassword === true ? {} : { value: clean(value) }),
    ...(isPassword === undefined ? {} : { isPassword }),
    ...(frames === undefined ? {} : { frames: frames.map(clean) }),
  });
  const { url, isWithoutSite, hasLoadFailed, nodes, isTruncated, obstacles } = snapshot;
  return {
    url: clean(url),
    ...(isWithoutSite === undefined ? {} : { isWithoutSite }),
    ...(hasLoadFailed === undefined ? {} : { hasLoadFailed }),
    nodes: nodes.map(cleanNode),
    isTruncated,
    obstacles: cleanObstacles(obstacles, clean),
  };
}
