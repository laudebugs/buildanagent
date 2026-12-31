// Reads option names out of the SDK's .d.ts text, for factcheck-api.mjs.

/** Body of the first `{ ... }` block after `marker`, or "" when `marker` is missing. */
export const block = (src, marker) => {
  const i = src.indexOf(marker);
  if (i < 0) return "";
  let depth = 0;
  const j = src.indexOf("{", i);
  for (let k = j; k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}" && --depth === 0) return src.slice(j + 1, k);
  }
  return "";
};

/**
 * Top-level member names of a type literal body (4-space indent in the .d.ts files). Options nested inside a member,
 * such as `mcpConfig.toolNeedsApproval`, are not listed, so a new nested option shows up only by reading the changelog.
 */
export const members = (body) => [...body.matchAll(/^ {4}(\w+)\??:/gm)].map((m) => m[1]);

/** Every option of `run()`: the shared ones, plus those that only a streaming or only a non-streaming run takes. */
export const runOptionNames = (src) => {
  const names = ["type SharedRunOptions<", "type StreamRunOptions<", "type NonStreamRunOptions<"].flatMap((marker) => {
    const found = members(block(src, marker));
    if (found.length === 0) throw new Error(`run.d.ts has no members after "${marker}": the SDK's types changed shape`);
    return found;
  });
  return [...new Set(names)];
};
