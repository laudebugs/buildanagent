// The rules of public/_headers, applied as Cloudflare's static-asset server applies them, for the local servers of the
// browser checks and for the tests that prove which headers a path gets. A rule is a path pattern on a line of its own:
// `/*`, a prefix ending in `*`, or an exact path. Its indented lines are headers, `Name: value`, or detaches,
// `! Name`. Every rule that matches a path applies, in file order: a header that an earlier rule already set gets the
// later value joined to it with a comma, and a detach removes what the earlier rules set for that name, so a later rule
// can replace a header instead of joining it (https://developers.cloudflare.com/workers/static-assets/headers/).

/** Parses `_headers` text into its rules, each `{ pattern, lines }`, where a line is `{ name, value }` or `{ detach }`. */
export function parseHeaders(text) {
  const rules = [];
  for (const raw of text.split("\n")) {
    if (raw.trim() === "" || raw.trimStart().startsWith("#")) continue;
    if (!/^\s/.test(raw)) {
      rules.push({ pattern: raw.trim(), lines: [] });
      continue;
    }
    const rule = rules.at(-1);
    if (rule === undefined) throw new Error(`a header line comes before any path: ${raw.trim()}`);
    const line = raw.trim();
    if (line.startsWith("!")) {
      rule.lines.push({ detach: line.slice(1).trim().toLowerCase() });
      continue;
    }
    const colon = line.indexOf(":");
    if (colon < 1) throw new Error(`not a header line: ${line}`);
    rule.lines.push({ name: line.slice(0, colon).trim().toLowerCase(), value: line.slice(colon + 1).trim() });
  }
  return rules;
}

/** Whether a rule's pattern matches a URL path: `*` at the end matches any rest, anything else must match exactly. */
export function matches(pattern, path) {
  return pattern.endsWith("*") ? path.startsWith(pattern.slice(0, -1)) : path === pattern;
}

/** The headers a path gets from `rules`, as a Map from the lower-case name to the value. */
export function headersFor(rules, path) {
  const headers = new Map();
  for (const rule of rules) {
    if (!matches(rule.pattern, path)) continue;
    for (const line of rule.lines) {
      if ("detach" in line) headers.delete(line.detach);
      else headers.set(line.name, headers.has(line.name) ? `${headers.get(line.name)}, ${line.value}` : line.value);
    }
  }
  return headers;
}

/** A content security policy as a Map from each directive's name to its sources, in the policy's order. */
export function directives(policy) {
  return new Map(
    policy
      .split(";")
      .map((directive) => directive.trim().split(/\s+/))
      .filter(([name]) => name)
      .map(([name, ...sources]) => [name.toLowerCase(), sources]),
  );
}
