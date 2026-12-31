/** Which of the SDK's behaviours a session of this package has. */
import { CAPABILITIES } from "@buildanagent/sdk";

/**
 * The capabilities that a session's log and the server name. The runs of a session don't hold a call that may repeat a
 * write, so the SDK's string for that is left out.
 */
export const SESSION_CAPABILITIES: readonly string[] = CAPABILITIES.filter((name) => name !== "repeat_protection_v1");
