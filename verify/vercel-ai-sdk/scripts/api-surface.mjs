// Reads option names from a docs page and from a package build. scripts/factcheck-api.mjs compares the two.
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * The text of `entry` and of every file it imports by a relative path, as in `import { a as b } from "./core-C1.js"`.
 * The entry files of `ai` only re-export: the type declarations since 7.0.178, the code since 7.1.14.
 */
export async function withChunks(entry, extension) {
  const files = new Map();
  const add = async (file) => {
    if (files.has(file)) return;
    const text = await readFile(file, "utf8");
    files.set(file, text);
    for (const [, chunk] of text.matchAll(/(?:from|import) "(\.[^"]+)\.js"/g))
      await add(join(dirname(file), `${chunk}${extension}`));
  };
  await add(entry);
  return [...files.values()].join("\n");
}

export const uniq = (xs) => [...new Set(xs)].sort();
export const diff = (documented, actual, deprecatedNames = []) => {
  const d = uniq(documented);
  const a = uniq(actual);
  // experimental_X is a deprecated alias when X also exists; `system` is the alias of `instructions`.
  const deprecated = [
    ...deprecatedNames,
    ...a.filter((x) => a.includes(x.replace(/^experimental_/, "")) && x !== x.replace(/^experimental_/, "")),
  ];
  const undocumented = a.filter((x) => !d.includes(x));
  return {
    documented: d.length,
    actual: a.length,
    undocumented: undocumented.filter((x) => !deprecated.includes(x)),
    undocumentedDeprecated: undocumented.filter((x) => deprecated.includes(x)),
    notInPackage: d.filter((x) => !a.includes(x)),
  };
};

/** Where `marker` starts. A missing one means the source changed shape, so it stops the check instead of counting 0. */
export const requireIndexOf = (src, marker) => {
  const i = src.indexOf(marker);
  if (i < 0) throw new Error(`factcheck-api: "${marker}" is not in the source; update this script`);
  return i;
};

/** Text between the first `open` at or after `from` and its matching `close`. */
const balanced = (src, from, open = "{", close = "}") => {
  const j = src.indexOf(open, from);
  let depth = 0;
  for (let k = j; k < src.length; k++) {
    if (src[k] === open) depth++;
    else if (src[k] === close && --depth === 0) return src.slice(j + 1, k);
  }
  return "";
};

/** Top-level `name:` entries of the first <PropertiesTable> after `heading`. */
export const tableNames = (md, heading) => {
  const start = requireIndexOf(md, heading);
  const body = balanced(md, md.indexOf("content={", start), "[", "]");
  const names = (text) => {
    const indent = text.match(/^( *)name: /m)?.[1] ?? "";
    return [...text.matchAll(new RegExp(`^${indent}name: '([\\w$]+)'`, "gm"))].map((m) => m[1]);
  };
  const top = names(body);
  // tool() documents one wrapper entry whose `properties` hold the real options.
  const documented = top.length === 1 ? names(balanced(body, body.indexOf("parameters: ["), "[", "]")) : top;
  if (documented.length === 0) throw new Error(`factcheck-api: no names in the table after "${heading}"`);
  return documented;
};

/** Top-level keys of a destructured parameter list, e.g. `function f({ a, b = 1, c: d, ...rest })`. */
export const destructured = (signature) => {
  const body = balanced(signature, 0);
  const keys = [];
  let depth = 0;
  let token = "";
  for (const ch of `${body},`) {
    if ("{[(".includes(ch)) depth++;
    if ("}])".includes(ch)) depth--;
    if (ch === "," && depth === 0) {
      const key = token.trim().split(/[\s:=]/)[0];
      if (key && !key.startsWith("...") && !key.startsWith("_")) keys.push(key);
      token = "";
    } else token += ch;
  }
  return keys;
};

/** Top-level members of a type literal (2-space indent), and which carry @deprecated. */
export const typeMembers = (src, marker) => {
  const i = requireIndexOf(src, marker);
  // The type literal opens with the last "{" on the marker's line (`= {` or `& {`).
  const body = balanced(src, src.lastIndexOf("{", src.indexOf("\n", i)));
  const names = [];
  const deprecated = [];
  let doc = "";
  for (const line of body.split("\n")) {
    if (/^ {2}\/\*\*/.test(line)) doc = "";
    if (/^ {2,3}\*/.test(line) || /^ {2}\/\*\*/.test(line)) doc += line;
    const m = line.match(/^ {2}([a-zA-Z]\w*)\??:/);
    if (m) {
      names.push(m[1]);
      if (/@deprecated/.test(doc)) deprecated.push(m[1]);
      doc = "";
    }
  }
  if (names.length === 0) throw new Error(`factcheck-api: "${marker}" has no members this script can read`);
  return { names, deprecated };
};

/**
 * What a person has to look at before the results count: a documented name the package lacks, a differing default, or a
 * value this script could not read.
 */
export function problemsIn(checks) {
  const problems = [];
  for (const [name, check] of Object.entries(checks))
    if (check.notInPackage?.length > 0)
      problems.push(`${name}: documented, but not in the package: ${check.notInPackage.join(", ")}`);
  for (const [helper, isExported] of Object.entries(checks.stopHelpers))
    if (!isExported) problems.push(`stopHelpers: ${helper} is not exported`);
  const { documented, actual } = checks.agentDefaultStepCap;
  if (!Number.isInteger(documented) || !Number.isInteger(actual))
    problems.push(`agentDefaultStepCap: a value is missing (documented ${documented}, actual ${actual})`);
  else if (documented !== actual) problems.push(`agentDefaultStepCap: documented ${documented}, actual ${actual}`);
  return problems;
}
