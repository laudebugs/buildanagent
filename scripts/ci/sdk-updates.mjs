// Finds newer releases of the SDKs our verify/* harnesses pin, under AGENTS.md's age rule: a release must be at
// least MIN_AGE_DAYS old. A stable pin moves only to a newer stable release. A prerelease pin (such as
// miniflare's dated -beta builds) may also move to a newer prerelease of the same major version. A harness exists to
// test its main package (apps/manual/src/data/harnesses.json) as it installs, so a pin of a package that main's chosen
// release declares in its dependencies, optionalDependencies or peerDependencies moves only within that range, every
// chosen release's peerDependencies on the other pins must hold, and a range this script can't evaluate holds the pin
// (planBumps).
//
//   node scripts/ci/sdk-updates.mjs plan            JSON matrix of harnesses with updates, for GitHub Actions
//   node scripts/ci/sdk-updates.mjs apply <harness> <bumps>
//                                                   writes the plan's <bumps> into verify/<harness>/package.json and
//                                                   prints them
//   node scripts/ci/sdk-updates.mjs exempt-main     adds every release in main's lockfile to pnpm-workspace.yaml's
//                                                   exemptions from the age limit
//   node scripts/ci/sdk-updates.mjs check <harness> <base> <head> <bumps>
//                                                   checks that the commit <head> on <base> changes only what an
//                                                   update of <harness> to the plan's <bumps> may, and prints what is
//                                                   wrong; it reads the registry only for the age of each package the
//                                                   update adds to the lockfile, for the ranges of a package that
//                                                   got an older release than main holds, and for a workspace peer
//                                                   that moved to a release no bump names
//
// The script only reads the npm registry, edits package.json and pnpm-workspace.yaml, and reads git; it installs and runs nothing. It imports
// only node: modules and version-pr.mjs, which imports only node: modules and the two scripts beside it, because
// sdk-updates.yml runs `check` in the job that later holds the token able to write the update branch.
import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseRawDiff } from "./version-pr.mjs";

const MIN_AGE_DAYS = 7;
const REGISTRY = "https://registry.npmjs.org";
const root = path.resolve(import.meta.dirname, "../..");
const verifyDir = path.join(root, "verify");

/** Parses `1.2.3` or `1.2.3-beta.4` into comparable parts; returns undefined for other shapes. */
function parse(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(version);
  if (!m) return undefined;
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] };
}

function comparePre(a, b) {
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  const pa = a.split(".");
  const pb = b.split(".");
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === undefined) return -1;
    if (pb[i] === undefined) return 1;
    const na = /^\d+$/.test(pa[i]) ? Number(pa[i]) : Number.NaN;
    const nb = /^\d+$/.test(pb[i]) ? Number(pb[i]) : Number.NaN;
    if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
    // Semver ranks a numeric identifier below an alphanumeric one, whatever their characters.
    if (Number.isNaN(na) !== Number.isNaN(nb)) return Number.isNaN(na) ? 1 : -1;
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/** Semver ordering of two parsed versions. */
function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a.nums[i] !== b.nums[i]) return a.nums[i] - b.nums[i];
  return comparePre(a.pre, b.pre);
}

/**
 * Every release newer than `pinned` that is at least MIN_AGE_DAYS old, on the same channel as `pinned`, and not
 * deprecated, newest first.
 */
function eligibleReleases(pinned, versions, times, now, deprecated) {
  const pin = parse(pinned);
  if (!pin) return [];
  const cutoff = now - MIN_AGE_DAYS * 24 * 60 * 60 * 1000;
  const found = [];
  for (const version of versions) {
    const v = parse(version);
    const published = Date.parse(times[version] ?? "");
    if (!v || deprecated.has(version) || Number.isNaN(published) || published > cutoff) continue;
    if (v.pre !== undefined && (pin.pre === undefined || v.nums[0] !== pin.nums[0])) continue;
    if (compare(v, pin) <= 0) continue;
    found.push({ version, parsed: v, published: times[version] });
  }
  return found.sort((a, b) => compare(b.parsed, a.parsed)).map(({ version, published }) => ({ version, published }));
}

/**
 * The newest release that is at least MIN_AGE_DAYS old, on the same channel as `pinned`, and not deprecated.
 */
export function newestEligible(pinned, versions, times, now = Date.now(), deprecated = new Set()) {
  return eligibleReleases(pinned, versions, times, now, deprecated)[0];
}

// A version in a range term, which may leave out its minor and patch or write them as x or *. Build metadata, such as
// `+build.5`, is read and ignored, as semver ignores it in precedence.
const PARTIAL = /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Turns one range term, such as `^2.29.1`, `~1.4`, `2.x`, `>=0.5.0` or `1.3.27`, into comparators, the way npm's
 * semver desugars it. Returns undefined for a term it can't read.
 */
function termComparators(term) {
  const op = /^(\^|~|>=|<=|>|<|=)?/.exec(term)[1] ?? "";
  const m = PARTIAL.exec(term.slice(op.length));
  if (!m) return undefined;
  const wild = (part) => part === undefined || /^[xX*]$/.test(part);
  // A wildcard part ends the version: `1.x.3` isn't a version npm reads either.
  const parts = [m[1], m[2], m[3]];
  const given = parts.findIndex(wild);
  const known = given === -1 ? 3 : given;
  if (parts.slice(known).some((part) => !wild(part))) return undefined;
  if (m[4] !== undefined && known < 3) return undefined;
  const nums = parts.slice(0, known).map(Number);
  const at = (a, b = 0, c = 0, pre = undefined) => ({ nums: [a, b, c], pre });
  const lower = at(nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, m[4]);
  // The first release past a partial version: `1.2` ends before 1.3.0, `1` before 2.0.0.
  const past = (n) => (n === 1 ? at(nums[0] + 1) : n === 2 ? at(nums[0], nums[1] + 1) : undefined);
  // An upper bound npm adds ends before that version's first prerelease (`<2.0.0-0`), so includePrerelease can't
  // admit 2.0.0-beta into `^1.2.3`.
  const before = (v) => ({ op: "<", v: { ...v, pre: "0" } });
  if (known === 0) return op === "<" || op === ">" ? [before(at(0))] : [];
  if (op === "^") {
    const bump = nums[0] > 0 || known === 1 ? 1 : nums[1] > 0 || known === 2 ? 2 : 3;
    return [{ op: ">=", v: lower }, before(bump === 3 ? at(0, 0, nums[2] + 1) : past(bump))];
  }
  if (op === "~") return [{ op: ">=", v: lower }, before(past(known === 1 ? 1 : 2))];
  if (known === 3) return [{ op: op || "=", v: lower }];
  // A partial version after an operator stands for its whole span: `>=2` is >=2.0.0, `<=2` is <3.0.0-0.
  if (op === "" || op === "=") return [{ op: ">=", v: lower }, before(past(known))];
  if (op === ">=") return [{ op, v: lower }];
  if (op === "<") return [before(lower)];
  return op === ">" ? [{ op: ">=", v: past(known) }] : [before(past(known))];
}

/**
 * Reads an npm range, such as `^2.29.1`, `>=1.2.0 <2.0.0`, `1.2.3 - 2` or `^3.25.76 || ^4`, into a list of comparator
 * sets, one per `||` alternative. Returns undefined for anything that isn't a semver range, such as a dist-tag, an
 * `npm:` alias, a `workspace:`, `file:` or `link:` spec, a git spec or a URL, so the caller can refuse to guess.
 */
export function parseRange(range) {
  if (typeof range !== "string") return undefined;
  const sets = [];
  for (const alternative of range.split("||")) {
    // npm accepts a space between an operator and its version, and reads `~>` as `~`.
    const terms = alternative
      .trim()
      .replace(/~>/g, "~")
      .replace(/(\^|~|>=|<=|>|<|=)\s+/g, "$1")
      .split(/\s+/)
      .filter(Boolean);
    if (terms.includes("-")) {
      // A hyphen range, `a - b`, is >=a and <=b, where a partial b covers its whole span.
      if (terms.length !== 3 || terms[1] !== "-") return undefined;
      const lower = termComparators(`>=${terms[0]}`);
      const upper = termComparators(`<=${terms[2]}`);
      if (!lower || !upper || /^[\^~<>=]/.test(terms[0]) || /^[\^~<>=]/.test(terms[2])) return undefined;
      sets.push([...lower, ...upper]);
      continue;
    }
    const set = [];
    for (const term of terms) {
      const comparators = termComparators(term);
      if (!comparators) return undefined;
      set.push(...comparators);
    }
    sets.push(set);
  }
  return sets;
}

/**
 * Says whether `version` satisfies a range parseRange read. As in npm, a prerelease satisfies a set only when one of
 * its comparators names a prerelease of the same major, minor and patch, unless `includePrerelease` is set, as npm's
 * option of that name does.
 */
export function satisfies(version, sets, { includePrerelease = false } = {}) {
  const v = parse(version);
  if (!v) return false;
  return sets.some((set) => {
    const holds = set.every(({ op, v: bound }) => {
      const c = compare(v, bound);
      return op === ">=" ? c >= 0 : op === "<=" ? c <= 0 : op === ">" ? c > 0 : op === "<" ? c < 0 : c === 0;
    });
    const samePre = ({ v: bound }) => bound.pre !== undefined && bound.nums.every((n, i) => n === v.nums[i]);
    return holds && (v.pre === undefined || includePrerelease || set.some(samePre));
  });
}

// The fields of the main package's manifest whose ranges cap the harness's other pins. Every package's
// peerDependencies also bind the harness's other pins, because pnpm resolves those peers to the harness's own copies.
const MAIN_FIELDS = ["dependencies", "optionalDependencies", "peerDependencies"];
const PEER_FIELDS = ["peerDependencies"];

/**
 * Chooses the bumps for one harness. `main` is the package the harness exists to test, so the plan keeps the harness
 * installing it as its users would:
 * - A pin of a package that main's chosen release declares in its dependencies, optionalDependencies or
 *   peerDependencies moves only within that range. When the range can't be evaluated, the pin stays.
 * - A pin moves only to a release whose peerDependencies on the harness's other pins hold after the update, and only
 *   if the peer ranges the other pins' chosen releases declare on it still hold. A bump that breaks one stays at its
 *   pin.
 * - Main moves to its newest eligible release under which every range main declares on the other pins, and every
 *   peer range they declare on main, holds; else to an older one, or else main stays.
 * A prerelease pin is matched against a range as npm's includePrerelease option does, so a dated beta can move inside
 * a range written for stable releases. `registry(name)` returns the package's registry document. Returns the bumps,
 * and notes for the job log on every pin held below a newer release.
 */
export async function planBumps(manifest, main, registry, now = Date.now()) {
  const pins = manifest.dependencies ?? {};
  if (!Object.hasOwn(pins, main)) throw new Error(`${main}, the package the harness tests, isn't a dependency`);
  const names = Object.keys(pins);
  const docs = new Map();
  for (const name of names) docs.set(name, await registry(name));
  const meta = (name, version) => docs.get(name).versions?.[version];
  const eligible = new Map();
  const releases = (name) => {
    if (!eligible.has(name)) {
      const versions = docs.get(name).versions ?? {};
      const deprecated = new Set(Object.keys(versions).filter((v) => versions[v]?.deprecated));
      eligible.set(
        name,
        eligibleReleases(pins[name], Object.keys(versions), docs.get(name).time ?? {}, now, deprecated),
      );
    }
    return eligible.get(name);
  };
  const declared = (fields, manifestOf, name) =>
    fields.map((field) => manifestOf?.[field]?.[name]).filter((range) => range !== undefined);
  // True, false, or undefined when a range can't be evaluated.
  const fits = (name, version, ranges) => {
    const sets = ranges.map(parseRange);
    if (sets.includes(undefined)) return undefined;
    const includePrerelease = parse(pins[name])?.pre !== undefined;
    return sets.every((set) => satisfies(version, set, { includePrerelease }));
  };

  // Plans every other pin with main at `mainVersion`. Returns the versions chosen, the notes, and why main can't
  // move to `mainVersion`, if it can't.
  const planUnder = (mainVersion) => {
    const mainManifest = meta(main, mainVersion);
    if (!mainManifest) throw new Error(`npm registry: ${main}@${mainVersion} isn't published`);
    const chosen = { [main]: mainVersion };
    // Notes on the version each range left a pin at, kept only if the peer check below leaves the pin there.
    const held = [];
    const notes = [];
    for (const name of names) {
      if (name === main) continue;
      const all = releases(name);
      const ranges = declared(MAIN_FIELDS, mainManifest, name);
      if (ranges.length === 0) {
        chosen[name] = all[0]?.version ?? pins[name];
        continue;
      }
      const shown = `${main}@${mainVersion} declares ${ranges.join(" and ")}`;
      if (ranges.map(parseRange).includes(undefined)) {
        chosen[name] = pins[name];
        const text = `::warning::holds ${name} at ${pins[name]}: ${shown}, which this script can't evaluate`;
        if (all.length > 0) held.push({ name, version: pins[name], text });
        continue;
      }
      const inRange = all.find((release) => fits(name, release.version, ranges));
      chosen[name] = inRange?.version ?? pins[name];
      if (all.length > 0 && all[0].version !== chosen[name]) {
        const text = `caps ${name} at ${chosen[name]} rather than ${all[0].version}: ${shown}`;
        held.push({ name, version: chosen[name], text });
      }
    }
    // What is wrong with `x`'s chosen release's ranges on `q`'s chosen version, or undefined.
    const problem = (x, q) => {
      const ranges = declared(x === main ? MAIN_FIELDS : PEER_FIELDS, meta(x, chosen[x]), q);
      if (ranges.length === 0) return undefined;
      const ok = fits(q, chosen[q], ranges);
      if (ok) return undefined;
      const why = ok === undefined ? "which this script can't evaluate" : `which ${q}@${chosen[q]} doesn't satisfy`;
      return `${x}@${chosen[x]} declares ${q} ${ranges.join(" and ")}, ${why}`;
    };
    const moved = (name) => name !== main && chosen[name] !== pins[name];
    // Undoes a bump that breaks a peer range until none does. Each pass only undoes bumps, so it ends.
    for (let changed = true; changed; ) {
      changed = false;
      for (const x of names) {
        for (const q of names) {
          if (x === q || !(moved(x) || moved(q))) continue;
          const broken = problem(x, q);
          if (!broken) continue;
          const undo = moved(x) ? x : q;
          notes.push(`::warning::holds ${undo} at ${pins[undo]} rather than ${chosen[undo]}: ${broken}`);
          chosen[undo] = pins[undo];
          changed = true;
        }
      }
    }
    // A pin the peer check moved back has its own warning, and its range note would name a version not proposed.
    notes.unshift(...held.filter((note) => chosen[note.name] === note.version).map((note) => note.text));
    if (mainVersion === pins[main]) return { chosen, notes };
    for (const q of names) {
      if (q === main) continue;
      const broken = problem(main, q) ?? problem(q, main);
      if (broken) return { chosen, notes, refused: broken };
    }
    return { chosen, notes };
  };

  let result;
  let refused;
  for (const release of releases(main)) {
    const attempt = planUnder(release.version);
    if (!attempt.refused) {
      result = attempt;
      break;
    }
    refused ??= { version: release.version, why: attempt.refused };
  }
  result ??= planUnder(pins[main]);
  const notes = [...result.notes];
  if (refused) {
    const verb = result.chosen[main] === pins[main] ? "holds" : "caps";
    notes.unshift(
      `::warning::${verb} ${main} at ${result.chosen[main]} rather than ${refused.version}: ${refused.why}`,
    );
  }
  const bumps = names
    .filter((name) => result.chosen[name] !== pins[name])
    .map((name) => {
      const to = result.chosen[name];
      return { name, from: pins[name], to, published: docs.get(name).time?.[to] };
    });
  return { bumps, notes };
}

const REGULAR_FILE = "100644";

/**
 * Says what is wrong with an SDK update of `harness`, given its change as parseRawDiff entries. The change comes from a
 * job that ran the new releases' code, so it may touch only what that job means to change: the harness's
 * package.json, its committed results and the workspace lockfile. Each file it adds or edits must be a regular,
 * non-executable file, because createCommitOnBranch can't set a file's mode. Returns a list of problems, empty when
 * the change is one an update may make.
 */
export function updateProblems(entries, harness) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(harness)) return [`${JSON.stringify(harness)} isn't a harness name`];
  const problems = entries.length === 0 ? ["the change is empty"] : [];
  const results = `verify/${harness}/results/`;
  for (const { status, path: file, dstMode } of entries) {
    const where = `${status} ${file}`;
    const inResults = file.startsWith(results) && file.length > results.length;
    const edited = file === "pnpm-lock.yaml" || file === `verify/${harness}/package.json`;
    if (!["A", "M", "D"].includes(status)) problems.push(`${where}: only additions, edits and deletions are allowed`);
    else if (!inResults && !(edited && status === "M")) {
      problems.push(
        `${where}: an update may edit only verify/${harness}/package.json and pnpm-lock.yaml, and change ${results}`,
      );
    } else if (status !== "D" && dstMode !== REGULAR_FILE) {
      problems.push(`${where}: must be a regular, non-executable file (mode ${dstMode})`);
    }
  }
  return problems;
}

const PACKAGE_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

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
      if (at <= 0 || !PACKAGE_NAME.test(name) || !parse(version)) throw new Error(`${bump} isn't a planned bump`);
      return { name, version };
    });
  if (bumps.length === 0) throw new Error("no bumps were planned");
  return bumps;
}

/**
 * Says what is wrong with an update's verify/<harness>/package.json. `apply` rewrites it from main's copy with only
 * the planned versions changed, so the new text must be exactly that rewrite: no new script, dependency, override or
 * pnpm setting, and no version the plan job didn't choose.
 */
export function manifestProblems(before, after, bumps) {
  let manifest;
  try {
    manifest = JSON.parse(before);
  } catch (error) {
    return [`main's copy doesn't parse: ${error.message}`];
  }
  const problems = [];
  for (const { name, version } of bumps) {
    if (!Object.hasOwn(manifest.dependencies ?? {}, name)) problems.push(`${name} isn't a dependency to bump`);
    else manifest.dependencies[name] = version;
  }
  if (problems.length === 0 && after !== `${JSON.stringify(manifest, null, 2)}\n`) {
    problems.push(`changes more than the planned versions (${bumps.map((b) => `${b.name}@${b.version}`).join(" ")})`);
  }
  return problems;
}

/** Splits `lines` at each line that `isKey` accepts, into the lines before the first key and each key's block. */
function splitAt(lines, isKey) {
  const lead = [];
  const blocks = [];
  for (const line of lines) {
    if (isKey(line)) blocks.push({ key: line, body: [] });
    else (blocks.at(-1)?.body ?? lead).push(line);
  }
  return { lead, blocks };
}

const trimBlank = (lines) => {
  const out = [...lines];
  while (out.at(-1) === "") out.pop();
  return out.join("\n");
};

// An entry's key line, as pnpm writes it: a single-quoted name or a plain one, then an empty value or `{}`. Double
// quotes and escapes are refused, so two spellings of one name can't both pass as different entries.
const ENTRY_KEY = /^ {2}(?:'([^']+)'|([A-Za-z0-9_./][^\s:'"#]*)):(?: \{\})?$/;

// Where YAML starts a value: after the indent and any `- `, after `: `, and after a flow bracket or comma.
const VALUE_START = String.raw`(^\s*(?:-\s+)*|:\s+|[[{,]\s*)`;
const QUOTED = new RegExp(`${VALUE_START}'(?:[^']|'')*'`, "g");
const INDICATOR = new RegExp(`${VALUE_START}[&*!|>%@?'\`]`);

/**
 * Says whether a line of a new lockfile entry is one pnpm writes and no YAML trick: no double quotes, comments,
 * anchors, aliases, tags, block scalars or explicit keys, and quotes and brackets that close on the same line, so the
 * line can't swallow or rewrite its neighbours. An apostrophe inside a plain value, as in a deprecation message, is
 * plain text to YAML.
 */
function plainLine(line) {
  if (line === "") return true;
  if (!line.startsWith("    ")) return false;
  const bare = line.replace(QUOTED, "$1q");
  if (/["\\]|(?:^|\s)#/.test(bare) || INDICATOR.test(bare)) return false;
  const count = (re) => (bare.match(re) ?? []).length;
  return count(/\{/g) === count(/\}/g) && count(/\[/g) === count(/\]/g);
}

// A key whose value is a block scalar, as pnpm writes a deprecation message that spans lines (`deprecated: |-`).
const BLOCK_SCALAR_KEY = /^( {4,})[A-Za-z][A-Za-z0-9]*: [|>][-+]?$/;

/**
 * Says whether a new lockfile entry's body holds only plain lines. A block scalar's lines, those indented deeper than
 * its key, are text to YAML and end at the first line that isn't, so they can't reach a neighbouring entry and are
 * skipped.
 */
function plainEntry(lines) {
  let blockIndent;
  for (const line of lines) {
    if (blockIndent !== undefined && (line === "" || /^ */.exec(line)[0].length > blockIndent)) continue;
    blockIndent = undefined;
    const block = BLOCK_SCALAR_KEY.exec(line);
    if (block) blockIndent = block[1].length;
    else if (!plainLine(line)) return false;
  }
  return true;
}

// A package pnpm fetches from the registry by name and version and checks against this hash. A tarball URL, a git
// repository or a local path would let a tampered lockfile install code that npm doesn't hold under that name.
const REGISTRY_RESOLUTION = /^ {4}resolution: \{integrity: sha512-[A-Za-z0-9+/]+={0,2}\}$/;

/**
 * Says whether a line of a new snapshot names a registry version, or an npm alias of one, for each dependency. A
 * snapshot's dependencies pick the packages entries pnpm installs, so a `link:` or `file:` there would install a path.
 */
function snapshotLine(line) {
  const value = /^ {6}(?:'[^']+'|[^\s:'"]+): (.*)$/.exec(line)?.[1];
  return value === undefined || /^[A-Za-z0-9@._/()+~^-]+$/.test(value);
}

/** Says whether a packages entry's body has exactly one resolution, and that one REGISTRY_RESOLUTION. */
function registryResolved(lines) {
  const resolutions = lines.filter((line) => /^ {4}resolution:/.test(line));
  return resolutions.length === 1 && REGISTRY_RESOLUTION.test(resolutions[0]);
}

/**
 * Parses one of the lockfile's sections (importers, packages, snapshots) into a Map from entry name to its key line
 * and body, or returns a problem string.
 */
function lockEntries(section, body) {
  const { lead, blocks } = splitAt(body, (line) => /^ {2}\S/.test(line));
  if (lead.some((line) => line !== "")) return `${section}: holds a line before its first entry`;
  const entries = new Map();
  for (const { key, body: lines } of blocks) {
    const match = ENTRY_KEY.exec(key);
    if (!match) return `${section}: ${JSON.stringify(key)} isn't an entry pnpm writes`;
    const name = match[1] ?? match[2];
    if (entries.has(name)) return `${section}: lists ${name} twice`;
    if (lines.some((line) => line !== "" && !line.startsWith("    "))) return `${section}: ${name} is badly indented`;
    entries.set(name, { key, body: trimBlank(lines), lines });
  }
  return entries;
}

// The harness's own importer may change each dependency's specifier and resolved version, to registry versions.
const OWN_VALUE = /^( {8}(?:specifier|version): )(.*)$/;
// A registry version, with the peers pnpm resolved it against in parentheses. No `link:`, `file:` or URL, which would
// install a path or a download in place of the registry's package.
const REGISTRY_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\([^\s:]*\))?$/;

/** Says what is wrong with the harness's own importer's new entry, or returns "". */
function ownImporterProblem(name, prior, entry) {
  const mask = (lines) => trimBlank(lines.map((line) => line.replace(OWN_VALUE, "$1…")));
  if (entry.key !== prior.key || mask(entry.lines) !== mask(prior.lines)) {
    return `changes more of the ${name} importer than an update may`;
  }
  const old = trimBlank(prior.lines).split("\n");
  const changed = trimBlank(entry.lines)
    .split("\n")
    .filter((line, i) => line !== old[i]);
  return changed.every((line) => REGISTRY_VERSION.test(OWN_VALUE.exec(line)?.[2] ?? ""))
    ? ""
    : `the ${name} importer points a dependency at something other than a registry version`;
}

// Another importer's resolved version: the line up to the version, whose text the importer must keep, then its suffix.
const RESOLVED_VERSION = /^( {8}version: [^(\s]+).*$/;
// The characters another importer's resolved version may hold once its suffix changes. The suffix only names a snapshot,
// and pnpm writes one longer than 1000 characters as a short hash, so the check reads what the snapshot holds rather
// than what its name says.
const RESOLVED_VALUE = /^ {8}version: [A-Za-z0-9@._/()+~^-]+$/;
// A dependency line in a snapshot, under `dependencies:` or `optionalDependencies:`: a name and a version, with the
// peers pnpm resolved it against.
const SNAPSHOT_DEPENDENCY = /^ {6}(?:'([^']+)'|([^\s:'"]+)): (\S+)$/;
const DEPENDENCY_HEADINGS = new Set(["    dependencies:", "    optionalDependencies:"]);
// Every other line pnpm writes in a snapshot: the heading lines themselves, the names under
// `transitivePeerDependencies:` and `optional: true`. None of them chooses what is installed, so an existing snapshot
// may change them, as when pnpm marks one optional because only an optional dependency still reaches it.
const SNAPSHOT_REST =
  /^(?: {4}(?:dependencies|optionalDependencies|transitivePeerDependencies):| {4}optional: true| {6}- (?:'[^']+'|[^\s:'"]+)|)$/;

/** A snapshot key's package and version, such as `a@1.0.0` for `a@1.0.0(b@2.0.0)`: the text before its suffix. */
const baseOf = (key) => {
  const at = key.indexOf("(");
  return at < 0 ? key : key.slice(0, at);
};
const nameOf = (base) => base.slice(0, base.lastIndexOf("@"));
const versionOf = (base) => base.slice(base.lastIndexOf("@") + 1);

/**
 * The snapshot key a dependency `name: value` points at, or undefined for a workspace link. An aliased dependency's
 * value already names its package, as in `typescript@6.0.3`.
 */
function childKey(name, value) {
  if (value.startsWith("link:")) return undefined;
  return baseOf(value).includes("@") ? value : `${name}@${value}`;
}

/** The package a dependency `name: value` installs, which differs from `name` only for an alias. */
const packageOf = (name, value) => nameOf(baseOf(childKey(name, value) ?? `${name}@`));

/**
 * Reads a snapshot body's dependency lines, or returns a problem string. Every other line must be one SNAPSHOT_REST
 * allows, so no YAML form, such as a flow mapping on a heading's line, can list a dependency this reader misses.
 */
function snapshotDependencies(body) {
  const deps = new Map();
  let heading = "";
  for (const line of body.split("\n")) {
    if (/^ {4}\S/.test(line)) heading = line;
    const m = DEPENDENCY_HEADINGS.has(heading) ? SNAPSHOT_DEPENDENCY.exec(line) : null;
    if (!m) {
      if (!SNAPSHOT_REST.test(line)) return `holds ${JSON.stringify(line.trim())}, which pnpm doesn't write`;
      continue;
    }
    const name = m[1] ?? m[2];
    if (deps.has(name)) return `lists ${name} twice`;
    deps.set(name, { heading, value: m[3] });
  }
  return { deps };
}

/** Each dependency an importer's entry lists, in order, with the resolved version of each. */
function importerDependencies(lines) {
  const deps = [];
  for (const line of lines) {
    const key = /^ {6}(?:'([^']+)'|([^\s:'"]+)):$/.exec(line);
    if (key) deps.push({ name: key[1] ?? key[2], version: undefined });
    const version = /^ {8}version: (\S+)$/.exec(line);
    if (version && deps.length > 0) deps.at(-1).version = version[1];
  }
  return deps;
}

/** What the harness's own importer resolves: every snapshot it reaches, and their packages and versions. */
function ownResolution(entry, graph) {
  const reaches = new Set();
  const queue = importerDependencies(entry?.lines ?? [])
    .map(({ name, version }) => version && childKey(name, version))
    .filter(Boolean);
  while (queue.length > 0) {
    const key = queue.pop();
    if (reaches.has(key)) continue;
    reaches.add(key);
    const read = graph.read(graph.now, key);
    if (!read || typeof read === "string") continue;
    for (const [name, { value }] of read.deps) {
      const child = childKey(name, value);
      if (child) queue.push(child);
    }
  }
  return { reaches, bases: new Set([...reaches].map(baseOf)) };
}

/**
 * Runs `check` once for `key` in `graph.memo` and remembers its problem. A key already in progress counts as passing,
 * so a cycle in the graph ends; a failure still reaches the importer that started the walk, so the check refuses
 * whenever any key fails.
 */
function memoized(graph, key, check) {
  if (graph.memo.has(key)) return graph.memo.get(key);
  graph.memo.set(key, "");
  const problem = check();
  graph.memo.set(key, problem);
  return problem;
}

/**
 * Returns a problem when the snapshot `to`, which an importer other than the updated harness's now installs, differs
 * unacceptably from `from`, the snapshot of the same package and version that main installs; otherwise returns "". The two may differ in name, since a peer
 * suffix is only a name, and in body: each dependency either keeps its package and version, and its own snapshot is
 * compared the same way, or moves to another version of the same package as `policy` allows. A new dependency must be
 * a peer the package declares, listed under the heading pnpm uses for it, and pass `policy.enter`. No dependency is
 * dropped, because Node would then find whatever copy pnpm hoisted.
 */
function walkProblem(graph, policy, from, to) {
  return memoized(graph, `${policy.name}\0${from}\0${to}`, () => pairProblem(graph, policy, from, to));
}

function pairProblem(graph, policy, from, to) {
  const prior = graph.old.get(from);
  const entry = graph.now.get(to);
  // A key neither side holds, such as a platform's optional binary pnpm leaves out, installs nothing either way. An
  // importer can't reach such a key with a new version, because importerShapeProblem keeps the version before the
  // suffix, and a snapshot can't, because a changed dependency goes through the rest of this walk.
  if (!prior && !entry && from === to) return "";
  if (!prior) return `main has no snapshot ${from}`;
  if (!entry) return `the snapshot ${to} is missing`;
  const before = snapshotDependencies(prior.body);
  const after = snapshotDependencies(entry.body);
  if (typeof before === "string") return `main's snapshot ${from} ${before}`;
  if (typeof after === "string") return `the snapshot ${to} ${after}`;
  const parent = baseOf(to);
  for (const name of new Set([...before.deps.keys(), ...after.deps.keys()])) {
    const was = before.deps.get(name);
    const now = after.deps.get(name);
    if (!now) return `the snapshot ${to} drops ${name}`;
    if (was && was.heading !== now.heading) return `the snapshot ${to} moves ${name} to ${now.heading.trim()}`;
    const target = childKey(name, now.value);
    if (!target) return `the snapshot ${to} points ${name} at ${now.value}`;
    if (packageOf(name, now.value) !== (was ? packageOf(name, was.value) : name)) {
      return `the snapshot ${to} points ${name} at another package, ${baseOf(target)}`;
    }
    const peer = graph.peer(parent, name);
    if (!was) {
      if (now.heading !== peer?.heading) {
        return `the snapshot ${to} adds ${name}, which isn't a peer ${parent} declares under that heading`;
      }
      const problem = policy.enter(target);
      if (problem) return `the snapshot ${to} adds ${name} at ${problem}`;
      continue;
    }
    const source = childKey(name, was.value);
    if (source && baseOf(source) === baseOf(target)) {
      const problem = walkProblem(graph, policy, source, target);
      if (problem) return problem;
      continue;
    }
    const problem = policy.move({ parent, name, from: source, to: target, peer });
    if (problem) return `the snapshot ${to} moves ${name} from ${was.value} to ${now.value}: ${problem}`;
  }
  return "";
}

/**
 * The rules for another harness's importer: a dependency, plain or peer, may move, and a peer appear, only to a
 * snapshot the updated harness's own importer reaches. pnpm shares one resolution of a package across the workspace
 * and moves a plain dependency to a newer release inside its range too, and the harnesses are test fixtures that
 * already install whatever the updated harness resolves.
 */
function harnessPolicy(graph, own) {
  const reached = (key) => (own.reaches.has(key) ? "" : `${key}, which isn't in the updated harness's own resolution`);
  const policy = {
    name: "harness",
    // A peer that appears may also resolve to a snapshot main already holds, compared as any other.
    enter: (key) => (graph.old.has(key) ? walkProblem(graph, policy, key, key) : reached(key)),
    move: ({ to }) => reached(to),
  };
  return policy;
}

/**
 * The rules for a workspace importer (the root's, a package's or an app's), which hold the tools CI and the release
 * run. Only a peer may move, and only to one of the plan's bumps or to a newer release that the updated harness
 * resolves and that the range the depending package declares admits, which is what pnpm does when an update brings a
 * newer copy of an optional peer. A snapshot a moved peer lands on must be main's, compared as any other, or a new
 * snapshot whose own dependencies are main's snapshots or bumps.
 */
function workspacePolicy(graph, bumps, own) {
  const bump = (base) => bumps.some((b) => `${b.name}@${b.version}` === base);
  // `admitted` says the caller has already accepted `key` as a bump or a newer release of a peer.
  const fresh = (key, admitted) => {
    if (graph.old.has(key)) return walkProblem(graph, policy, key, key);
    if (!admitted && !bump(baseOf(key))) return `${key}, which is neither in main nor a planned bump`;
    return memoized(graph, `fresh\0${key}`, () => {
      const read = graph.read(graph.now, key);
      if (!read) return `${key}, which has no snapshot`;
      if (typeof read === "string") return `${key}, which ${read}`;
      for (const [name, { value }] of read.deps) {
        const child = childKey(name, value);
        const nested = !child
          ? `${value}, a workspace link`
          : packageOf(name, value) !== name
            ? `${baseOf(child)}, another package under the name ${name}`
            : fresh(child, false);
        if (nested) return `the new snapshot ${key}, which depends on ${nested}`;
      }
      return "";
    });
  };
  const isNewerPeerInRange = ({ peer, from, to }) => {
    const range = parseRange(peer.range);
    const [was, now] = [parse(versionOf(baseOf(from ?? ""))), parse(versionOf(baseOf(to)))];
    return Boolean(
      own.bases.has(baseOf(to)) &&
        graph.integrity(baseOf(to)) &&
        range &&
        was &&
        now &&
        compare(now, was) > 0 &&
        satisfies(versionOf(baseOf(to)), range),
    );
  };
  const policy = {
    name: "workspace",
    enter: (key) => fresh(key, false),
    move(change) {
      if (!change.peer) return `${change.name} isn't a peer of ${change.parent}, so it keeps its version`;
      const base = baseOf(change.to);
      if (bump(base)) return fresh(change.to, true);
      if (!isNewerPeerInRange(change)) {
        return `${base} is neither a planned bump nor a newer release the updated harness resolves inside ${change.parent}'s peer range`;
      }
      // No bump names this release, so checkUpdate asks the registry for its age and integrity before it passes.
      graph.unbumped.set(base, graph.integrity(base));
      return fresh(change.to, true);
    },
  };
  return policy;
}

/**
 * Reads the packages entry of `pkg` (such as `wrangler@4.160.1`), main's where it has one, for how it declares the
 * peer `name`: the range, and the heading pnpm lists the resolved peer under in a snapshot (`optionalDependencies` for
 * an optional peer). Returns undefined when the entry doesn't declare that peer.
 */
function declaredPeer(packages, pkg, name) {
  const entry = packages.oldEntries.get(pkg) ?? packages.newEntries.get(pkg);
  let section = "";
  let current;
  let range;
  let optional = false;
  for (const line of entry?.lines ?? []) {
    if (/^ {4}\S/.test(line)) section = line;
    const key = /^ {6}(?:'([^']+)'|([^\s:'"]+)):(?: (.*))?$/.exec(line);
    if (key) current = key[1] ?? key[2];
    if (section === "    peerDependencies:" && key && current === name) {
      range = (key[3] ?? "").replace(/^'(.*)'$/, (_, inner) => inner.replaceAll("''", "'"));
    }
    if (section === "    peerDependenciesMeta:" && current === name && line === "        optional: true")
      optional = true;
  }
  return range === undefined
    ? undefined
    : { range, heading: optional ? "    optionalDependencies:" : "    dependencies:" };
}

/**
 * Says what is wrong with an importer that isn't the harness's own, or returns "". Its key, every specifier, every
 * version before its peer suffix and the list of dependencies stay byte for byte; a resolved version may change only
 * its suffix, in plain characters.
 */
function importerShapeProblem(name, prior, entry) {
  const mask = (lines) => trimBlank(lines.map((line) => line.replace(RESOLVED_VERSION, "$1…")));
  if (entry.key !== prior.key || mask(entry.lines) !== mask(prior.lines)) return `changes the ${name} importer`;
  const old = new Set(prior.lines);
  const bad = entry.lines.find((line) => !old.has(line) && RESOLVED_VERSION.test(line) && !RESOLVED_VALUE.test(line));
  return bad === undefined ? "" : `the ${name} importer resolves a dependency to ${JSON.stringify(bad.trim())}`;
}

/**
 * Says what is wrong with an update's pnpm-lock.yaml, given main's text and the update's, and the plan's `bumps`.
 * - In the harness's own importer only its dependencies' specifiers and versions may change, to registry versions.
 * - Every other importer keeps its specifiers and versions; only the peer suffixes of its resolved versions may change.
 *   Then the check walks what each such importer installs in main and in the update side by side, snapshot by
 *   snapshot, and holds every difference to that importer's rules: another harness's may move to what the updated
 *   harness resolves, and the workspace's own (the root, packages/* and apps/*), which hold the tools CI and the
 *   release run, only to the plan's bumps or a newer copy of a peer the updated harness brings (walkProblem).
 * - In `packages` an entry may be added or removed but never changed. A snapshot may be added, removed or changed;
 *   the walk above decides whether a change reaches another importer acceptably.
 * - Every other section, such as `settings` and `overrides`, stays as it was.
 * - New and changed entries must be plain lines, so no YAML construct can make them read differently to pnpm than to
 *   this check.
 * A workspace peer that moves to a release no bump names is added to `unbumped`, a Map from `name@version` to the
 * integrity the lockfile gives it, for releaseProblems to check against the registry. Each `name@version` that main's
 * lockfile lacks is added to `added`, a Set, for youngPackageProblems.
 */
export function lockfileProblems(before, after, harness, bumps = [], unbumped = new Map(), added = new Set()) {
  const file = "pnpm-lock.yaml";
  if (/[\t\r]/.test(after)) return [`${file}: holds a tab or a carriage return`];
  const top = (text) => splitAt(text.split("\n"), (line) => /^\S/.test(line));
  const was = top(before);
  const now = top(after);
  if (now.lead.some((line) => line !== "")) return [`${file}: holds a line before its first section`];
  const keys = (parsed) => parsed.blocks.map((block) => block.key);
  if (JSON.stringify(keys(was)) !== JSON.stringify(keys(now))) {
    return [`${file}: its sections changed from ${keys(was)} to ${keys(now)}`];
  }
  const problems = [];
  const sections = new Map();
  for (const [i, { key, body }] of now.blocks.entries()) {
    const section = key.replace(/:.*$/, "");
    const old = was.blocks[i].body;
    if (!["importers", "packages", "snapshots"].includes(section)) {
      if (trimBlank(old) !== trimBlank(body)) problems.push(`${file}: changes ${section}`);
      continue;
    }
    const oldEntries = lockEntries(section, old);
    const newEntries = lockEntries(section, body);
    if (typeof oldEntries === "string" || typeof newEntries === "string") {
      problems.push(`${file}: ${typeof oldEntries === "string" ? `main's ${oldEntries}` : newEntries}`);
      continue;
    }
    sections.set(section, { oldEntries, newEntries });
    if (section === "importers") continue;
    for (const [name, entry] of newEntries) {
      const prior = oldEntries.get(name);
      if (section === "packages" && !prior) added.add(name);
      if (prior && entry.key === prior.key && entry.body === prior.body) continue;
      const read = section === "snapshots" ? snapshotDependencies(entry.body) : undefined;
      if (prior && section === "packages") problems.push(`${file}: changes packages ${name}`);
      else if (!plainEntry(entry.lines)) {
        problems.push(
          `${file}: the ${prior ? "changed" : "new"} ${section} entry ${name} holds a line pnpm doesn't write`,
        );
      } else if (section === "snapshots" && !entry.lines.every(snapshotLine)) {
        problems.push(`${file}: the snapshot ${name} depends on something other than a registry version`);
      } else if (section === "snapshots" && typeof read === "string") {
        problems.push(`${file}: the snapshot ${name} ${read}`);
      } else if (section === "packages" && !registryResolved(entry.lines)) {
        problems.push(`${file}: the new package ${name} doesn't resolve from the npm registry by its integrity alone`);
      }
    }
  }
  const importers = sections.get("importers");
  if (!importers) return problems;
  const { oldEntries, newEntries } = importers;
  if (JSON.stringify([...oldEntries.keys()]) !== JSON.stringify([...newEntries.keys()])) {
    return [...problems, `${file}: adds, removes or reorders an importer`];
  }
  const snaps = sections.get("snapshots") ?? { oldEntries: new Map(), newEntries: new Map() };
  const packages = sections.get("packages") ?? { oldEntries: new Map(), newEntries: new Map() };
  const graph = {
    old: snaps.oldEntries,
    now: snaps.newEntries,
    memo: new Map(),
    read: (map, key) => {
      const entry = map.get(key);
      return entry && snapshotDependencies(entry.body);
    },
    peer: (pkg, name) => declaredPeer(packages, pkg, name),
    // The integrity a new packages entry resolves `pkg` by, or undefined.
    integrity: (pkg) =>
      packages.newEntries
        .get(pkg)
        ?.lines.map((line) => /^ {4}resolution: \{integrity: (\S+)\}$/.exec(line)?.[1])
        .find(Boolean),
    unbumped,
  };
  const own = `verify/${harness}`;
  const resolution = ownResolution(newEntries.get(own), graph);
  const workspace = workspacePolicy(graph, bumps, resolution);
  const harnesses = harnessPolicy(graph, resolution);
  const reported = new Set();
  for (const [name, entry] of newEntries) {
    const prior = oldEntries.get(name);
    if (name === own) {
      const problem = ownImporterProblem(name, prior, entry);
      if (problem) problems.push(`${file}: ${problem}`);
      continue;
    }
    const shape = importerShapeProblem(name, prior, entry);
    if (shape) {
      problems.push(`${file}: ${shape}`);
      continue;
    }
    const policy = name.startsWith("verify/") ? harnesses : workspace;
    const priorDeps = importerDependencies(prior.lines);
    for (const [i, dep] of importerDependencies(entry.lines).entries()) {
      const from = priorDeps[i].version && childKey(dep.name, priorDeps[i].version);
      const to = dep.version && childKey(dep.name, dep.version);
      if (!from || !to) continue;
      const problem = walkProblem(graph, policy, from, to);
      // A snapshot several importers share fails once; it is reported for the first importer that reaches it.
      if (problem && !reported.has(problem)) {
        reported.add(problem);
        problems.push(`${file}: the ${name} importer's ${dep.name}: ${problem}`);
      }
    }
  }
  return problems;
}

/**
 * Says what is wrong with the releases a workspace peer moved to without a bump, given `unbumped` from
 * lockfileProblems: each must be on the registry with the integrity the lockfile gives it, not deprecated, and at
 * least MIN_AGE_DAYS old, the age rule the plan holds every bump to. `registry(name)` returns the package's registry
 * document.
 */
export async function releaseProblems(unbumped, registry, now = Date.now()) {
  const problems = [];
  for (const [base, integrity] of unbumped) {
    const [name, version] = [nameOf(base), versionOf(base)];
    // The name comes from the patch's lockfile, so only a package name may reach the registry's URL.
    if (!PACKAGE_NAME.test(name) || !parse(version)) {
      problems.push(`pnpm-lock.yaml: a workspace peer moves to ${base}, which isn't a registry package and version`);
      continue;
    }
    let doc;
    try {
      doc = await registry(name);
    } catch (error) {
      problems.push(`${base}: ${error?.message ?? error}`);
      continue;
    }
    const published = Date.parse(doc?.time?.[version] ?? "");
    const release = doc?.versions?.[version];
    const where = `pnpm-lock.yaml: a workspace peer moves to ${base}, which no bump names, and`;
    if (!release || Number.isNaN(published)) problems.push(`${where} the registry doesn't hold it`);
    else if (release.dist?.integrity !== integrity) problems.push(`${where} its integrity isn't the registry's`);
    else if (release.deprecated) problems.push(`${where} the registry marks it deprecated`);
    else if (now - published < MIN_AGE_DAYS * 86_400_000) {
      problems.push(`${where} it is younger than ${MIN_AGE_DAYS} days`);
    }
  }
  return problems;
}

/**
 * Refuses each package in `added`, from lockfileProblems, that is younger than MIN_AGE_DAYS or whose age the registry
 * doesn't tell. The plan holds only the bumps to that age, and pnpm's own limit runs in the job that the new releases'
 * code could tamper with, so this check covers the packages they bring along. `registry(name)` returns the package's
 * registry document.
 */
export async function youngPackageProblems(added, registry, now = Date.now()) {
  const problems = [];
  for (const base of added) {
    const [name, version] = [nameOf(base), versionOf(base)];
    // The name comes from the patch's lockfile, so only a package name may reach the registry's URL.
    if (!PACKAGE_NAME.test(name) || !parse(version)) {
      problems.push(`pnpm-lock.yaml: the new package ${base} isn't a registry package and version`);
      continue;
    }
    let doc;
    try {
      doc = await registry(name);
    } catch (error) {
      problems.push(`${base}: ${error?.message ?? error}`);
      continue;
    }
    const published = Date.parse(doc?.time?.[version] ?? "");
    if (Number.isNaN(published)) {
      problems.push(`pnpm-lock.yaml: the registry gives no date for the new package ${base}`);
    } else if (now - published < MIN_AGE_DAYS * 86_400_000) {
      problems.push(`pnpm-lock.yaml: the new package ${base} is younger than ${MIN_AGE_DAYS} days`);
    }
  }
  return problems;
}

/** The entries of one of a lockfile's sections, by name. Throws on a lockfile that lockfileProblems would refuse. */
function sectionEntries(text, section) {
  const { blocks } = splitAt(text.split("\n"), (line) => /^\S/.test(line));
  const entries = lockEntries(section, blocks.find((block) => block.key === `${section}:`)?.body ?? []);
  if (typeof entries === "string") throw new Error(`pnpm-lock.yaml: ${entries}`);
  return entries;
}

/**
 * The versions of each package that a lockfile takes from the registry, by package name. Other entries, such as
 * `a@https://…` or `a@file:…`, name no version and are left out.
 */
function heldVersions(lockfile) {
  const { blocks } = splitAt(lockfile.split("\n"), (line) => /^\S/.test(line));
  const versions = new Map();
  for (const line of blocks.find((block) => block.key === "packages:")?.body ?? []) {
    const base = /^ {2}(\S+):(?: \{\})?$/.exec(line)?.[1].replace(/^'(.*)'$/, "$1");
    if (!base) continue;
    const [name, version] = [nameOf(base), versionOf(base)];
    if (PACKAGE_NAME.test(name) && parse(version)) versions.set(name, [...(versions.get(name) ?? []), version]);
  }
  return versions;
}

/** Each dependency of a lockfile's snapshots, by a text that names both ends, as `{ parent, name, child }`. */
function snapshotEdges(text) {
  const edges = new Map();
  for (const [key, { body }] of sectionEntries(text, "snapshots")) {
    const parent = baseOf(key);
    const read = snapshotDependencies(body);
    if (typeof read === "string") throw new Error(`pnpm-lock.yaml: the snapshot ${key} ${read}`);
    for (const [name, { value }] of read.deps) {
      const child = childKey(name, value);
      if (child) edges.set(`${parent} > ${name} > ${baseOf(child)}`, { parent, name, child: baseOf(child) });
    }
  }
  return edges;
}

/**
 * Refuses an update that takes a package back to an older release than main holds, given both lockfiles, which passed
 * lockfileProblems. An urgent security fix enters main's lockfile younger than MIN_AGE_DAYS, and an install that
 * honoured only the age limit would put the vulnerable release back. So where a dependency is new or moved, no newer
 * release that main's lockfile holds may fit the range its package declares. It is no step back when main already gives
 * the same release to another version of that package. A peer is left out, because pnpm resolves it to the harness's own
 * copy. `registry(name)` returns the package's registry document.
 */
export async function olderPackageProblems(before, after, registry) {
  const held = heldVersions(before);
  const edgeOf = ({ parent, name, child }) => `${nameOf(parent)} > ${name} > ${child}`;
  const mainEdges = new Set([...snapshotEdges(before).values()].map(edgeOf));
  const problems = [];
  for (const edge of snapshotEdges(after).values()) {
    if (mainEdges.has(edgeOf(edge))) continue;
    const { parent, name, child } = edge;
    const version = parse(versionOf(child));
    const newer = (held.get(nameOf(child)) ?? []).filter((other) => version && compare(parse(other), version) > 0);
    if (newer.length === 0) continue;
    let manifest;
    try {
      manifest = (await registry(nameOf(parent))).versions?.[versionOf(parent)];
    } catch (error) {
      problems.push(`${parent}: ${error?.message ?? error}`);
      continue;
    }
    const range = manifest?.dependencies?.[name] ?? manifest?.optionalDependencies?.[name];
    const sets = range === undefined ? undefined : parseRange(range);
    const fitting = sets ? newer.filter((other) => satisfies(other, sets)) : [];
    if (fitting.length > 0) {
      problems.push(
        `pnpm-lock.yaml: ${parent} gets ${child}, although main holds ${fitting.join(" and ")}, which its range ${range} allows`,
      );
    }
  }
  return problems;
}

/**
 * The pnpm setting that exempts every package release in a lockfile from the age limit, as YAML lines. pnpm then keeps a
 * young security fix that main already holds. pnpm reads only the first entry for a package, so one entry names all the
 * releases of that package.
 */
export function ageLimitExemptions(lockfile) {
  const entries = [...heldVersions(lockfile)].map(
    ([name, held]) => `  - ${JSON.stringify(`${name}@${held.join(" || ")}`)}\n`,
  );
  return `minimumReleaseAgeExclude:\n${entries.join("")}`;
}

/** Reads the change from `base` to `head` in the git checkout at `root` and returns every problem with it. */
async function checkUpdate(root, harness, base, head, bumpsText) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const entries = parseRawDiff(git("diff", "--raw", "-z", "--no-renames", "--no-abbrev", base, head));
  const problems = updateProblems(entries, harness);
  if (problems.length > 0) return problems;
  let bumps;
  try {
    bumps = parseBumps(bumpsText);
  } catch (error) {
    return [error.message];
  }
  const changed = new Set(entries.map((entry) => entry.path));
  const manifest = `verify/${harness}/package.json`;
  if (!changed.has(manifest)) return [`${manifest}: the planned versions aren't in it`];
  const show = (rev, file) => git("show", `${rev}:${file}`);
  problems.push(...manifestProblems(show(base, manifest), show(head, manifest), bumps).map((p) => `${manifest}: ${p}`));
  if (changed.has("pnpm-lock.yaml")) {
    const unbumped = new Map();
    const added = new Set();
    const [before, after] = [show(base, "pnpm-lock.yaml"), show(head, "pnpm-lock.yaml")];
    problems.push(...lockfileProblems(before, after, harness, bumps, unbumped, added));
    // Only a lockfile that passes needs the registry, so a refused patch makes no request.
    if (problems.length === 0) {
      problems.push(...(await releaseProblems(unbumped, registryEntry)));
      problems.push(...(await youngPackageProblems(added, registryEntry)));
      problems.push(...(await olderPackageProblems(before, after, registryEntry)));
    }
  }
  return problems;
}

// The waits before the second and the third try of a registry request, so that one error doesn't fail the job.
const RETRY_WAITS_MS = [2_000, 10_000];

/** Reads a package's registry document, trying again after each of RETRY_WAITS_MS, and throws the last try's error. */
async function registryEntry(name) {
  for (const wait of RETRY_WAITS_MS) {
    try {
      return await requestEntry(name);
    } catch {
      await sleep(wait);
    }
  }
  return await requestEntry(name);
}

async function requestEntry(name) {
  // A stalled registry fails the request after a minute rather than holding the job to its own time limit.
  const res = await fetch(`${REGISTRY}/${name.replace("/", "%2F")}`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`npm registry: ${name}: HTTP ${res.status}`);
  return res.json();
}

function harnesses() {
  return readdirSync(verifyDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
}

function manifestPath(harness) {
  return path.join(verifyDir, harness, "package.json");
}

// The package each harness exists to test: the map the book uses to caption its listings with that package's pin.
const mainPackages = path.join(root, "apps/manual/src/data/harnesses.json");

/** The package `harness` exists to test. Throws when the map lacks it, so a new harness can't skip the cap. */
function mainPackage(harness) {
  const main = JSON.parse(readFileSync(mainPackages, "utf8"))[`verify/${harness}`];
  if (typeof main !== "string") throw new Error(`${path.relative(root, mainPackages)} names no package for ${harness}`);
  return main;
}

/**
 * One line for the job log: an `::error::` or `::warning::` workflow command when `command` names one, else plain
 * text. Messages hold registry text, such as a range a release declares, paths from an update's patch and error
 * messages, so the message is encoded as GitHub encodes command data (`%` as %25, CR as %0D, LF as %0A) and every
 * other control character is written as `\xNN`. The line then can't end early and start a command of its own, such
 * as `::add-mask::`.
 */
export function commandLine(command, message) {
  const encoded = String(message).replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  let data = "";
  for (const char of encoded) {
    const code = char.codePointAt(0);
    // C0 and C1 controls, DEL, and the Unicode line and paragraph separators.
    const control = code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;
    data += control ? `\\x${code.toString(16).padStart(2, "0")}` : char;
  }
  return `${command ? `::${command}::` : ""}${data}`;
}

/** A commandLine about `harness`, prefixed with its folder so no message can begin the line. */
const logLine = (command, harness, message) => commandLine(command, `verify/${harness}: ${message}`);

/**
 * Plans every harness in `names`. `load(harness)` returns its `{ manifest, main }`. A harness whose plan throws, as on
 * a registry error, gets an `::error::` line and is left out, so the others' updates still reach the matrix. Returns
 * the matrix, the lines for the job log, whether the plan is complete (no harness failed) and whether every harness
 * failed.
 */
export async function planMatrix(names, load, registry, now = Date.now()) {
  const include = [];
  const log = [];
  let failed = 0;
  for (const harness of names) {
    let planned;
    try {
      const { manifest, main } = load(harness);
      planned = await planBumps(manifest, main, registry, now);
    } catch (error) {
      log.push(logLine("error", harness, error?.message ?? error));
      failed++;
      continue;
    }
    for (const note of planned.notes) {
      const warning = note.startsWith("::warning::");
      log.push(logLine(warning ? "warning" : undefined, harness, warning ? note.slice("::warning::".length) : note));
    }
    const { bumps } = planned;
    if (bumps.length > 0) include.push({ harness, bumps: bumps.map((b) => `${b.name}@${b.to}`).join(" ") });
  }
  return { matrix: { include }, log, complete: failed === 0, allFailed: failed > 0 && failed === names.length };
}

async function plan() {
  const load = (harness) => ({
    manifest: JSON.parse(readFileSync(manifestPath(harness), "utf8")),
    main: mainPackage(harness),
  });
  const { matrix, log, complete, allFailed } = await planMatrix(harnesses(), load, registryEntry);
  // stdout carries only the matrix the workflow reads, so the log goes to stderr.
  for (const line of log) process.stderr.write(`${line}\n`);
  process.stdout.write(`${JSON.stringify(matrix)}\n`);
  // sdk-updates.yml runs `matrix=$(… plan)` under bash -e, so a non-zero exit would drop every harness's update. The
  // plan therefore fails only when no harness could be planned. When some couldn't, it says so in the step's
  // `complete` output, and the workflow's every-harness-planned job fails the run.
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `complete=${complete}\n`);
  if (allFailed) process.exitCode = 1;
}

/**
 * Writes the plan job's `bumpsText` into the harness's package.json. It takes the plan's versions rather than asking the
 * registry again, because the check holds the patch to them, and a release that crossed the age cutoff in between
 * would otherwise fail the update. The registry is read only for each version's publish date in the summary.
 */
async function apply(harness, bumpsText) {
  if (!harnesses().includes(harness)) throw new Error(`no harness named ${harness}`);
  const file = manifestPath(harness);
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  const bumps = [];
  for (const { name, version } of parseBumps(bumpsText)) {
    if (!Object.hasOwn(manifest.dependencies ?? {}, name)) throw new Error(`${name} isn't a dependency of ${harness}`);
    const published = (await registryEntry(name)).time?.[version] ?? "unknown";
    bumps.push({ name, from: manifest.dependencies[name], to: version, published });
  }
  for (const b of bumps) manifest.dependencies[b.name] = b.to;
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  for (const b of bumps)
    process.stdout.write(`| \`${b.name}\` | ${b.from} | ${b.to} | ${b.published.slice(0, 10)} |\n`);
}

/** Adds the exemptions for main's lockfile to this checkout's pnpm-workspace.yaml, which an update's patch leaves out. */
function exemptMain() {
  const lockfile = readFileSync(path.join(root, "pnpm-lock.yaml"), "utf8");
  appendFileSync(path.join(root, "pnpm-workspace.yaml"), `\n${ageLimitExemptions(lockfile)}`);
}

const [command, arg, ...rest] = process.argv.slice(2);
if (command === "plan") await plan();
else if (command === "exempt-main" && !arg) exemptMain();
else if (command === "apply" && arg && rest.length === 1) await apply(arg, rest[0]);
else if (command === "check" && arg && rest.length === 3) {
  const problems = await checkUpdate(process.cwd(), arg, ...rest);
  for (const problem of problems) process.stderr.write(`${commandLine("error", `sdk-updates check: ${problem}`)}\n`);
  if (problems.length > 0) process.exit(1);
  process.stdout.write(`The ${arg} update changes only its pins, its results and the lockfile.\n`);
} else if (command !== undefined) {
  process.stderr.write(
    "usage: sdk-updates.mjs plan | exempt-main | apply <harness> <bumps> | check <harness> <base> <head> <bumps>\n",
  );
  process.exit(2);
}
