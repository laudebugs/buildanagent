/**
 * The harness's own version, read from its package.json so it can't drift from the published version. Each session
 * header carries it, so a stored session records which harness wrote it.
 */
import packageJson from "../package.json" with { type: "json" };

/** The version of `@buildanagent/harness` in use, such as `0.1.0-alpha.45`. */
export const HARNESS_VERSION: string = packageJson.version;
