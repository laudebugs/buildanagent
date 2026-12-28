// Builds the todo index in docs/todos/README.md from the todo files, checks the todos, and keeps every link to a todo file
// pointing at that todo's current folder (ready/, ongoing/ or done/).
// Usage: node scripts/build-todo-index.mjs          (writes the index and fixes links; exits 1 on a problem)
//        node scripts/build-todo-index.mjs --check  (checks only; exits 1 on a problem, writes nothing)
//        node scripts/build-todo-index.mjs --dry-run (writes nothing; lists the Markdown files whose links it would rewrite)
// Besides docs/todos/README.md, a plain run rewrites links to todo files in every other Markdown file under docs/ and in the
// root *.md files (a todo that moved from ready/ to done/ would otherwise leave broken links). It prints how many files it changed.
// The checks: a Status that differs from the folder, an id that does not match idPattern, a file name that does not start with
// its id, a duplicate id, a dependency on a todo that has no file, a dependency cycle, a stale or broken link to a todo file,
// and an index that is out of date.
// The index is the part of README.md between the markers <!-- todo-index:start --> and <!-- todo-index:end -->. Everything
// outside the markers is yours and is never touched. A README.md without markers gets the block appended; a missing README.md
// is created. The settings come from docs/todos/board.config.json.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { escapeRegExp, loadConfig, todoTools } from "./lib/todos.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const todosDir = join(root, "docs/todos");
const CHECK = process.argv.includes("--check");
const DRY = process.argv.includes("--dry-run");
const KNOWN = new Set(["--check", "--dry-run"]);
if (process.argv.slice(2).some((a) => !KNOWN.has(a))) {
  console.error("Usage: node scripts/build-todo-index.mjs [--check | --dry-run]");
  process.exit(2);
}
const WRITE = !CHECK && !DRY;
const warnings = [];

const { config, problems: configProblems } = loadConfig(root);
const { ids: idTools, TODO_FILE, readTodos } = todoTools(config);
const { todos: parsed, problems } = readTodos(todosDir);
// A missing config file is only a hint here: the defaults are usable. A config that is broken is a problem.
problems.push(...configProblems.filter((p) => !p.includes("was not found")));

const rows = parsed.filter((t) => t.id).map((t) => ({
  id: t.id,
  title: t.title,
  status: t.state,
  size: t.size,
  deps: t.deps,
  depsCell: t.depsCell,
  file: t.file,
}));

const byId = new Map();
for (const r of rows) {
  if (byId.has(r.id)) problems.push(`duplicate ID ${r.id}: ${byId.get(r.id).file} and ${r.file}`);
  byId.set(r.id, r);
}
for (const r of rows) {
  for (const d of r.deps) {
    if (!byId.has(d)) problems.push(`${r.id} depends on ${d}, which has no todo file`);
  }
}
// cycle check by depth-first search; each cycle is reported once
const VISITING = 1, VISITED = 2;
const mark = new Map();
const reported = new Set();
const visit = (id, path) => {
  if (mark.get(id) === VISITED) return;
  if (mark.get(id) === VISITING) {
    const loop = [...path.slice(path.indexOf(id)), id];
    const key = [...loop.slice(0, -1)].sort().join(",");
    if (!reported.has(key)) { reported.add(key); problems.push(`dependency cycle: ${loop.join(" -> ")}`); }
    return;
  }
  mark.set(id, VISITING);
  for (const d of byId.get(id)?.deps ?? []) if (byId.has(d)) visit(d, [...path, id]);
  mark.set(id, VISITED);
};
for (const r of rows) visit(r.id, []);

// Warnings (they do not fail the run): a decision that names a todo with no file, and a claim branch whose todo has no file here.
if (config.ownerDecisions && existsSync(join(todosDir, "owner-decisions.json"))) {
  try {
    const raw = JSON.parse(readFileSync(join(todosDir, "owner-decisions.json"), "utf8"));
    for (const d of Array.isArray(raw.decisions) ? raw.decisions : []) {
      for (const a of Array.isArray(d?.affects) ? d.affects : []) {
        if (typeof a === "string" && !byId.has(a)) warnings.push(`decision ${d.id} affects ${a}, which has no todo file`);
      }
    }
  } catch (e) {
    problems.push(`docs/todos/owner-decisions.json is not valid JSON (${e.message})`);
  }
}
try {
  const refs = execFileSync("git", ["for-each-ref", "--format=%(refname)", "refs/heads/", "refs/remotes/"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const claimRe = new RegExp(`^(?:refs/heads/|refs/remotes/[^/]+/)(${escapeRegExp(config.claimBranchPrefix)}(${config.idPattern})-.*)$`);
  const seen = new Set();
  for (const ref of refs.split("\n")) {
    const m = ref.match(claimRe);
    if (m && !seen.has(m[1]) && !byId.has(m[2])) { seen.add(m[1]); warnings.push(`branch ${m[1]} names todo ${m[2]}, which has no todo file in this checkout (commit the todo on ${config.mainBranch} first, or the board cannot show the claim)`); }
  }
} catch { /* not a git repository: no branches to check */ }

// A todo changes folder when its state changes, which breaks every relative link to it. Resolve each link to a todo file
// by the todo's id, and point it at the file's current folder. Supported forms: inline links (`[t](x.md#a)`, with an
// optional `<...>` or a title in double or single quotes) and reference definitions (`[r]: x.md`). Not handled: HTML
// anchors, white space inside the parentheses, an anchor that contains `)`, fences inside block quotes or list items, and
// links in inline code. A link outside docs/todos counts as a todo link only when it resolves into docs/todos or names a
// todos folder, so a link like `../ready/T2a-x.md` from docs/plans is not checked. Links inside fenced code blocks are
// left alone.
const INLINE_LINK = /(\]\(<?)([^)\s#<>"']+\.md)(#[^)\s<>"']*)?(>?(?:\s+(?:"[^"]*"|'[^']*'))?\))/g;
const REFERENCE_LINK = /^(\s*\[[^\]]+\]:\s*<?)(\S+?\.md)(#[^\s>]*)?(>?(?:\s.*)?)$/;
const FENCE_OPEN = /^\s*(`{3,}|~{3,})/;
const FENCE_CLOSE = /^\s*(`{3,}|~{3,})\s*$/;
const SKIPPED_DIRS = new Set([".git", "node_modules", "dist", "build", ".venv"]);

function markdownFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return SKIPPED_DIRS.has(entry.name) ? [] : markdownFiles(join(dir, entry.name));
    return entry.isFile() && entry.name.endsWith(".md") ? [join(dir, entry.name)] : [];
  });
}

const posix = (path) => path.split(sep).join("/");
let linksFixed = 0;
const changedFiles = new Map(); // file -> number of links rewritten (or to rewrite, in a dry run)

// Inside docs/todos every link to a file named like a todo is a todo link, even one that resolves to the wrong folder.
// Elsewhere the link must resolve into docs/todos or name a todo folder, so a design doc called D2a-... is left alone.
function isTodoLink(file, target) {
  if (!TODO_FILE.test(basename(target))) return false;
  return file.startsWith(todosDir + sep) || resolve(dirname(file), target).startsWith(todosDir + sep) || /(^|\/)todos?\//.test(target);
}

function retarget(file, target) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || !isTodoLink(file, target)) return target;
  const where = posix(relative(root, file));
  const id = basename(target).match(TODO_FILE)[1];
  const row = byId.get(id);
  if (!row) {
    problems.push(`${where}: the link ${target} names todo ${id}, which has no todo file`);
    return target;
  }
  const wanted = posix(relative(dirname(file), join(todosDir, row.file)));
  if (wanted === target.replace(/^\.\//, "")) return target;
  linksFixed += 1;
  changedFiles.set(file, (changedFiles.get(file) || 0) + 1);
  if (CHECK) problems.push(`${where}: the link ${target} should be ${wanted}: run node scripts/build-todo-index.mjs`);
  return wanted;
}

const rootMarkdown = readdirSync(root, { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith(".md")).map((e) => join(root, e.name));
for (const file of [...markdownFiles(join(root, "docs")), ...rootMarkdown]) {
  const text = readFileSync(file, "utf8");
  let fence = null;
  const updated = text
    .split("\n")
    .map((line) => {
      if (fence) {
        const close = line.match(FENCE_CLOSE)?.[1];
        if (close && close[0] === fence[0] && close.length >= fence.length) fence = null;
        return line;
      }
      const open = line.match(FENCE_OPEN)?.[1];
      if (open) {
        fence = open;
        return line;
      }
      const inline = line.replace(INLINE_LINK, (whole, start, target, anchor = "", end) => {
        const next = retarget(file, target);
        return next === target ? whole : `${start}${next}${anchor}${end}`;
      });
      return inline.replace(REFERENCE_LINK, (whole, start, target, anchor = "", end) => {
        const next = retarget(file, target);
        return next === target ? whole : `${start}${next}${anchor}${end}`;
      });
    })
    .join("\n");
  if (WRITE && updated !== text) writeFileSync(file, updated);
}

rows.sort((a, b) => idTools.compare(a.id, b.id));
const done = new Set(rows.filter((r) => r.status === "done").map((r) => r.id));
for (const r of rows) r.startable = r.status === "ready" && r.deps.every((d) => done.has(d));

// One group for each track of the config, in its order, then one for every other prefix that the todos use.
const prefixes = [...config.tracks.map((t) => t.prefix), ...[...new Set(rows.map((r) => idTools.trackOf(r.id)))].filter((p) => !config.tracks.some((t) => t.prefix === p)).sort()];
const groups = prefixes.map((p) => [p, `${idTools.trackLabel(p)} (${p})`]);

const START = "<!-- todo-index:start -->";
const END = "<!-- todo-index:end -->";
let block = `${START}
<!-- Generated by \`node scripts/build-todo-index.mjs\` from the files in this folder. Do not edit between the markers. -->

${rows.length} todos: ${rows.filter((r) => r.status === "ready").length} ready, ${rows.filter((r) => r.status === "ongoing").length} ongoing, ${done.size} done. Startable now: ${rows.filter((r) => r.startable).map((r) => r.id).join(", ") || "none"}.

`;
for (const [prefix, heading] of groups) {
  const own = rows.filter((x) => idTools.trackOf(x.id) === prefix);
  if (!own.length) continue;
  block += `## ${heading}\n\n| ID | Title | Depends on | Size | State | Startable |\n|---|---|---|---|---|---|\n`;
  for (const r of own) {
    const title = r.title.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\|/g, "\\|");
    block += `| [${r.id}](${r.file}) | ${title} | ${r.deps.join(", ") || "none"} | ${r.size} | ${r.status} | ${r.startable ? "yes" : "no"} |\n`;
  }
  block += "\n";
}
block += END;

const DEFAULT_HEADER = `# Todo index

A todo is one file in \`ready/\`, \`ongoing/\` or \`done/\`. The folder is its state, and "Startable" means that every todo it depends on is in \`done/\`. New todos start from [TEMPLATE.md](TEMPLATE.md).

`;
const readmePath = join(todosDir, "README.md");
const current = existsSync(readmePath) ? readFileSync(readmePath, "utf8") : null;
const startAt = current === null ? -1 : current.indexOf(START);
const endAt = current === null ? -1 : current.indexOf(END);
let next;
if (current === null) next = `${DEFAULT_HEADER}${block}\n`;
else if (startAt >= 0 && endAt > startAt) next = current.slice(0, startAt) + block + current.slice(endAt + END.length);
else next = `${current.replace(/\s*$/, "\n")}\n${block}\n`;

if (CHECK) {
  if (current === null) problems.push("docs/todos/README.md is missing: run node scripts/build-todo-index.mjs");
  else if (startAt < 0 || endAt < startAt) problems.push(`docs/todos/README.md has no ${START} ... ${END} block: run node scripts/build-todo-index.mjs`);
  else if (next !== current) problems.push("docs/todos/README.md is out of date: run node scripts/build-todo-index.mjs");
} else if (WRITE && next !== current) {
  writeFileSync(readmePath, next);
  changedFiles.set(readmePath, changedFiles.get(readmePath) || 0);
}

if (warnings.length) console.error(warnings.map((w) => "WARNING: " + w).join("\n"));

if (problems.length) {
  console.error(problems.map((p) => "PROBLEM: " + p).join("\n"));
  console.error(`${problems.length} problem(s) in ${rows.length} todos`);
  process.exit(1);
}
const names = [...changedFiles.keys()].map((f) => posix(relative(root, f)));
if (DRY) {
  console.log(`${rows.length} todos, no problems. Dry run: ${names.length} file(s) would change${names.length ? ":" : "."}`);
  for (const [f, n] of changedFiles) console.log(`  ${posix(relative(root, f))}${n ? ` (${n} link(s))` : ""}`);
  if (next !== current && !changedFiles.has(readmePath)) console.log("  docs/todos/README.md (index block)");
} else {
  console.log(`${rows.length} todos, no problems${WRITE ? `, ${names.length} file(s) changed${linksFixed ? ` (${linksFixed} todo link(s) rewritten)` : ""}` : ""}`);
}
