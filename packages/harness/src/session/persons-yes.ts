/** Whether a person approved a request, read from the session's log. */
import type { SessionEntry } from "@buildanagent/protocol";
import { isClassifier } from "../permissions/needs-persons-yes.js";

/**
 * Whether a person allowed the request. A quorum may take the answers of a person and a classifier in any order, so
 * every answer counts, not only the last one. An answer that names nobody counts as a person's.
 */
export function hasPersonsYes(path: readonly SessionEntry[], requestId: string): boolean {
  return path.some((entry) => {
    if (entry.type !== "approval_resolved" || entry.resolution.requestId !== requestId) return false;
    const { resolution } = entry;
    return "decision" in resolution && resolution.decision === "allow" && !isClassifier(resolution.by);
  });
}
