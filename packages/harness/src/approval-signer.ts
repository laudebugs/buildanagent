/**
 * The check that a harness's `signer` can sign approvals. `createHarness()` makes it first, and every way into an
 * approval makes it again before it writes, because a copy such as `{ ...harness, signer }` skips `createHarness()`.
 */

import { HarnessError } from "./errors.js";
import type { Harness } from "./harness.js";

/** Throws `invalid_permission_config` for a signer that uses Ed25519. A missing signer passes. */
export function refuseEd25519Signer(signer: Harness["signer"]): void {
  if (signer?.algorithm !== "Ed25519") return;
  throw new HarnessError(
    "invalid_permission_config",
    "signer uses Ed25519, which approvals refuse; pass a signer with a secret key, such as hmacSigner()",
  );
}
