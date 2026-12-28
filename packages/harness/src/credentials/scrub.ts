/**
 * `scrubSecrets()`: removes known secrets from a session entry before it is appended, so a credential that reached a
 * tool result, a model message or an error never reaches the log. It is the net under the credential boundary, not the
 * boundary itself: the boundary keeps the secret out of the sandbox, and this catches what a host-side tool wrote
 * anyway. It is pure and portable. The safety package finds the secrets, and this file knows which fields to leave.
 */
import { scrubValue } from "@buildanagent/agent-safety/secrets";
import type { SessionEntry } from "@buildanagent/protocol";

// Fields that give an entry its shape and place in the log. A secret is never one of them, and changing one would break
// the log, so they are left alone at the top of an entry.
const STRUCTURAL = new Set(["type", "id", "parentId", "seq", "timestamp", "origin", "formatVersion"]);

/**
 * Returns a copy of `entry` with every secret replaced by `[REDACTED]`, in every string value and every key, at any
 * depth. A secret is also removed when it is spelled as in a URL, JSON-escaped or in base64. The entry's `type`, `id`,
 * `parentId`, `seq`, `timestamp`, `origin` and `formatVersion` are kept as they are. An empty secret is ignored, and a
 * short one redacts every place it occurs, so pass real credentials. The input is not changed.
 */
export function scrubSecrets<T extends SessionEntry>(entry: T, secrets: readonly string[]): T {
  if (secrets.every((secret) => secret === "")) return { ...entry };
  const fields = Object.entries(entry);
  // All fields go in at once, because each call works out every form of every secret again.
  const scrubbed = scrubValue(fields, secrets) as typeof fields;
  const kept = scrubbed.map((cleanField, index) => {
    const field = fields[index];
    return field !== undefined && STRUCTURAL.has(field[0]) ? field : cleanField;
  });
  return Object.fromEntries(kept) as T;
}
