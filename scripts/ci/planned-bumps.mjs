// Reads the version changes that sdk-updates.yml's plan job chose, such as "ai@7.1.16 openai@7.80.0". It has no command
// line and imports nothing, so sdk-updates.mjs and results-drift.mjs can both use it.

/** Parses `1.2.3` or `1.2.3-beta.4` into comparable parts; returns undefined for other shapes. */
export function parseVersion(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(version);
  if (!m) return undefined;
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] };
}

export const PACKAGE_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

/**
 * Parses the plan job's `bumps`, such as `"ai@7.0.170 @ai-sdk/openai@3.0.2"`, into `[{ name, version }]`. Throws on
 * anything else, because the check compares the change with them.
 */
export function parseBumps(text) {
  const bumps = String(text ?? "")
    .split(" ")
    .filter(Boolean)
    .map((bump) => {
      const at = bump.lastIndexOf("@");
      const name = bump.slice(0, at);
      const version = bump.slice(at + 1);
      if (at <= 0 || !PACKAGE_NAME.test(name) || !parseVersion(version))
        throw new Error(`${bump} isn't a planned bump`);
      return { name, version };
    });
  if (bumps.length === 0) throw new Error("no bumps were planned");
  return bumps;
}
