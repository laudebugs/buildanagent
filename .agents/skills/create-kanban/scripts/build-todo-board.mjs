// Builds docs/todos/board.html: a self-contained todo board (one HTML file; it needs no network).
// It reads the todo files on this checkout (normally the main branch) and overlays the todos that have been claimed on
// branches named <claimBranchPrefix><ID>-<slug>, so work in progress shows. It also reads the first-parent history of the
// main branch (read-only git) for the time slider. Every project setting comes from docs/todos/board.config.json.
// Usage: node scripts/build-todo-board.mjs [--out docs/todos/board.html] [--live]
//   --live  also writes a small sidecar file next to the page (board.live.js) and makes the page poll it, so the page reloads
//           itself after each rebuild. The watch script (scripts/watch-todo-board.mjs) uses it.
// The page has three tabs, and a detail panel for every todo:
//   Questions for you (#questions): the owner's open decisions with answer boxes, and the answered ones.
//   Todo board (#board): cards in five columns by state, with filters by track and a search box.
//   Relationships (#graph): the dependency graph as inline SVG, with a text table as the alternative.
//     The columns are the dependency depth (the longest path from the roots) and are computed here, at build time,
//     by layoutGraph(). The page runs the same function again when a filter changes which todos show.
//   Time slider (above the Todo board and Relationships tabs): one step for each commit of main that changed the board
//     (the todos and their folders, a title, a size, a Depends on cell, or the number of open and answered decisions);
//     commits that changed nothing the board shows are skipped. The last step is always "Now": today's board with the claims
//     on branches. The page has a slider (arrow keys, Home, End), Back and Forward, Play with three speeds that stops at
//     Now, a strip that draws the done count over time (click or drag to jump) and Back to now. A past step shows the header,
//     the board, the graph and the detail panel as they were; the Questions tab stays live and carries a note.
//     How a past step is built: build time reads `git grep` over docs/todos/{ready,ongoing,done} at each commit (the table
//     cells and the title line of every file, parsed by the same parseTodo) and one `git cat-file --batch` for the decisions
//     file. Claims on branches are not visible in old commits, so a todo is in progress only when its file is in ongoing/;
//     TODAY's owner list (board-notes.json) decides which todos wait on the owner, at every step. The history is encoded
//     compactly: a table of every id, one letter per id and step for its state, and a title, size or dependency list only
//     where it changed. If the history cannot be read (no commits yet, no main branch, a shallow clone) the control is hidden and the
//     warnings banner says why.
//     The graph keeps boxes in place while the slider moves: the column of a todo is its depth over today's dependencies,
//     the same at every step (stableColumns), and at a past step the graph shows done todos too (until you press Hide done
//     todos), so every todo that ever existed is laid out once and the ones that do not exist at a step are only hidden.
//     With Hide done todos on, as at Now, the layout closes up around the todos on screen, as it always did.
//     The step is part of the hash and replaces the current history entry, so stepping does not fill the history:
//       #board&t=abc1234  #graph&t=abc1234  #questions&t=abc1234  #todo=T5a&t=abc1234  #t=abc1234 (keeps the tab)
//     t is the short commit id shown in the label (any 4 to 7 leading characters), or "now". No t means Now. A t that matches
//     no step, or that two steps start with, shows Now with a note (under the time control, and on the Questions tab). Every older hash (#board, #graph, #questions, #todo=ID) works as before. Nothing is
//     written to localStorage for the step.
//   Detail panel (#todo=ID, on top of the current tab): the todo's state, claimant, needs and unlocks, the decisions
//     that name it, and the Markdown of its sections, rendered in the page by a small renderer that escapes first.
//     The sections are embedded once as JSON. A link to another todo file opens that todo's panel.
// Optional inputs:
//   docs/todos/owner-decisions.json (tracked): the decisions only the owner can make, shown with answer boxes.
//     { "decisions": [ { "id", "status": "open"|"answered", "question", "why", "options": [], "recommendation",
//                       "asked", "askedBy", "affects": [todo id], "answer", "answeredOn" } ] }
//     An id may use letters, digits, dot, underscore and hyphen, and must be unique.
//   docs/todos/board-notes.json (gitignored): { "managerNotes": [text], "ownerTodos": [todo id] }
// Every problem that makes the board less complete is shown in a banner on the page, not only on the console.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { escapeRegExp, isTodoFile, loadConfig, STATES, todoTools } from "./lib/todos.mjs";
import { buildTheme } from "./lib/theme.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const todosDir = join(root, "docs/todos");
const warnings = [];
const { config: CFG, problems: configProblems } = loadConfig(root);
warnings.push(...configProblems);
const { ids: idTools, parseTodo } = todoTools(CFG);
const MAIN = CFG.mainBranch;
const USAGE = "Usage: node scripts/build-todo-board.mjs [--out docs/todos/board.html] [--live]";
const argv = process.argv.slice(2);
const live = argv.includes("--live");
const outArg = argv.indexOf("--out");
if (argv.some((a, i) => a !== "--live" && a !== "--out" && argv[i - 1] !== "--out") || (outArg >= 0 && !argv[outArg + 1])) {
  console.error(USAGE);
  process.exit(2);
}
const out = resolve(root, outArg >= 0 ? argv[outArg + 1] : "docs/todos/board.html");
{ // the page and its sidecar are written inside the project only
  const rel = relative(root, out);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) { console.error(`--out must name a file inside the project (${root}), but it is ${out}.\n${USAGE}`); process.exit(2); }
  // An .html name keeps --out from replacing a project file such as AGENTS.md or package.json.
  if (!out.endsWith(".html")) { console.error(`--out must name an .html file, but it is ${out}.\n${USAGE}`); process.exit(2); }
}
const who = (c) => c.replace(/\[.*?\]/, "").trim(); // "Name[session id]" -> "Name"

// Read-only git. Returns the trimmed output, or null when the command fails.
const git = (args, cwd = root) => {
  try { return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
  catch { return null; }
};

// ---- read the todo files ------------------------------------------------------------------
// scripts/lib/todos.mjs reads the table (id, title, size, dependencies, claimant). The board adds the plan cell and the
// sections that the detail panel shows. Its `state` is the folder; the board's own `state` (a column) is set further down.
const tableCell = (text, name) => (text.match(new RegExp(`^\\|\\s*${name}\\s*\\|\\s*(.*?)\\s*\\|\\s*$`, "m")) || [, ""])[1];
const SECTION = /^(Goal|Context|Scope|Tasks|Acceptance criteria|Tests|Docs to update|Risks(?: and open questions)?|Outcome|Deviations and follow-ups)( \(|$)/;
function sectionsOf(text) { // [[heading, markdown]], without the Definition of done, which is the same checklist in every todo
  const out = [];
  for (const part of text.replace(/<!--[\s\S]*?-->/g, "").split(/^## +/m).slice(1)) {
    const nl = part.indexOf("\n");
    const head = (nl < 0 ? part : part.slice(0, nl)).trim();
    if (SECTION.test(head)) out.push([head, (nl < 0 ? "" : part.slice(nl + 1)).trim()]);
  }
  return out;
}
const todos = new Map();
for (const folder of STATES) {
  const dir = join(todosDir, folder);
  if (!existsSync(dir)) continue;
  for (const f of readdirSync(dir).filter(isTodoFile).sort()) {
    const text = readFileSync(join(dir, f), "utf8");
    const t = parseTodo(text, folder, f);
    if (!t.id) { warnings.push(`${folder}/${f} has no ID in its table, so the board skips it.`); continue; }
    if (!idTools.ID_ONLY.test(t.id)) { warnings.push(`${folder}/${f}: the ID ${t.id} does not match idPattern in board.config.json, so the board skips it.`); continue; }
    if (t.depsProblem) warnings.push(`${folder}/${f}: ${t.depsProblem}.`);
    if (todos.has(t.id)) warnings.push(`The ID ${t.id} is used by ${todos.get(t.id).file} and by ${t.file}, so the board shows only the second.`);
    if (t.tableStatus !== folder) warnings.push(`${folder}/${f}: its Status says "${t.tableStatus}" but the file is in ${folder}/. The folder decides.`);
    t.folder = folder;
    t.fileFolder = folder; // `folder` changes to ongoing when a branch claims the todo; `fileFolder` keeps where the file is
    t.plan = tableCell(text, "Plan");
    t.sections = sectionsOf(text);
    todos.set(t.id, t);
  }
}
if (!todos.size) warnings.push("No todo files were found under docs/todos, so the board is empty.");

// ---- the repository -------------------------------------------------------------------------------------------------
// Every git command runs in this checkout. Branches and history are shared by all the worktrees of a repository, so the same
// commands work in a plain clone, in a worktree of a bare repository, and in a worktree beside a normal checkout.
const insideGit = git(["rev-parse", "--git-dir"]) !== null;
const atTop = insideGit && git(["rev-parse", "--show-prefix"]) === "";
if (!insideGit) warnings.push("This folder is not a git repository, so claims on branches are missing.");
else if (!atTop) warnings.push("The project folder is not the top of its git repository, which the board does not support, so claims on branches are missing.");
const usable = insideGit && atTop;
const verify = (ref) => usable && git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]) !== null;
const mainRef = [`refs/heads/${MAIN}`, `refs/remotes/origin/${MAIN}`].find(verify) || null; // the local branch, else its remote copy

// ---- overlay branch claims ---------------------------------------------------------------------------------
// A branch <claimBranchPrefix><ID>-<slug>, local or remote-tracking, claims todo <ID> when the todo file on that branch is in
// ongoing/ (a claim) or done/ (finished, awaiting merge).
const claims = new Map(); // todo id -> [{ branch, ref, date, unix, subject, claimedBy, folder }]
if (usable) {
  const listed = git(["for-each-ref", "--format=%(refname)\t%(committerdate:iso8601)\t%(committerdate:unix)\t%(subject)", "refs/heads/", "refs/remotes/"]);
  if (listed === null) warnings.push("The branches could not be listed, so claims are missing.");
  const claimRe = new RegExp(`^(?:refs/heads/|refs/remotes/[^/]+/)(${escapeRegExp(CFG.claimBranchPrefix)}(${CFG.idPattern})-.*)$`);
  const newest = new Map(); // a branch that exists locally and on a remote counts once, with the newer tip
  for (const line of (listed || "").split("\n").filter(Boolean)) {
    const [ref, date, unix, ...rest] = line.split("\t");
    const m = ref.match(claimRe);
    if (!m) continue;
    const seen = newest.get(m[1]);
    if (!seen || Number(unix) > seen.unix) newest.set(m[1], { name: m[1], id: m[2], ref, date, unix: Number(unix), subject: rest.join(" ") });
  }
  for (const b of newest.values()) {
    if (!todos.has(b.id)) { warnings.push(`Branch ${b.name} names ${b.id}, but this checkout has no todo file for ${b.id}, so the claim is not shown. Commit the todo on ${MAIN} first.`); continue; }
    const tree = git(["ls-tree", "-r", "--name-only", b.ref, "docs/todos/"]);
    if (tree === null) { warnings.push(`Branch ${b.name} could not be read, so its claim is missing.`); continue; }
    const path = tree.split("\n").find((p) => new RegExp(`^docs/todos/(ongoing|done)/${escapeRegExp(b.id)}-`).test(p));
    if (!path) continue;
    const text = git(["show", `${b.ref}:${path}`]);
    if (text === null) { warnings.push(`The todo file on branch ${b.name} could not be read, so its claim is missing.`); continue; }
    const [, , folder, fileName] = path.split("/");
    const t = parseTodo(text, folder, fileName);
    if (!claims.has(b.id)) claims.set(b.id, []);
    claims.get(b.id).push({ branch: b.name, ref: b.ref, date: b.date, unix: b.unix, subject: b.subject, claimedBy: t.claimedBy, folder });
  }
}
let applied = 0;
for (const [id, list] of claims) {
  const t = todos.get(id);
  if (!t) continue; // already reported above
  if (t.folder === "done") continue; // merged already
  applied += list.length;
  const claimants = [...new Set(list.map((b) => b.claimedBy).filter(Boolean))];
  const names = [...new Map(claimants.map((c) => [who(c).toLowerCase(), who(c)])).values()]; // one entry per person, so a resumed session is not a double claim
  const newest = [...list].sort((a, b) => b.unix - a.unix)[0];
  t.branch = newest.branch; t.branchRef = newest.ref; t.lastCommit = newest.subject; t.lastDate = newest.date;
  if (t.folder === "ready") { t.folder = "ongoing"; t.onBranch = true; }
  if (claimants.length) { t.claimedBy = claimants[0]; t.claimants = names; }
  if (names.length > 1) t.claimedTwice = names.join(" and ");
  if (!claimants.length && list.every((b) => b.folder === "done")) t.awaitingMerge = true;
}
// When a claim began: the commit that added the file to ongoing/ on the main branch, or else the first commit of the claiming branch.
for (const t of todos.values()) {
  t.since = "";
  if (!usable || !t.claimedBy || t.folder === "done") continue;
  const added = t.fileFolder === "ongoing" ? git(["log", "-1", "--diff-filter=A", "--format=%cs", mainRef || "HEAD", "--", `docs/todos/${t.file}`]) : null;
  const first = !added && t.branchRef && mainRef ? git(["log", "--reverse", "--format=%cs", `${mainRef}..${t.branchRef}`]) : null;
  t.since = added || (first || "").split("\n")[0] || "";
}

// ---- notes ------------------------------------------------------------------------------------------------------
const DEFAULT_OWNER_TODOS = []; // the todos that wait on the owner are listed in board-notes.json
const strings = (x, label) => {
  if (x === undefined) return [];
  if (!Array.isArray(x)) { warnings.push(`docs/todos/board-notes.json: ${label} must be a list, so it is ignored.`); return []; }
  const ok = x.filter((v) => typeof v === "string");
  if (ok.length !== x.length) warnings.push(`docs/todos/board-notes.json: ${label} holds entries that are not text, and they are ignored.`);
  return ok;
};
let notes = { managerNotes: [], ownerTodos: DEFAULT_OWNER_TODOS };
const notesPath = join(todosDir, "board-notes.json");
if (existsSync(notesPath)) {
  try {
    const raw = JSON.parse(readFileSync(notesPath, "utf8"));
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new TypeError("the file must hold one object");
    let ownerTodos = DEFAULT_OWNER_TODOS;
    if (raw.ownerTodos !== undefined) {
      if (Array.isArray(raw.ownerTodos)) ownerTodos = strings(raw.ownerTodos, "ownerTodos");
      else warnings.push("docs/todos/board-notes.json: ownerTodos must be a list of todo ids, so the default list is used.");
    }

    notes = { managerNotes: strings(raw.managerNotes, "managerNotes"), ownerTodos };
  } catch (e) {
    const kind = e instanceof SyntaxError ? "is not valid JSON" : "could not be read";
    warnings.push(`docs/todos/board-notes.json ${kind} (${e.message}), so the owner's questions and the notes are missing.`);
  }
}

// ---- decisions for the owner -----------------------------------------------------------------------------------------
const decisionsPath = join(todosDir, "owner-decisions.json");
let decisions = null; // null: the decisions file is missing or unreadable
const DECISION_ID = /^[A-Za-z0-9._-]+$/;
if (!CFG.ownerDecisions) {
  decisions = []; // owner decisions are switched off in board.config.json: no tab, no file needed
} else if (!existsSync(decisionsPath)) {
  warnings.push("docs/todos/owner-decisions.json was not found, so the open decisions are missing. Create it from templates/owner-decisions.example.json, or set ownerDecisions to false in board.config.json.");
} else {
  try {
    const raw = JSON.parse(readFileSync(decisionsPath, "utf8"));
    if (!raw || !Array.isArray(raw.decisions)) throw new TypeError("the file needs a decisions list");
    const text = (v) => (typeof v === "string" ? v : "");
    const texts = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
    const seen = new Set();
    decisions = [];
    raw.decisions.forEach((d, i) => {
      const where = `docs/todos/owner-decisions.json, entry ${i + 1}${d && typeof d.id === "string" ? ` (${d.id})` : ""}`;
      if (!d || typeof d !== "object" || typeof d.id !== "string" || typeof d.question !== "string") { warnings.push(`${where}: skipped, it needs an id and a question.`); return; }
      if (!DECISION_ID.test(d.id)) { warnings.push(`${where}: skipped, an id may use only letters, digits, dot, underscore and hyphen.`); return; }
      if (seen.has(d.id)) { warnings.push(`${where}: skipped, the id is used twice.`); return; }
      seen.add(d.id);
      if (d.status !== "open" && d.status !== "answered") warnings.push(`${where}: the status is not "open" or "answered", so it is shown as open.`);
      for (const f of ["askedBy", "why", "recommendation", "answer", "answeredOn"]) if (d[f] !== undefined && typeof d[f] !== "string") warnings.push(`${where}: "${f}" is not text, so it is ignored.`);
      for (const f of ["options", "affects"]) if (d[f] !== undefined && !(Array.isArray(d[f]) && d[f].every((x) => typeof x === "string"))) warnings.push(`${where}: "${f}" is not a list of text, so the wrong entries are ignored.`);
      if (d.status === "answered" && !text(d.answer)) warnings.push(`${where}: it is answered but has no answer.`);
      decisions.push({ id: d.id, status: d.status === "answered" ? "answered" : "open", askedBy: text(d.askedBy), affects: texts(d.affects), question: d.question, why: text(d.why), options: texts(d.options), recommendation: text(d.recommendation), answer: text(d.answer), answeredOn: text(d.answeredOn) });
    });
  } catch (e) {
    warnings.push(`docs/todos/owner-decisions.json ${e instanceof SyntaxError ? "is not valid JSON" : "could not be read"} (${e.message}), so the decisions are missing.`);
  }
}
for (const d of decisions || []) for (const a of d.affects) if (!todos.has(a)) warnings.push(`Decision ${d.id} affects ${a}, which has no todo file.`);
const openDecisions = (decisions || []).filter((d) => d.status === "open");
const answeredDecisions = (decisions || []).filter((d) => d.status === "answered");

// ---- states ------------------------------------------------------------------------------------------------------
const OWNER = new Set(notes.ownerTodos);
// The one rule for a todo's column, used for today's board and for every snapshot of the history. waitingOn: the dependencies that are not done.
function stateOf(t, waitingOn) {
  if (t.folder === "done") return "done";
  const waitsForOwner = OWNER.has(t.id);
  if (t.folder === "ongoing") return waitsForOwner && !t.claimedBy ? "owner" : "doing"; // written and waiting for a person to send
  if (waitingOn.length > 0) return "waiting";
  return waitsForOwner ? "owner" : "ready";
}
const doneIds = new Set([...todos.values()].filter((t) => t.folder === "done").map((t) => t.id));
for (const t of todos.values()) {
  t.waitingOn = t.deps.filter((d) => !doneIds.has(d));
  t.track = idTools.trackOf(t.id);
  t.state = stateOf(t, t.waitingOn);
}
const idOrder = idTools.compare;
const list = [...todos.values()].sort((a, b) => idOrder(a.id, b.id));
const count = (s) => list.filter((t) => t.state === s).length;

// ---- the graph of dependencies ----------------------------------------------------------------------------------
// needs: the todos a todo depends on that have a file. A dependency without a file keeps the todo waiting, and is reported.
for (const t of list) {
  t.needs = t.deps.filter((d) => todos.has(d));
  const missing = t.deps.filter((d) => !todos.has(d));
  if (missing.length && t.state !== "done") warnings.push(`${t.id} depends on ${missing.join(", ")}, which has no todo file, so ${t.id} shows as waiting and the graph leaves the link out.`);
}
{ // a loop in the dependencies would make "depth" meaningless, so name it
  const seen = new Set(), path = [];
  const visit = (id) => {
    if (path.includes(id)) { warnings.push(`The dependencies form a loop (${[...path.slice(path.indexOf(id)), id].join(" -> ")}), so the graph breaks it there.`); return; }
    if (seen.has(id)) return;
    seen.add(id); path.push(id);
    for (const d of todos.get(id).needs) visit(d);
    path.pop();
  };
  for (const t of list) visit(t.id);
}
// The longest chain of todos that are not done: each todo on it needs the one before it.
const chain = (() => {
  const len = new Map(), via = new Map(), busy = new Set();
  const walk = (id) => {
    if (len.has(id)) return len.get(id);
    if (busy.has(id)) return 0;
    busy.add(id);
    let best = 0, from = null;
    for (const d of todos.get(id).needs) {
      if (todos.get(d).state === "done") continue;
      const l = walk(d);
      if (l > best) { best = l; from = d; }
    }
    busy.delete(id); len.set(id, best + 1); via.set(id, from);
    return best + 1;
  };
  let end = null;
  for (const t of list) if (t.state !== "done" && (end === null || walk(t.id) > walk(end))) end = t.id;
  const ids = [];
  for (let id = end; id; id = via.get(id)) ids.unshift(id);
  return ids;
})();

// Sizes of the boxes. The same numbers drive layoutGraph() here and in the page.
const GEOM = { nw: 176, nh: 56, sw: 70, sh: 36, px: 56, gy: 12, tg: 10, m: 16 };

// Shared by the build and the page: the page runs these functions again when a filter changes (see the header comment).
// They must stay free of anything outside their own body.
// Which todos show for a filter. items: [{ id, tr, st }] in display order; needs: { id: [ids this todo needs] };
// f: { track, state, hideDone }. A done todo that a shown todo needs stays as a small node when done todos are hidden.
function pickVisible(items, needs, f) {
  const hide = f.hideDone && f.state !== "done";
  const by = Object.create(null), show = Object.create(null), small = Object.create(null); // no prototype: an id may read "constructor"
  for (const n of items) by[n.id] = n;
  for (const n of items) {
    if (f.track !== "all" && n.tr !== f.track) continue;
    if (f.state !== "all" && n.st !== f.state) continue;
    if (hide && n.st === "done") continue;
    show[n.id] = 1;
  }
  if (hide) for (const n of items) if (show[n.id]) for (const a of needs[n.id] || []) if (by[a] && by[a].st === "done") small[a] = 1;
  return { show, small };
}
// Columns by dependency depth (the longest path from the roots, small nodes aside), each column stacked in the order given.
// nodes: [{ id, tr, sm }]; edges: [[needed id, needing id]]. Returns { pos: { id: [x, y, w, h] }, w, h }.
// fixed (optional): a Map of id to column, which replaces the depth that this call would compute (see stableColumns).
function layoutGraph(nodes, edges, g, fixed) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const needs = new Map(), users = new Map();
  for (const [a, b] of edges) {
    if (!byId.has(a) || !byId.has(b)) continue;
    if (!needs.has(b)) needs.set(b, []);
    if (!users.has(a)) users.set(a, []);
    needs.get(b).push(a); users.get(a).push(b);
  }
  const depth = new Map(), busy = new Set();
  const walk = (id) => {
    if (depth.has(id)) return depth.get(id);
    if (busy.has(id)) return 0; // a loop in the data: stop here
    busy.add(id);
    let d = 0;
    for (const a of needs.get(id) || []) if (!byId.get(a).sm) d = Math.max(d, walk(a) + 1);
    busy.delete(id); depth.set(id, d);
    return d;
  };
  const col = new Map();
  for (const n of nodes) if (!n.sm) col.set(n.id, fixed && fixed.has(n.id) ? fixed.get(n.id) : walk(n.id));
  let low = 0;
  for (const n of nodes) {
    if (!n.sm) continue;
    const cs = (users.get(n.id) || []).filter((b) => col.has(b)).map((b) => col.get(b));
    const c = cs.length ? Math.min(...cs) - 1 : 0; // a small node sits one column before the first todo that needs it
    col.set(n.id, c); low = Math.min(low, c);
  }
  const used = [...new Set([...col.values()].map((c) => c - low))].sort((a, b) => a - b); // empty columns drop out
  const slot = new Map(used.map((c, i) => [c, i]));
  const ys = used.map(() => g.m), last = used.map(() => null), pos = Object.create(null);
  for (const n of nodes) {
    const i = slot.get(col.get(n.id) - low);
    const w = n.sm ? g.sw : g.nw, h = n.sm ? g.sh : g.nh;
    if (last[i] && last[i].tr !== n.tr) ys[i] += g.tg; // a little air between tracks
    pos[n.id] = [g.m + i * (g.nw + g.px) + (g.nw - w), ys[i], w, h]; // right-aligned, so the arrows into a column stay short
    ys[i] += h + g.gy; last[i] = n;
  }
  const n = used.length;
  return { pos, w: 2 * g.m + (n ? n * g.nw + (n - 1) * g.px : 0), h: 2 * g.m + (n ? Math.max(...ys) - g.gy - g.m : 0) };
}
// The column of every todo for the whole time slider: its depth over the dependencies of every step together, so a todo stays in
// its column when the slider moves, and only the rows close up. pairs: [[needed id, needing id]]; today: the Set of ids that
// exist today. A todo that no longer exists would only stretch the chains, so it is left out of the depth and is placed one column
// before the first todo that needed it. Returns a Map of id to column.
function stableColumns(ids, pairs, today) {
  const needs = new Map(), before = new Map(), after = new Map(), col = new Map(), busy = new Set();
  const add = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  for (const [a, b] of pairs) {
    if (today.has(a) && today.has(b)) add(needs, b, a);
    else if (today.has(b)) add(before, a, b); // a is gone and b needed it
    else if (today.has(a)) add(after, b, a); // b is gone and needed a
  }
  const walk = (id) => {
    if (col.has(id)) return col.get(id);
    if (busy.has(id)) return 0; // a loop in the data: stop here
    busy.add(id);
    let d = 0;
    for (const a of needs.get(id) || []) d = Math.max(d, walk(a) + 1);
    busy.delete(id); col.set(id, d);
    return d;
  };
  for (const id of ids) if (today.has(id)) walk(id);
  for (const id of ids) {
    if (today.has(id)) continue;
    const us = (before.get(id) || []).map((u) => col.get(u)), as = (after.get(id) || []).map((u) => col.get(u));
    col.set(id, us.length ? Math.max(0, Math.min(...us) - 1) : as.length ? Math.max(...as) + 1 : 0);
  }
  return col;
}
// Greedy word wrap for the text in a graph box: at most `lines` lines of `width` characters, the last one ending in an ellipsis when it is too long.
function wrap(text, width, lines) {
  const out = [];
  let line = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${w}` : w;
    if (out.length === lines - 1 || next.length <= width || !line) line = next;
    else { out.push(line); line = w; }
  }
  if (line) out.push(line);
  const l = out.length - 1;
  if (out[l] && out[l].length > width) out[l] = out[l].slice(0, width - 1).trimEnd() + "…";
  return out;
}
// A smooth path from the right edge of a to the left edge of b; a and b are [x, y, w, h].
function edgePath(a, b) {
  const x1 = a[0] + a[2], y1 = a[1] + a[3] / 2, x2 = b[0], y2 = b[1] + b[3] / 2, k = Math.max(28, (x2 - x1) / 2);
  return `M${x1} ${y1}C${x1 + k} ${y1} ${x2 - k} ${y2} ${x2} ${y2}`;
}

// ---- main history -----------------------------------------------------------------------------------------------
const here = (usable && git(["rev-parse", "--abbrev-ref", "HEAD"])) || "unknown";
// Full ids, cut to 7 characters for display: `--short` picks its length from the size of each repository.
const hereFull = usable ? git(["rev-parse", "HEAD"]) : null;
const mainFull = mainRef ? git(["rev-parse", mainRef]) : null;
const hereSha = hereFull ? hereFull.slice(0, 7) : "unknown";
const mainSha = mainFull ? mainFull.slice(0, 7) : hereSha;
const LOG = ["log", "-8", "--abbrev=7", "--format=%h\t%cs\t%s"];
const history = ((usable && hereFull ? git(mainRef ? [...LOG, mainRef] : LOG) : "") || "")
  .split("\n").filter(Boolean).map((l) => l.split("\t"));
if (usable && hereFull && !mainRef) {
  warnings.push(`The branch ${MAIN} was not found, so the board shows this checkout (${here}, ${hereSha}) in its place. If your main branch has another name, set mainBranch in docs/todos/board.config.json.`);
} else if (usable && hereFull && here === "HEAD") {
  warnings.push(`The todo files come from a detached checkout (${hereSha}), not from ${MAIN} (${mainSha}). Run the script in the ${MAIN} checkout for the real state.`);
} else if (usable && hereFull && here !== MAIN) {
  warnings.push(`The todo files come from branch ${here} (${hereSha}), not from ${MAIN} (${mainSha}). Run the script in the ${MAIN} checkout for the real state.`);
}

// ---- the history of main, for the time slider --------------------------------------------------------------------------
// One snapshot for each commit on the first-parent history of main that changed what the board shows: the set of todos and
// their folders, a todo's title, size or "Depends on" cell, or the number of open and answered decisions. One read-only git
// process per commit: `git grep` over the three todo folders (it returns the table cells and the title line of every
// file, which is all the board needs, and the same reader parses them). The decisions file of every commit comes from one
// `git cat-file --batch` process.
// Claims on branches are not visible in old commits, so a todo is in progress there only when its file is in ongoing/.
// Today's owner list decides which todos wait on the owner, in every snapshot.
const gitRaw = (args, cwd = root) => { // like git(), but keeps the exit status, because `git grep` exits 1 when nothing matches
  try { return { code: 0, out: execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 }) }; }
  catch (e) { return { code: typeof e.status === "number" ? e.status : -1, out: "" }; }
};
function readBlobs(names) { // the text of each "<sha>:<path>", or null where it is missing, from one process
  let buf;
  try { buf = execFileSync("git", ["cat-file", "--batch"], { cwd: root, input: names.join("\n") + "\n", stdio: ["pipe", "pipe", "ignore"], maxBuffer: 1 << 28 }); }
  catch { return names.map(() => null); }
  const out = [];
  let at = 0;
  for (let i = 0; i < names.length; i++) {
    const nl = buf.indexOf(10, at);
    const head = nl < 0 ? [] : buf.toString("utf8", at, nl).split(" ");
    if (head.length === 3 && head[1] === "blob") { const size = Number(head[2]); out.push(buf.toString("utf8", nl + 1, nl + 1 + size)); at = nl + 1 + size + 1; }
    else if (nl >= 0 && head.length >= 2 && (head[head.length - 1] === "missing" || head[head.length - 1] === "ambiguous")) { out.push(null); at = nl + 1; }
    else return names.map(() => null); // an answer that does not parse: trust none of them
  }
  return out;
}
const TABLE_CELLS = "^\\|[[:space:]]*(ID|Depends on|Size|Claimed by)[[:space:]]*\\|";
const TITLE_LINE = "^#[[:space:]]+[^:]+:";
const TODO_PATH = /^docs\/todos\/(ready|ongoing|done)\/([^/]+\.md)$/;
const TODO_TITLE = /^#\s+[^:]+:\s*(.+)$/;
const snapSig = (rows, open, answered) => JSON.stringify([Object.keys(rows).sort().map((id) => [id, rows[id]]), open, answered]);
function readHistory() {
  const none = (why) => { warnings.push(`${why}, so the time slider is hidden.`); return { snaps: [], commits: 0 }; };
  if (!usable) return none(`The history of ${MAIN} could not be read (this folder is not a usable git checkout)`);
  if (!hereFull) return none("The repository has no commits yet");
  if (!mainRef) return none(`The branch ${MAIN} was not found, so its history cannot be read`);
  if (git(["rev-parse", "--is-shallow-repository"]) !== "false") return none("The history of main is incomplete or unreadable (a shallow clone, or git could not tell)");
  const log = gitRaw(["log", "--first-parent", "--reverse", "--format=%H%x09%cI%x09%s", mainRef, "--", "docs/todos/ready", "docs/todos/ongoing", "docs/todos/done", "docs/todos/owner-decisions.json"]);
  if (log.code !== 0) return none("The history of main could not be listed");
  const commits = log.out.split("\n").filter(Boolean).map((l) => { const [sha, at, ...sub] = l.split("\t"); return { sha, at, sub: sub.join(" ") }; });
  const decisionFiles = readBlobs(commits.map((c) => `${c.sha}:docs/todos/owner-decisions.json`));
  const snaps = [];
  let before = "", failed = 0;
  for (const [n, c] of commits.entries()) {
    const g = gitRaw(["grep", "-I", "--no-color", "-E", "-e", TABLE_CELLS, "-e", TITLE_LINE, c.sha, "--", "docs/todos/ready", "docs/todos/ongoing", "docs/todos/done"]);
    if (g.code > 1 || g.code < 0) { failed++; continue; } // 1 means no match: no todo file at that commit
    const files = new Map(); // path -> the lines that the todo reader needs
    for (const line of g.out.split("\n")) {
      if (!line.startsWith(c.sha + ":")) continue;
      const rest = line.slice(c.sha.length + 1), i = rest.indexOf(":");
      const path = rest.slice(0, i), text = rest.slice(i + 1);
      if (!files.has(path)) files.set(path, { cells: [], title: "" });
      const f = files.get(path);
      if (text.startsWith("#")) { if (!f.title && TODO_TITLE.test(text)) f.title = text; } else f.cells.push(text);
    }
    const found = new Map(); // a later folder wins, as on today's board
    for (const folder of STATES) {
      for (const path of [...files.keys()].sort()) {
        const m = TODO_PATH.exec(path);
        if (!m || m[1] !== folder) continue;
        const f = files.get(path);
        const t = parseTodo([f.title, ...f.cells].join("\n"), folder, m[2]);
        if (!t.id) continue;
        t.folder = folder;
        found.set(t.id, t);
      }
    }
    if (!found.size) continue;
    let open = 0, answered = 0;
    if (decisionFiles[n] !== null) {
      try { // counted as the board counts them
        const raw = JSON.parse(decisionFiles[n]);
        for (const d of Array.isArray(raw.decisions) ? raw.decisions : []) if (d && typeof d.id === "string" && typeof d.question === "string") { if (d.status === "answered") answered++; else open++; }
      } catch { /* an unreadable file counts as no decisions at that commit */ }
    }
    const done = new Set([...found.values()].filter((t) => t.folder === "done").map((t) => t.id));
    const rows = Object.create(null); // keyed by todo id, and an id may read "constructor" or "__proto__"
    for (const t of found.values()) rows[t.id] = { state: stateOf(t, t.deps.filter((d) => !done.has(d))), title: t.title, size: t.size, deps: t.deps };
    const sig = snapSig(rows, open, answered);
    if (sig === before) continue; // nothing on the board changed
    before = sig;
    snaps.push({ sha: c.sha.slice(0, 7), at: new Date(c.at).toISOString().slice(0, 16), sub: c.sub, rows, open, answered });
  }
  if (failed) warnings.push(`${failed} of ${commits.length} commits of main could not be read, so the time slider skips them.`);
  return { snaps, commits: commits.length };
}
const histStart = Date.now();
const hist0 = readHistory();
const histMs = Date.now() - histStart;

// The history in a compact form. `ids` is the table of every todo that ever existed, in board order. Each snapshot has one
// letter per id in `st` (d done, p in progress, o waits on the owner, r ready, w waiting, "-" does not exist yet), and carries
// a title (ti), a size (sz) or a dependency list (dp) only when it differs from the last one given for that todo.
// The last snapshot is always "now": today's board with the claims on branches. When the last commit already shows exactly
// today's board, that commit is the "now" step, so the slider has no dead step.
const STATE_CODE = { done: "d", doing: "p", owner: "o", ready: "r", waiting: "w" };
function encodeHistory(h) {
  if (h.snaps.length < 1) return null;
  const nowRows = Object.assign(Object.create(null), Object.fromEntries(list.map((t) => [t.id, { state: t.state, title: t.title, size: t.size, deps: t.deps }])));
  const snaps = [...h.snaps];
  const last = snaps[snaps.length - 1];
  if (snapSig(last.rows, last.open, last.answered) === snapSig(nowRows, openDecisions.length, answeredDecisions.length)) snaps.pop();
  const tip = (mainRef && gitRaw(["log", "-1", "--format=%cI%x09%s", mainRef]).out.trim().split("\t")) || [];
  snaps.push({ sha: mainSha.slice(0, 7), at: tip[0] ? new Date(tip[0]).toISOString().slice(0, 16) : new Date().toISOString().slice(0, 16), sub: tip.slice(1).join(" "), rows: nowRows, open: openDecisions.length, answered: answeredDecisions.length, now: true });
  const ids = [...new Set(snaps.flatMap((s) => Object.keys(s.rows)))].sort(idOrder);
  const known = Object.create(null);
  const out = snaps.map((s) => {
    const o = { s: s.sha, a: s.at, m: s.sub, st: ids.map((id) => (s.rows[id] ? STATE_CODE[s.rows[id].state] : "-")).join(""), o: s.open, n: s.answered };
    if (s.now) o.now = 1;
    for (const [id, r] of Object.entries(s.rows)) {
      const k = known[id] || (known[id] = {});
      const put = (key, field, v) => { if (JSON.stringify(k[field]) !== JSON.stringify(v)) { k[field] = v; (o[key] || (o[key] = Object.create(null)))[id] = v; } };
      put("ti", "title", r.title); put("sz", "size", r.size); put("dp", "deps", r.deps);
    }
    return o;
  });
  const idSet = new Set(ids), pairs = new Set();
  for (const sn of snaps) for (const [id, r] of Object.entries(sn.rows)) for (const d of r.deps) if (idSet.has(d)) pairs.add(d + ">" + id);
  return { ids, snaps: out, pairs: [...pairs].map((p) => p.split(">")) };
}
const histData = encodeHistory(hist0);
const hasHistory = Boolean(histData && histData.snaps.length >= 2); // one step is not a slider

// ---- the theme ------------------------------------------------------------------------------------------------------------
// lib/theme.mjs turns the theme section of the config into CSS variables (colours for one or two modes, fonts, type, radius,
// components), checks the contrast of every pair the page uses, and corrects a pair that fails. Its findings are warnings.
const theme = buildTheme(CFG.theme, { root, outDir: dirname(out) });
warnings.push(...theme.fixes);
for (const n of theme.notes) console.log(`Theme: ${n}.`);
const tokens = theme.css;
const fontLink = theme.link;

// ---- html ----------------------------------------------------------------------------------------------------------
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const usedPrefixes = new Set([...list.map((t) => t.track), ...(hasHistory ? histData.ids.map((id) => idTools.trackOf(id)) : [])]);
const orderedPrefixes = [...CFG.tracks.map((t) => t.prefix), ...[...usedPrefixes].sort()].filter((p, i, all) => all.indexOf(p) === i && usedPrefixes.has(p));
const TRACK = Object.fromEntries(orderedPrefixes.map((p) => [p, idTools.trackLabel(p)])); // track prefix -> label, in board order
const COLS = [
  ["doing", "In progress", "Claimed and being worked on now"],
  ["owner", `Needs ${CFG.ownerLabel}`, "Waits for a decision or an action from you"],
  ["ready", "Ready to start", "Every dependency is done"],
  ["waiting", "Waiting on others", "Blocked by todos that are not done"],
  ["done", "Done", "Merged into main"],
];
const STATE_LABEL = Object.fromEntries(COLS.map(([key, label]) => [key, label]));
const link = (id) => `<a class="chip tchip s-${todos.get(id).state}" href="#todo=${esc(id)}" aria-label="${esc(`${id}: ${todos.get(id).title}, ${STATE_LABEL[todos.get(id).state].toLowerCase()}`)}"><svg class="mk" aria-hidden="true" focusable="false"><use href="#mk-${todos.get(id).state}"/></svg><span class="mono">${esc(id)}</span></a>`;
const card = (t) => {
  const waits = t.waitingOn.length ? `<p class="small muted">Waits on: ${t.waitingOn.map((d) => (todos.has(d) ? link(d) : `<span class="mono">${esc(d)}</span>`)).join(" ")}</p>` : "";
  const chips = [
    t.claimedBy ? `<span class="chip primary">${esc(who(t.claimedBy))}</span>` : "",
    t.claimedTwice ? `<span class="chip attn">claimed twice: ${esc(t.claimedTwice)}</span>` : "",
    t.awaitingMerge ? `<span class="chip ok">finished, awaiting merge</span>` : "",
  ].join("");
  const last = t.lastCommit ? `<p class="small muted">Last commit: ${esc(t.lastCommit)}${t.lastDate ? `, ${esc(t.lastDate.slice(0, 16))}` : ""}</p>` : "";
  return `<details class="todo" data-track="${t.track}" data-text="${esc((t.id + " " + t.title).toLowerCase())}">
  <summary><span class="mono id">${esc(t.id)}</span><a class="ttl" href="#todo=${esc(t.id)}">${esc(t.title)}</a><span class="meta">${chips}<span class="chip">${esc(t.size || "?")}</span></span></summary>
  <div class="body">${waits}${last}<p class="small"><a href="#todo=${esc(t.id)}">Read the details</a> <span class="muted">·</span> <a href="${esc(t.file)}">Open the todo file</a>${t.onBranch ? " (on branch " + esc(t.branch) + ")" : ""}</p></div></details>`;
};
const column = ([key, title, hint]) => {
  const items = list.filter((t) => t.state === key);
  const open = key !== "waiting" && key !== "done" ? " open" : "";
  const tone = key === "doing" ? "primary" : key === "owner" ? "attn" : key === "done" ? "ok" : "";
  return `<details class="col ${key}"${open} data-col="${key}" data-open0="${open ? "1" : "0"}"><summary><h2>${esc(title)}</h2><span class="chip ${tone} count" data-total="${items.length}" data-label="${items.length} · ${pc(items.length)}%">${items.length} · ${pc(items.length)}%</span></summary>
  <p class="small muted hint">${hint}</p>${items.length ? items.map(card).join("") : '<p class="small muted empty">Nothing here.</p>'}</details>`;
};
const total = list.length, done = count("done");
const pc = (n) => (total ? Math.round((n / total) * 100) : 0);
const pct = total ? Math.round((done / total) * 100) : 0;
const stamp = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
const SESSIONS = CFG.sessionNames; // optional: one card for each named session, and one for the todos claimed by anyone else
const doingList = list.filter((t) => t.state === "doing");
const owns = (name) => (t) => (t.claimants || [who(t.claimedBy)]).some((n) => n.toLowerCase() === name.toLowerCase());
const sessionCard = (name, items) => `<div class="card"><h3>${esc(name)}</h3>${items.length ? items.map((t) => `<p><a class="mono" href="#todo=${esc(t.id)}">${esc(t.id)}</a> ${esc(t.title)}</p>${t.lastCommit ? `<p class="small muted">${esc(t.lastCommit)}</p>` : ""}`).join("") : '<p class="muted">No claimed todo right now.</p>'}</div>`;
const others = doingList.filter((t) => !SESSIONS.some((s) => owns(s)(t)));
// Folded by default: a long list of warnings would push the board below the fold.
const warningCount = `${warnings.length} warning${warnings.length === 1 ? "" : "s"}`;
const banner = warnings.length ? `<details class="banner"><summary><strong>This board may be incomplete.</strong> (${warningCount})</summary><ul>${warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></details>` : "";

// Keep this card markup in step with the copy that renderBoard builds in the page for a past step.
const trackStats = Object.entries(TRACK).map(([k, v]) => {
  const items = list.filter((t) => t.track === k);
  const d = items.filter((t) => t.state === "done").length, g = items.filter((t) => t.state === "doing").length;
  const p = items.length ? Math.round((d / items.length) * 100) : 0;
  return `<div class="card trk"><div class="small"><button type="button" class="track-name" data-trackcard="${esc(k)}" aria-pressed="false"><strong>${esc(v)}</strong></button></div><div class="small">${d} of ${items.length} done (${p}%)${g ? `, ${g} in progress` : ""}</div><div class="progress" role="progressbar" aria-valuenow="${d}" aria-valuemin="0" aria-valuemax="${items.length}" aria-label="${esc(v)} done"><span style="width:${p}%"></span></div></div>`;
}).join("");
const affected = (a) => (todos.has(a) ? link(a) : `<span class="mono">${esc(a)}</span>`);
const decisionItem = (d) => `<li class="dec" id="dec-${esc(d.id)}" tabindex="-1" data-id="${esc(d.id)}">
  <div><span class="chip attn mono">${esc(d.id)}</span> <strong>${esc(d.question)}</strong></div>
  <p class="small muted">${[d.askedBy ? esc("Asked by " + d.askedBy) : "", d.affects.length ? "affects " + d.affects.map(affected).join(" ") : ""].filter(Boolean).join(" · ")}</p>
  ${d.why ? `<p class="small">${esc(d.why)}</p>` : ""}
  ${d.options.length ? `<fieldset class="opts"><legend class="small muted">Options for ${esc(d.id)}</legend>${d.options.map((o) => `<label class="opt"><input type="radio" name="o-${esc(d.id)}" value="${esc(o)}"> <span>${esc(o)}</span></label>`).join("")}</fieldset>` : ""}
  ${d.recommendation ? `<p class="small"><strong>Recommended:</strong> ${esc(d.recommendation)}</p>` : ""}
  <label class="small muted" for="n-${esc(d.id)}">Your answer or note for ${esc(d.id)}</label>
  <textarea id="n-${esc(d.id)}" data-note="${esc(d.id)}" rows="2" placeholder="Type your answer here"></textarea>
  ${d.recommendation ? `<div class="row"><button type="button" class="btn outline sm" data-agree="${esc(d.id)}" aria-label="Agree with the recommendation for ${esc(d.id)}">Agree with the recommendation</button></div>` : ""}</li>`;
const decisionsPanel = decisions === null
  ? `<section class="card wide"><h3>Waiting for you</h3><p><strong>The decisions could not be loaded.</strong> The warning at the top of the page says why. Until it is fixed, read <span class="mono">docs/todos/owner-decisions.json</span> directly.</p></section>`
  : `<section class="card wide" id="decisions"><h3>Waiting for you: ${openDecisions.length} open decision${openDecisions.length === 1 ? "" : "s"}</h3>
  <p class="small muted">Pick an option or type your own answer under each question, then press <strong>Copy my answers</strong> and paste the result ${CFG.managerName ? "to " + esc(CFG.managerName) : "where the project records its decisions"}. Your answers stay in this browser until you clear them. You can also answer in <span class="mono">docs/todos/owner-decisions.json</span>.</p>
  ${openDecisions.length ? `<ol class="decs">${openDecisions.map(decisionItem).join("")}</ol>
  <div class="row"><button type="button" class="btn primary" id="copy-answers">Copy my answers</button><button type="button" class="btn outline" id="clear-answers">Clear my answers</button><button type="button" class="btn outline" id="undo-clear" hidden>Undo</button><span id="copied" class="small" role="status" aria-live="polite"></span></div>
  <p id="keep" class="small attn-text" role="status" aria-live="polite"></p>
  <label class="small muted" for="answers-out">What gets copied</label><textarea id="answers-out" rows="7" readonly></textarea>` : '<p class="muted">Nothing is waiting for you.</p>'}
  ${answeredDecisions.length ? `<details class="answered"><summary>${answeredDecisions.length} answered</summary><ul>${answeredDecisions.map((d) => `<li id="dec-${esc(d.id)}" tabindex="-1"><span class="mono small">${esc(d.id)}</span> ${esc(d.question)}<br><strong>${esc(d.answer)}</strong> <span class="small muted">${esc(d.answeredOn)}</span></li>`).join("")}</ul></details>` : ""}</section>`;

const questionCount = decisions === null ? "!" : openDecisions.length;
const firstTab = CFG.ownerDecisions && (decisions === null || openDecisions.length > 0) ? "questions" : "board"; // the tab shown when the page opens

// ---- the graph, drawn at build time for the default view (done todos hidden, no filter) -------------------------------
const items = list.map((t) => ({ id: t.id, tr: t.track, st: t.state }));
const needsOf = Object.fromEntries(list.map((t) => [t.id, t.needs]));
const firstView = pickVisible(items, needsOf, { track: "all", state: "all", hideDone: true });
const firstNodes = list.filter((t) => firstView.show[t.id] || firstView.small[t.id]).map((t) => ({ id: t.id, tr: t.track, sm: !firstView.show[t.id] }));
const firstEdges = firstNodes.filter((n) => !n.sm).flatMap((n) => todos.get(n.id).needs.map((a) => [a, n.id]));
// Todos that existed in the history but have no file today (renamed or split since) keep a hidden box, so a past step can show them.
const goneTodos = hasHistory ? histData.ids.filter((id) => !todos.has(id)).map((id) => {
  const rows = hist0.snaps.map((sn) => sn.rows[id]).filter(Boolean);
  const r = rows[rows.length - 1];
  return { id, track: idTools.trackOf(id), title: r.title, size: r.size, state: "waiting" };
}) : [];
// Every dependency that any step has: the page draws the ones of the selected step.
const pairs = hasHistory ? histData.pairs : list.flatMap((t) => t.needs.map((a) => [a, t.id]));
const firstLayout = layoutGraph(firstNodes, firstEdges, GEOM);
const nodeSvg = (t) => {
  const p = firstLayout.pos[t.id], shown = Boolean(p), sm = shown && !firstView.show[t.id];
  const g = GEOM, label = `${t.id}: ${t.title}. ${STATE_LABEL[t.state]}.`;
  const ring = (w, h, o) => `<rect class="ring" x="${-o}" y="${-o}" width="${w + 2 * o}" height="${h + 2 * o}" rx="${12}"/><rect class="fring" x="${-o - 3}" y="${-o - 3}" width="${w + 2 * o + 6}" height="${h + 2 * o + 6}" rx="${14}"/>`;
  const lines = wrap(t.title, 27, 2);
  return `<g class="gn s-${t.state}${shown ? "" : " gone"}${sm ? " sm" : ""}" data-id="${esc(t.id)}" role="button" tabindex="-1" aria-pressed="false" aria-label="${esc(label)}"${shown ? ` transform="translate(${p[0]} ${p[1]})"` : ""}><title>${esc(`${t.id}: ${t.title} (${STATE_LABEL[t.state]})`)}</title>
<g class="fv"><rect class="r" width="${g.nw}" height="${g.nh}" rx="10"/>${ring(g.nw, g.nh, 3)}<use class="mk" href="#mk-${t.state}" x="10" y="7" width="15" height="15"/><text class="nid" x="30" y="19">${esc(t.id)}</text><text class="nsz" x="${g.nw - 10}" y="19" text-anchor="end">${esc(t.size || "")}</text>${lines.map((l, i) => `<text class="nt" x="10" y="${35 + 14 * i}">${esc(l)}</text>`).join("")}</g>
<g class="sv"><rect class="hit" x="0" y="-4" width="${g.sw}" height="${g.sh + 8}"/><rect class="r" width="${g.sw}" height="${g.sh}" rx="8"/>${ring(g.sw, g.sh, 3)}<use class="mk" href="#mk-${t.state}" x="7" y="${(g.sh - 14) / 2}" width="14" height="14"/><text class="nid" x="25" y="${g.sh / 2 + 4}">${esc(t.id)}</text></g>
<text class="badge" x="2" y="-5"></text></g>`;
};
const edgeSvg = ([a, b]) => {
  const pa = firstLayout.pos[a], pb = firstLayout.pos[b], shown = pa && pb && firstView.show[b] && todos.has(b) && todos.get(b).needs.includes(a);
  return `<path class="ge${shown ? "" : " gone"}" data-a="${esc(a)}" data-b="${esc(b)}"${shown ? ` d="${edgePath(pa, pb)}"` : ""}/>`;
};
const markSymbols = `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>
<symbol id="mk-done" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7.5" fill="currentColor"/><path d="M4.4 8.3l2.5 2.5 4.7-5.1" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="stroke:var(--surface-lowest)"/></symbol>
<symbol id="mk-doing" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7.5" fill="currentColor"/><path d="M6.2 4.7l5.2 3.3-5.2 3.3z" style="fill:var(--surface-lowest)"/></symbol>
<symbol id="mk-owner" viewBox="0 0 16 16"><path d="M8 .6l7.4 7.4L8 15.4.6 8z" fill="currentColor"/><path d="M8 4.2v4.4" stroke-width="2" stroke-linecap="round" style="stroke:var(--surface-lowest)"/><circle cx="8" cy="11.2" r="1.2" style="fill:var(--surface-lowest)"/></symbol>
<symbol id="mk-ready" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="2.2"/></symbol>
<symbol id="mk-waiting" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-dasharray="3.2 2.2"/><path d="M6.2 5.6v4.8M9.8 5.6v4.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></symbol>
</defs></svg>`;
const mkChip = (s) => `<svg class="mk" aria-hidden="true" focusable="false"><use href="#mk-${s}"/></svg>`;
const trackPills = (attr) => `<button type="button" class="pill" ${attr}="all" aria-pressed="true">All</button>${Object.entries(TRACK).map(([k, v]) => `<button type="button" class="pill" ${attr}="${k}" aria-pressed="false">${esc(v)}</button>`).join("")}`;
// Board column filter: one toggle per column, all on at first. "All" turns every column back on.
const columnPills = `<button type="button" class="pill" data-colall aria-pressed="true">All</button>${COLS.map(([k, label]) => `<button type="button" class="pill" data-col="${k}" aria-pressed="true">${esc(label)}</button>`).join("")}`;
const statePills = `<button type="button" class="pill" data-gstate="all" aria-pressed="true">All</button>${COLS.map(([k, v]) => `<button type="button" class="pill s-${k}" data-gstate="${k}" aria-pressed="false">${mkChip(k)}${esc(v)}</button>`).join("")}`;
const graphPanel = `<p class="small muted gintro">Each box is a todo. A todo sits to the right of the todos it needs, and an arrow runs from a todo to each todo that needs it. Select a box to see what blocks it and what it unlocks.</p>
<div class="gtools">
  <div class="row gtop"><label class="small muted" for="gq">Find a todo</label><input type="search" id="gq" placeholder="Id or title words" autocomplete="off"><button type="button" class="btn sm" id="gchain">Show the longest unfinished chain</button><button type="button" class="pill" id="gtable-toggle" aria-pressed="false">Table</button><span id="gfound" class="small muted" role="status" aria-live="polite"></span></div>
  <details class="gfilters" id="gfilters" open><summary>Filters</summary>
    <div class="bar" role="group" aria-label="Filter by track">${trackPills("data-gtrack")}</div>
    <div class="bar" role="group" aria-label="Filter by state">${statePills}<button type="button" class="pill" id="ghide" aria-pressed="true">Hide done todos</button></div>
  </details>
</div>
<div class="gsumrow"><p id="gsum" class="gsum" role="status" aria-live="polite">Select a todo to see what blocks it and what it unlocks.</p><span class="row gsumbtn"><button type="button" class="btn outline sm" id="gopen" hidden>Open details</button><button type="button" class="btn outline sm" id="gclear" hidden>Clear selection</button></span></div>
<div class="gview" id="gview">
<div class="gzoomctl" role="group" aria-label="Zoom"><button type="button" class="btn outline sm gz" id="gzin" aria-label="Zoom in">+</button><button type="button" class="btn outline sm gz" id="gzout" aria-label="Zoom out">−</button><button type="button" class="btn outline sm gz" id="gzreset" aria-label="Reset the zoom">Reset</button><button type="button" class="btn outline sm gz" id="gzfit" aria-label="Fit the whole graph">Fit</button><span id="gzoom" class="small muted" aria-live="polite"></span></div>
<div class="gscroll" id="gscroll"><svg id="gsvg" class="gsvg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${firstLayout.w} ${firstLayout.h}" width="${firstLayout.w}" height="${firstLayout.h}" role="group" aria-label="Dependency graph of the todos. Arrow keys move between neighbours. The Table button lists the same relationships as text.">
<defs>${["", "-a", "-d", "-c"].map((k) => `<marker id="arr${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path class="arrp${k}" d="M0 1.2L9.5 5L0 8.8z"/></marker>`).join("")}</defs>
<g id="gedges">${pairs.map(edgeSvg).join("")}</g><g id="gnodes">${[...list, ...goneTodos].map(nodeSvg).join("")}</g></svg></div></div>
<div id="gtable" class="gtable" hidden></div>
<section class="legend" aria-label="Legend"><h3 class="small">Legend</h3>
<ul>${COLS.map(([k, v, hint]) => `<li><span class="lg s-${k}">${mkChip(k)}</span><span><strong>${esc(v)}</strong> <span class="muted">${esc(hint)}</span></span></li>`).join("")}
<li><span class="lg lg-small">${mkChip("done")}</span><span><strong>Small grey box</strong> <span class="muted">a done todo that a shown todo needs</span></span></li>
<li><span class="lg lg-sel">${esc(list[0] ? list[0].id : "A1")}</span><span><strong>Selected</strong> <span class="muted">a thick dark frame</span></span></li>
<li><span class="lg lg-anc">needs</span><span><strong>Blockers</strong> <span class="muted">everything it needs, in red, labelled "needs"</span></span></li>
<li><span class="lg lg-desc">unlocks</span><span><strong>Unlocks</strong> <span class="muted">everything that needs it, in blue, labelled "unlocks"</span></span></li>
<li><span class="lg lg-cp">1</span><span><strong>Longest chain</strong> <span class="muted">dotted frames, numbered in the order to do them</span></span></li></ul></section>`;

// ---- data for the page: every todo once, the sections as Markdown ----------------------------------------------------------
const decisionsOf = (id) => (decisions || []).filter((d) => d.affects.includes(id)).map((d) => d.id);
const todoData = Object.fromEntries(list.map((t) => [t.id, {
  id: t.id, title: t.title, state: t.state, track: t.track, size: t.size, file: t.file, plan: t.plan,
  by: t.claimedBy ? (t.claimants || [who(t.claimedBy)]).join(" and ") : "", since: t.since,
  branch: t.onBranch ? t.branch : "", lastCommit: t.lastCommit || "", lastDate: t.lastDate ? t.lastDate.slice(0, 16) : "",
  twice: t.claimedTwice || "", awaiting: Boolean(t.awaitingMerge),
  needs: t.needs, missing: t.deps.filter((d) => !todos.has(d)), decs: decisionsOf(t.id), sec: t.sections,
}]));
const decisionData = Object.fromEntries((decisions || []).map((d) => [d.id, { q: d.question, s: d.status }]));

const pageData = {
  total, firstTab, geom: GEOM, modeSwitch: theme.modes.light && theme.modes.dark ? theme.modes.switch : null, idPattern: CFG.idPattern, main: MAIN, ownerLabel: CFG.ownerLabel, managerName: CFG.managerName, storageKey: CFG.storageKey, title: `${CFG.projectName}: todo board`, order: list.map((t) => t.id), todos: todoData, decisions: decisionData, chain,
  hist: hasHistory ? { ids: histData.ids, snaps: histData.snaps } : null, cols: COLS,
  track: TRACK, stateLabel: STATE_LABEL,
  answers: openDecisions.map((d) => ({ id: d.id, q: d.question, o: d.options, r: d.recommendation })),
};
// Safe inside a script element: no "</script", no "<!--", and no line separators that old parsers read as a newline.
const jsonForScript = (v) => JSON.stringify(v).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

// ---- the script of the page ----------------------------------------------------------------------------------------------
// Written with String.raw so that regular expressions need no doubled backslashes. It uses no backtick and no dollar-brace.
const SHARED = [pickVisible, layoutGraph, stableColumns, wrap, edgePath].map((f) => f.toString()).join("\n");
const CLIENT = String.raw`
"use strict";
const DATA = JSON.parse(document.getElementById("board-data").textContent);
// Maps indexed by an id or a word from a file have no prototype, so "constructor" or "__proto__" in a hash finds nothing.
const bare = (o) => Object.assign(Object.create(null), o);
const TODOS = bare(DATA.todos), GEOM = DATA.geom, LABEL = bare(DATA.stateLabel), SIZES = bare({ S: "S (one sitting)", M: "M (a few hours)", L: "L (a day)" });
DATA.decisions = bare(DATA.decisions); DATA.track = bare(DATA.track);
// The time slider. H is the history of main (null when it could not be read). ORDER is the todos that exist at the selected
// step, in board order; ALL is every todo that ever existed. Selecting a step rewrites state, title, size, needs and missing of
// each todo in TODOS, so everything below reads the selected step without knowing about time. LIVE keeps today's values.
const H = DATA.hist;
let ORDER = DATA.order, CHAIN = DATA.chain;
const ALL = H ? H.ids : ORDER;
const LIVE = bare({});
for (const id of ORDER) { const t = TODOS[id]; LIVE[id] = { state: t.state, title: t.title, size: t.size, needs: t.needs, missing: t.missing }; t.on = true; }
for (const id of ALL) if (!TODOS[id]) TODOS[id] = { id, title: "", state: "waiting", track: (id.match(/^[A-Za-z]+/) || [""])[0], size: "", file: "", plan: "", by: "", since: "", branch: "", lastCommit: "", lastDate: "", twice: "", awaiting: false, needs: [], missing: [], decs: [], sec: [], gone: true, on: false };
let UNL = Object.create(null);
function rebuildUnl() {
  UNL = Object.create(null);
  for (const id of ORDER) UNL[id] = [];
  for (const id of ORDER) for (const a of TODOS[id].needs) UNL[a].push(id);
}
rebuildUnl();
const LETTER = { d: "done", p: "doing", o: "owner", r: "ready", w: "waiting" };
const SN = [], IDX = bare({}); // one entry per step, and the position of each id in the letters
let step = 0, LAST = 0;
if (H) {
  H.ids.forEach((id, i) => { IDX[id] = i; });
  const run = { title: bare({}), size: bare({}), deps: bare({}) };
  for (const s of H.snaps) {
    Object.assign(run.title, s.ti); Object.assign(run.size, s.sz); Object.assign(run.deps, s.dp);
    SN.push({ sha: s.s, at: s.a, sub: s.m, st: s.st, o: s.o, n: s.n, now: Boolean(s.now), title: bare(run.title), size: bare(run.size), deps: bare(run.deps) });
  }
  LAST = step = SN.length - 1;
}
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
const wrapEl = $(".wrap");
const mk = (s) => '<svg class="mk" aria-hidden="true" focusable="false"><use href="#mk-' + s + '"/></svg>';
const chip = (id) => {
  const t = TODOS[id];
  return '<a class="chip tchip s-' + t.state + '" href="' + esc("#todo=" + id + tsuf()) + '" aria-label="' + esc(id + ": " + t.title + ", " + LABEL[t.state].toLowerCase()) + '">' + mk(t.state) + '<span class="mono">' + esc(id) + "</span></a>";
};
const chipRow = (ids) => (ids.length ? ids.map(chip).join(" ") : '<span class="muted">none</span>');

/*SHARED*/

// ---- Markdown: small and safe. Every piece of text is escaped when it is written out; nothing from a file is ever HTML. ----
const BASE = "https://board.invalid", BASE_DIR = ["docs", "todos"];
// Returns { href, ext, todo } for a link that may be shown, or null. Only relative links and https links pass.
function mdHref(raw, file) {
  raw = String(raw).trim();
  if (!raw || /[\u0000-\u001f\u007f]/.test(raw)) return null;
  if (/^https:\/\//i.test(raw)) {
    try { const u = new URL(raw); return u.protocol === "https:" && u.hostname ? { href: u.href, ext: true } : null; } catch (e) { return null; }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || /^[\\/]/.test(raw)) return null; // javascript:, data:, http:, //host, /absolute
  let u;
  try { u = new URL(raw, BASE + "/docs/todos/" + file); } catch (e) { return null; }
  if (u.origin !== BASE) return null;
  const m = new RegExp("^/docs/todos/(?:ready|ongoing|done)/(" + DATA.idPattern + ")-[^/]*\\.md$").exec(u.pathname);
  if (m && TODOS[m[1]]) return { href: "#todo=" + m[1] + tsuf(), todo: m[1] };
  const parts = u.pathname.split("/").filter(Boolean);
  let c = 0;
  while (c < BASE_DIR.length && c < parts.length && parts[c] === BASE_DIR[c]) c++;
  const rel = "../".repeat(BASE_DIR.length - c) + parts.slice(c).join("/");
  return { href: (rel || "./") + u.search + u.hash };
}
const INLINE = /\x60([^\x60\n]+)\x60|\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\*\*([^\n]+?)\*\*|(^|[^\w*])\*([^\s*][^*\n]*?)\*(?![\w*])|(^|\W)_([^\s_][^_\n]*?)_(?!\w)/g;
function inline(s, file, depth) {
  depth = depth || 0;
  const re = new RegExp(INLINE.source, "g");
  let out = "", last = 0, m;
  while ((m = re.exec(s))) {
    out += esc(s.slice(last, m.index));
    if (m[1] !== undefined) out += "<code>" + esc(m[1]) + "</code>";
    else if (m[2] !== undefined) {
      const h = mdHref(m[3], file), text = depth < 3 ? inline(m[2], file, depth + 1) : esc(m[2]);
      out += h ? '<a href="' + esc(h.href) + '"' + (h.ext ? ' target="_blank" rel="noopener noreferrer"' : "") + ">" + text + "</a>" : text;
    } else if (m[4] !== undefined) out += "<strong>" + (depth < 3 ? inline(m[4], file, depth + 1) : esc(m[4])) + "</strong>";
    else if (m[6] !== undefined) out += esc(m[5]) + "<em>" + (depth < 3 ? inline(m[6], file, depth + 1) : esc(m[6])) + "</em>";
    else out += esc(m[7]) + "<em>" + (depth < 3 ? inline(m[8], file, depth + 1) : esc(m[8])) + "</em>";
    last = re.lastIndex;
  }
  return out + esc(s.slice(last));
}
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const FENCE = /^\s*(\x60{3}|~{3})/;
const SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const cells = (row) => row.trim().replace(/\\\|/g, "\u0001").replace(/^\||\|$/g, "").split("|").map((c) => c.replace(/\u0001/g, "|").trim());
const startsBlock = (ln, next) => FENCE.test(ln) || /^#{1,6}\s/.test(ln) || ITEM.test(ln) || /^\s*>/.test(ln) || (/^\s*\|/.test(ln) && next !== undefined && SEP.test(next));
let boxes = { done: 0, all: 0 }; // the checkboxes drawn by the last renderMd call, so a count shown beside them always matches
function listHtml(items, file) {
  let html = "";
  const stack = [];
  for (const it of items) {
    const tag = /^\d/.test(it.mark) ? "ol" : "ul";
    if (!stack.length) { html += "<" + tag + ">"; stack.push({ indent: it.indent, tag }); }
    else if (it.indent > stack[stack.length - 1].indent) { html += "<" + tag + ">"; stack.push({ indent: it.indent, tag }); }
    else {
      while (stack.length > 1 && it.indent < stack[stack.length - 1].indent) html += "</li></" + stack.pop().tag + ">";
      html += "</li>";
    }
    const box = /^\[([ xX])\]\s+(.*)$/.exec(it.text);
    if (box) {
      const ok = box[1] !== " ";
      boxes.all++; if (ok) boxes.done++;
      html += '<li class="task"><span class="cb' + (ok ? " is-done" : "") + '" aria-hidden="true"></span><span class="vh">' + (ok ? "Done: " : "Not done: ") + "</span>" + inline(box[2], file);
    } else html += "<li>" + inline(it.text, file);
  }
  while (stack.length) html += "</li></" + stack.pop().tag + ">";
  return html;
}
function renderMd(md, file) {
  boxes = { done: 0, all: 0 };
  const lines = String(md).replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const ln = lines[i];
    if (/^\s*$/.test(ln)) { i++; continue; }
    if (FENCE.test(ln)) {
      const buf = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push("<pre><code>" + esc(buf.join("\n")) + "</code></pre>");
      continue;
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(ln);
    if (h) { const lv = Math.min(6, Math.max(4, h[1].length + 1)); out.push("<h" + lv + ">" + inline(h[2], file) + "</h" + lv + ">"); i++; continue; }
    if (/^\s*\|/.test(ln) && i + 1 < lines.length && SEP.test(lines[i + 1])) {
      const head = cells(ln);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push('<div class="tw"><table><thead><tr>' + head.map((c) => "<th>" + inline(c, file) + "</th>").join("") + "</tr></thead><tbody>" +
        rows.map((r) => "<tr>" + r.map((c) => "<td>" + inline(c, file) + "</td>").join("") + "</tr>").join("") + "</tbody></table></div>");
      continue;
    }
    if (/^\s*>/.test(ln)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push("<blockquote>" + inline(buf.join(" "), file) + "</blockquote>");
      continue;
    }
    if (ITEM.test(ln)) {
      const items = [];
      while (i < lines.length) {
        const m = ITEM.exec(lines[i]);
        if (m) { items.push({ indent: m[1].length, mark: m[2], text: m[3] }); i++; continue; }
        if (/^\s*$/.test(lines[i])) {
          let j = i;
          while (j < lines.length && /^\s*$/.test(lines[j])) j++;
          if (j < lines.length && (ITEM.test(lines[j]) || /^\s{2,}\S/.test(lines[j]))) { i = j; continue; }
          break;
        }
        if (/^\s{2,}\S/.test(lines[i]) && items.length) { items[items.length - 1].text += " " + lines[i].trim(); i++; continue; }
        break;
      }
      out.push(listHtml(items, file));
      continue;
    }
    const buf = [ln.trim()];
    i++;
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !startsBlock(lines[i], lines[i + 1])) buf.push(lines[i++].trim());
    out.push("<p>" + inline(buf.join(" "), file) + "</p>");
  }
  return out.join("\n");
}

// ---- the detail panel ------------------------------------------------------------------------------------------------------
const panel = $("#panel"), scrim = $("#scrim"), pbody = $("#p-body"), ptitle = $("#p-title"), pclose = $("#p-close");
let movedInPanel = false, staleT = ""; // Go to Now was used while the panel is open; staleT is the step that the entries underneath still name
let curTab = DATA.firstTab, openId = null, opener = null, pending = null, lockY = 0;
// What is about to open the panel. It lapses after a moment, so a link opened in a new tab cannot claim a later open.
const setPending = (el) => { pending = el; setTimeout(() => { if (pending === el) pending = null; }, 600); };
const tabs = $$("[role=tab]");
const stateText = (t) => {
  const who = t.by ? "Claimed by " + esc(t.by) + (t.since ? " since " + esc(t.since) : "") : "";
  if (t.state === "done") return "Done and merged into " + DATA.main + ".";
  if (t.state === "doing") return (who || "In progress, with no claimant named.") + (who ? "." : "");
  if (t.state === "owner") return "Waits for a decision or an action from you." + (who ? " " + who + "." : "");
  if (t.state === "ready") return "Every dependency is done, so it can start." + (who ? " " + who + "." : "");
  const open = t.needs.filter((a) => TODOS[a].state !== "done").length + t.missing.length;
  return "Waits on " + plural(open, "todo that is not done", "todos that are not done") + ".";
};
const pastStateText = (t) => {
  if (t.state === "done") return "Done and merged into " + DATA.main + " by then.";
  if (t.state === "doing") return "In progress: its file was in the ongoing folder.";
  if (t.state === "owner") return "Waited for a decision or an action from you, by today's list of owner todos.";
  if (t.state === "ready") return "Every dependency was done, so it could start.";
  const open = t.needs.filter((a) => TODOS[a].state !== "done").length + t.missing.length;
  return "Waited on " + plural(open, "todo that was not done", "todos that were not done") + ".";
};
const needLine = (id) => "<li>" + chip(id) + '<span class="ptl">' + esc(TODOS[id].title) + ' <span class="small muted">' + esc(LABEL[TODOS[id].state]) + "</span></span></li>";
function sectionHtml(t, head, md) {
  const body = renderMd(md, t.file), n = boxes;
  if (head === "Tasks" && n.all) {
    const pctDone = Math.round((n.done / n.all) * 100);
    return "<section><h3>" + esc(head) + ' <span class="chip' + (n.done === n.all ? " ok" : "") + '">' + n.done + " of " + n.all + ' done</span></h3><div class="progress sm" aria-hidden="true"><span style="width:' + pctDone + '%"></span></div><div class="md">' + body + "</div></section>";
  }
  return "<section><h3>" + esc(head) + '</h3><div class="md">' + body + "</div></section>";
}
const NOW_BTN = ' <button type="button" class="btn outline sm" data-gonow>Go to Now</button>';
function lifeOf(id) { // the first and the last step in which a todo exists, or null
  let a = -1, b = -1;
  for (let k = 0; k < SN.length; k++) if (has(k, id)) { if (a < 0) a = k; b = k; }
  return a < 0 ? null : { first: a, last: b };
}
function titleOf(id) { // the title at this step, else at the nearest step where the todo exists
  const t = TODOS[id];
  if (t.on && t.title) return t.title;
  const l = H ? lifeOf(id) : null;
  return (l && SN[step < l.first ? l.first : l.last].title[id]) || t.title || "(no title)";
}
function absentHtml(t) { // a todo that is not on the board at the selected step
  const S = H ? SN[step] : null, l = H ? lifeOf(t.id) : null, at = S ? fmtAt(S.at) + " (" + S.sha + ")" : "";
  const where = step === LAST ? "It is not on today's board." :
    l && step > l.first ? "It was no longer on the board at " + at + (t.gone ? ", and it is not on today's board either, so its text is gone." : ".") :
    "It did not exist yet at " + at + (t.gone ? ", and it is not on today's board either, so its text is gone." : ". It was added later.");
  return '<p class="pnote"><strong>' + esc(t.id) + " is not on the board at this step.</strong> " + esc(where) + (step !== LAST ? NOW_BTN : "") + "</p>";
}
function panelHtml(t) {
  if (!t.on) return absentHtml(t);
  const past = step !== LAST, needs = t.needs, unl = UNL[t.id];
  if (past) {
    const S = SN[step];
    return '<p class="pnote">This is the todo as the board showed it at <strong>' + esc(fmtAt(S.at)) + "</strong> (" + esc(S.sha) + "). Nothing here can change." + NOW_BTN + "</p>" +
      '<p class="pstate"><span class="chip tchip s-' + t.state + '">' + mk(t.state) + esc(LABEL[t.state]) + "</span> " + esc(pastStateText(t)) + "</p>" +
      '<dl class="facts"><dt>Track</dt><dd>' + esc(DATA.track[t.track] || t.track) + "</dd><dt>Size</dt><dd>" + esc(SIZES[t.size] || t.size || "not set") + "</dd></dl>" +
      "<section><h3>Needs</h3>" + (needs.length || t.missing.length ? '<ul class="nl">' + needs.map(needLine).join("") + t.missing.map((d) => '<li><span class="mono">' + esc(d) + '</span><span class="ptl small muted">did not exist yet</span></li>').join("") + "</ul>" : '<p class="muted">Nothing. It could start without waiting for another todo.</p>') + "</section>" +
      "<section><h3>Unlocks</h3>" + (unl.length ? '<ul class="nl">' + unl.map(needLine).join("") + "</ul>" : '<p class="muted">No todo needed this one.</p>') + "</section>" +
      (t.sec.length ? '<p class="pnote"><strong>The text below is today\'s version of the todo.</strong> It may differ from the todo at this step. <a href="' + esc(t.file) + '">Open today\'s todo file</a></p>' + t.sec.map(([head, md]) => sectionHtml(t, head, md)).join("") : '<p class="pnote">This todo is not on today\'s board, so there is no text to show.</p>');
  }
  const flags = (t.twice ? '<span class="chip attn">claimed twice: ' + esc(t.twice) + "</span> " : "") + (t.awaiting ? '<span class="chip ok">finished, awaiting merge</span> ' : "");
  const decs = t.decs.map((d) => '<li><a class="chip attn mono dlink" href="#questions" data-dec="' + esc(d) + '">' + esc(d) + '</a><span class="ptl">' + esc(DATA.decisions[d].q) + ' <span class="chip ' + (DATA.decisions[d].s === "open" ? "attn" : "ok") + '">' + (DATA.decisions[d].s === "open" ? "Open, waiting for you" : "Answered") + "</span></span></li>").join("");
  return '<p class="pstate"><span class="chip tchip s-' + t.state + '">' + mk(t.state) + esc(LABEL[t.state]) + "</span> " + flags + stateText(t) + "</p>" +
    (t.lastCommit ? '<p class="small muted">Last commit: ' + esc(t.lastCommit) + (t.lastDate ? ", " + esc(t.lastDate) : "") + "</p>" : "") +
    '<dl class="facts"><dt>Track</dt><dd>' + esc(DATA.track[t.track] || t.track) + "</dd><dt>Size</dt><dd>" + esc(SIZES[t.size] || t.size || "not set") + "</dd><dt>Plan</dt><dd>" + (t.plan ? inline(t.plan, t.file) : "not set") + "</dd>" +
    '<dt>File</dt><dd><a href="' + esc(t.file) + '">Open the todo file</a>' + (t.branch ? " (on branch " + esc(t.branch) + ")" : "") + "</dd></dl>" +
    "<section><h3>Needs</h3>" + (needs.length || t.missing.length ? "<ul class=\"nl\">" + needs.map(needLine).join("") + t.missing.map((d) => '<li><span class="mono">' + esc(d) + '</span><span class="ptl small muted">has no todo file</span></li>').join("") + "</ul>" : '<p class="muted">Nothing. It can start without waiting for another todo.</p>') + "</section>" +
    "<section><h3>Unlocks</h3>" + (unl.length ? '<ul class="nl">' + unl.map(needLine).join("") + "</ul>" : '<p class="muted">No todo needs this one.</p>') + "</section>" +
    (t.decs.length ? "<section><h3>Decisions that name this todo</h3><ul class=\"nl\">" + decs + "</ul></section>" : "") +
    t.sec.map(([head, md]) => sectionHtml(t, head, md)).join("");
}
function setLock(on) {
  const root = document.documentElement;
  if (on) { lockY = window.scrollY; document.body.style.top = -lockY + "px"; root.classList.add("lock"); }
  else if (root.classList.contains("lock")) { root.classList.remove("lock"); document.body.style.top = ""; window.scrollTo(0, lockY); }
}
function openPanel(id) {
  const t = TODOS[id], wasOpen = !panel.hidden;
  if (H) stopPlay(false);
  ptitle.innerHTML = '<span class="mono">' + esc(id) + "</span> " + esc(titleOf(id));
  pbody.innerHTML = panelHtml(t);
  panel.hidden = false; scrim.hidden = false;
  wrapEl.inert = true; wrapEl.setAttribute("aria-hidden", "true");
  if (!wasOpen) { opener = pending; setLock(true); }
  pending = null; openId = id;
  pbody.scrollTop = 0;
  panel.focus();
}
function closePanel() {
  if (panel.hidden) return;
  settle();
  panel.hidden = true; scrim.hidden = true; openId = null; movedInPanel = false;
  wrapEl.inert = false; wrapEl.removeAttribute("aria-hidden");
  setLock(false);
  const back = opener && document.contains(opener) && opener.getClientRects().length ? opener : $("[role=tab][aria-selected=true]");
  opener = null;
  if (back) back.focus({ preventScroll: false });
}
// Every history entry remembers how many panels were opened on top of its tab ("board"), and whether the page was loaded
// straight onto a #todo link ("onTodo"). Closing walks back over those entries, so Back does not reopen the panel. After a
// load onto #todo the first entry is itself a panel, so the walk ends there and route() replaces that entry with the tab.
// Anything that writes a tab into the current entry (writeTab) stamps it as a fresh base, so the count starts again.
let lastEntry = { board: 0, onTodo: false }, firstRoute = true;
function stamp(opening) {
  let s = history.state && typeof history.state === "object" && "board" in history.state ? history.state : null;
  if (!s) {
    s = !opening ? { board: 0, onTodo: false } : firstRoute ? { board: 0, onTodo: true } : { board: lastEntry.board + 1, onTodo: lastEntry.onTodo };
    try { history.replaceState(s, ""); } catch (e) { /* some browsers refuse on file: pages */ }
  }
  lastEntry = s; firstRoute = false;
}
function writeTab() { // write the current tab into this entry as a base entry; false when the browser refuses
  const entry = { board: 0, onTodo: false };
  try { history.replaceState(entry, "", "#" + curTab + tsuf()); } catch (e) { return false; }
  lastEntry = entry; firstRoute = false;
  return true;
}
function toTab() { // replace this entry with the tab that is underneath
  if (!writeTab()) { location.hash = "#" + curTab + tsuf(); return; }
  route();
}
// A second Escape or Close before history has moved must not queue a second walk back, which would leave the page.
let leaving = false, closeToBase = false, leaveTimer = 0;
function settle() { leaving = false; closeToBase = false; clearTimeout(leaveTimer); }
function leavePanel() {
  if (leaving) return;
  const n = lastEntry.board;
  if (n < 1) { toTab(); return; }
  leaving = true; closeToBase = lastEntry.onTodo;
  leaveTimer = setTimeout(settle, 1500); // in case history does not move
  history.go(-n);
}
pbody.addEventListener("click", (e) => {
  if (!e.target.closest || !e.target.closest("[data-gonow]")) return;
  const id = openId, was = step;
  setStep(LAST, { hash: false });
  movedInPanel = true; staleT = was === LAST ? "" : SN[was].sha;
  if (id) openPanel(id);
  syncHash();
  if (H) say(summaryText());
});
pclose.addEventListener("click", leavePanel);
scrim.addEventListener("click", leavePanel);
panel.addEventListener("keydown", (e) => {
  if (e.key !== "Tab") return;
  const f = $$("a[href], button:not([disabled])", panel).filter((x) => x.getClientRects().length);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) { e.preventDefault(); leavePanel(); } });
// remember what opened the panel, so that closing it returns focus there
document.addEventListener("click", (e) => {
  const a = e.target.closest && e.target.closest('a[href^="#todo="]');
  if (a && panel.hidden) setPending(a);
  if (a && H && step !== LAST && !/&t=/.test(a.getAttribute("href"))) { e.preventDefault(); location.hash = a.getAttribute("href") + tsuf(); } // a link made at Now keeps the step that is showing
  const d = e.target.closest && e.target.closest("[data-dec]");
  if (d) { e.preventDefault(); goDecision(d.dataset.dec); }
}, true);
function goDecision(id) {
  const el = document.getElementById("dec-" + id);
  closePanel(); opener = null;
  pick($("#tab-questions"));
  if (!el) return;
  const det = el.closest("details");
  if (det) det.open = true;
  el.scrollIntoView({ block: "center" });
  el.focus({ preventScroll: true });
  el.classList.add("flash");
  setTimeout(() => el.classList.remove("flash"), 2500);
}

// ---- tabs and the hash ------------------------------------------------------------------------------------------------------
function pick(t, focus) {
  clearTimeout(sliderSay);
  curTab = t.dataset.tab;
  tabs.forEach((x) => { const on = x === t; x.setAttribute("aria-selected", String(on)); x.tabIndex = on ? 0 : -1; document.getElementById(x.getAttribute("aria-controls")).hidden = !on; });
  writeTab();
  if (H) { TC.box.hidden = curTab === "questions"; if (curTab === "questions") stopPlay(true); }
  if (focus) t.focus();
  if (curTab === "graph") graphShown();
}
tabs.forEach((t, i) => {
  t.addEventListener("click", () => pick(t));
  t.addEventListener("keydown", (e) => {
    const to = e.key === "ArrowRight" ? (i + 1) % tabs.length : e.key === "ArrowLeft" ? (i + tabs.length - 1) % tabs.length : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : -1;
    if (to >= 0) { e.preventDefault(); pick(tabs[to], true); }
  });
});
// #questions, #board and #graph open a tab. #todo=ID opens that todo's panel on top of the tab that is showing.
// Any of them may carry the step as &t=<short sha> (see syncHash); #t=<short sha> alone changes the step and keeps the tab.
function parseHash(h) {
  const parts = h.replace(/^#/, "").split("&"), first = parts[0], tp = parts.find((p) => p.startsWith("t=")), m = /^todo=(.*)$/.exec(first);
  return { tab: tabs.find((x) => x.dataset.tab === first) || null, todo: m ? m[1] : null, t: tp === undefined ? null : tp.slice(2) };
}
function route() {
  clearTimeout(sliderSay);
  const h = parseHash(location.hash), atBase = closeToBase, walking = leaving || (movedInPanel && h.t === staleT);
  settle();
  // Closing the panel walks back to the entry underneath, whose t may be older than the step now showing (Go to Now changes it
  // while the panel is open). The step wins then, and the entry is rewritten at the end.
  if (H) { stopPlay(false); if (!walking) applyT(h.t); }
  if (h.todo !== null && atBase) { toTab(); return; } // the walk back ended on the first entry, which is a panel: make it the tab
  if (h.tab) { closePanel(); if (h.tab.getAttribute("aria-selected") !== "true") pick(h.tab); }
  else if (h.todo !== null && TODOS[h.todo]) { if (openId !== h.todo) openPanel(h.todo); else { pbody.innerHTML = panelHtml(TODOS[h.todo]); } }
  else if (h.todo !== null) { toTab(); return; } // a todo that does not exist: nothing to show
  else { closePanel(); if (h.t !== null) writeTab(); }
  stamp(!panel.hidden);
  if (H && walking) syncHash();
}

// ---- the Todo board tab: filter by column, by track, search ---------------------------------------------------------------
let track = "all";
const cols = $$(".col");
const board = $("#panel-board");
// The hidden columns are kept in this browser under <storageKey>-columns, like the colour mode.
const COLUMNS_KEY = DATA.storageKey + "-columns";
const hiddenColumns = new Set();
try { for (const k of JSON.parse(localStorage.getItem(COLUMNS_KEY) || "[]")) if (cols.some((c) => c.dataset.col === k)) hiddenColumns.add(k); } catch (e) { /* storage blocked or bad value: show every column */ }
const saveHiddenColumns = () => { try { localStorage.setItem(COLUMNS_KEY, JSON.stringify([...hiddenColumns])); } catch (e) { /* not kept */ } };
const applyBoard = (keepOpen) => {
  const q = $("#q").value.trim().toLowerCase();
  const filtering = track !== "all" || q !== "" || hiddenColumns.size > 0;
  $$(".pill[data-col]", board).forEach((b) => b.setAttribute("aria-pressed", String(!hiddenColumns.has(b.dataset.col))));
  $(".pill[data-colall]", board).setAttribute("aria-pressed", String(hiddenColumns.size === 0));
  $$(".pill[data-track]", board).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.track === track)));
  $$("[data-trackcard]", board).forEach((b) => {
    const isActive = b.dataset.trackcard === track;
    b.setAttribute("aria-pressed", String(isActive));
    b.closest(".trk").classList.toggle("active", isActive);
  });
  let shown = 0;
  $$(".todo").forEach((el) => { el.hidden = !((track === "all" || el.dataset.track === track) && (!q || el.dataset.text.includes(q))); });
  cols.forEach((c) => {
    c.hidden = hiddenColumns.has(c.dataset.col);
    if (c.hidden) return;
    const n = [...c.querySelectorAll(".todo")].filter((e) => !e.hidden).length;
    shown += n;
    const chip = c.querySelector(".count");
    chip.textContent = filtering ? n + " of " + chip.dataset.total : chip.dataset.label;
    if (filtering) c.open = n > 0; else if (keepOpen !== true) c.open = c.dataset.open0 === "1";
  });
  const text = hiddenColumns.size === cols.length ? "No columns are shown. Press All to show them again."
    : filtering ? shown + " of " + ORDER.length + " todos shown." : ORDER.length + " todos shown.";
  if ($("#shown").textContent !== text) $("#shown").textContent = text;
};
// One listener for the track pills and the track cards, on the panel, because the cards are rebuilt when the step changes.
// A click on the active card shows every track again.
board.addEventListener("click", (e) => {
  const card = e.target.closest("[data-trackcard]");
  const pill = e.target.closest(".pill[data-track]");
  if (card) track = card.dataset.trackcard === track ? "all" : card.dataset.trackcard;
  else if (pill) track = pill.dataset.track;
  else return;
  applyBoard();
});
$$(".pill[data-col]", board).forEach((b) => b.addEventListener("click", () => {
  const k = b.dataset.col;
  if (hiddenColumns.has(k)) hiddenColumns.delete(k); else hiddenColumns.add(k);
  saveHiddenColumns(); applyBoard();
}));
$(".pill[data-colall]", board).addEventListener("click", () => { hiddenColumns.clear(); saveHiddenColumns(); applyBoard(); });
$("#q").addEventListener("input", () => applyBoard());
if (hiddenColumns.size) applyBoard(true);

// ---- the Relationships tab ---------------------------------------------------------------------------------------------------
const gs = $("#gscroll"), svg = $("#gsvg"), sumEl = $("#gsum"), foundEl = $("#gfound");
const nodeEl = bare({});
$$(".gn", svg).forEach((g) => { nodeEl[g.dataset.id] = g; });
const edges = $$(".ge", svg); // one for every dependency that any step has; applyLayout shows the ones of the selected step
const FIXED = stableColumns(ALL, edges.map((e) => [e.dataset.a, e.dataset.b]), new Set(DATA.order)); // each todo keeps its column for the whole slider
let ITEMS = [], NEEDS = {}, ESET = new Set();
function refreshItems() {
  ITEMS = ORDER.map((id) => ({ id, tr: TODOS[id].track, st: TODOS[id].state }));
  NEEDS = Object.fromEntries(ORDER.map((id) => [id, TODOS[id].needs]));
  ESET = new Set(ORDER.flatMap((id) => TODOS[id].needs.map((a) => a + ">" + id)));
}
refreshItems();
const painted = bare({});
// A box shows the state, title and size of the selected step.
function syncNode(id) {
  const t = TODOS[id], g = nodeEl[id], key = t.state + "|" + t.title + "|" + t.size;
  if (painted[id] === key) return;
  painted[id] = key;
  for (const s of Object.keys(LABEL)) g.classList.toggle("s-" + s, s === t.state);
  $$("use.mk", g).forEach((u) => u.setAttribute("href", "#mk-" + t.state));
  $("title", g).textContent = id + ": " + t.title + " (" + LABEL[t.state] + ")";
  g.setAttribute("aria-label", id + ": " + t.title + ". " + LABEL[t.state] + ".");
  $(".nsz", g).textContent = t.size || "";
  const fv = $(".fv", g);
  $$(".nt", fv).forEach((x) => fv.removeChild(x));
  wrap(t.title, 27, 2).forEach((l, i) => {
    const x = document.createElementNS("http://www.w3.org/2000/svg", "text");
    x.setAttribute("class", "nt"); x.setAttribute("x", "10"); x.setAttribute("y", String(35 + 14 * i)); x.textContent = l;
    fv.appendChild(x);
  });
}
const F = { track: "all", state: "all", hideDone: true };
let hideAuto = true, hideBefore = true, zoom = 1, userZoom = false, sel = null, mode = "none", view = { show: {}, small: {} }, pos = {}, size = { w: 1, h: 1 }, rov = null, cpOn = false, shownOnce = false, tableOn = false, matches = [], matchAt = 0;
const closure = (id, next) => {
  const seen = new Set(), todo = [id];
  while (todo.length) for (const n of next(todo.pop())) if (!seen.has(n)) { seen.add(n); todo.push(n); }
  return seen;
};
const ancestors = (id) => closure(id, (x) => TODOS[x].needs);
const descendants = (id) => closure(id, (x) => UNL[x]);

function applyLayout() {
  refreshItems();
  if ($("#gq").value.trim()) { matches = matchList($("#gq").value); matchAt = Math.min(matchAt, Math.max(0, matches.length - 1)); } // a todo may not exist at this step
  for (const id of ORDER) syncNode(id);
  view = pickVisible(ITEMS, NEEDS, F);
  // A steady layout keeps every box in place from step to step: all todos that ever existed are laid out once, in their fixed
  // columns, and the ones that do not exist at this step are only hidden. It needs every todo to show, so it applies when done
  // todos are not hidden and no state filter is on. Otherwise the layout closes up around the todos on screen, as it always did.
  const steady = Boolean(H) && !(F.hideDone && F.state !== "done") && F.state === "all";
  const nodes = steady ? ALL.filter((id) => F.track === "all" || TODOS[id].track === F.track).map((id) => ({ id, tr: TODOS[id].track, sm: false }))
    : ORDER.filter((id) => view.show[id] || view.small[id]).map((id) => ({ id, tr: TODOS[id].track, sm: !view.show[id] }));
  const es = steady ? [] : nodes.filter((n) => !n.sm).flatMap((n) => TODOS[n.id].needs.map((a) => [a, n.id]));
  const lay = layoutGraph(nodes, es, GEOM, steady ? FIXED : undefined);
  pos = lay.pos; size = { w: lay.w, h: lay.h };
  if (steady) for (const id of Object.keys(pos)) if (!view.show[id]) delete pos[id];
  for (const id of ALL) {
    const g = nodeEl[id], p = pos[id];
    g.classList.toggle("gone", !p);
    if (!p) { g.tabIndex = -1; continue; }
    g.classList.toggle("sm", !view.show[id]);
    g.setAttribute("transform", "translate(" + p[0] + " " + p[1] + ")");
  }
  for (const e of edges) {
    const a = pos[e.dataset.a], b = pos[e.dataset.b], on = a && b && view.show[e.dataset.b] && ESET.has(e.dataset.a + ">" + e.dataset.b);
    e.classList.toggle("gone", !on);
    if (on) e.setAttribute("d", edgePath(a, b));
  }
  svg.setAttribute("viewBox", "0 0 " + size.w + " " + size.h);
  applySize();
  if (!rov || !pos[rov]) { rov = ORDER.find((id) => pos[id]) || null; }
  for (const id of ORDER) if (pos[id]) nodeEl[id].tabIndex = id === rov ? 0 : -1;
  if (cpOn && !CHAIN.length) cpOn = false;
  if (sel && !pos[sel]) clearSel(true);
  else { paint(); describe(); }
  foundEl.textContent = "";
  if (tableOn) renderTable();
}
function applySize() {
  svg.setAttribute("width", Math.round(size.w * zoom)); svg.setAttribute("height", Math.round(size.h * zoom));
  $("#gzoom").textContent = Math.round(zoom * 100) + "%";
}
function setZoom(z, cx, cy, user) {
  z = Math.min(2.5, Math.max(0.2, z));
  const r = gs.getBoundingClientRect(), px = cx == null ? r.width / 2 : cx - r.left, py = cy == null ? r.height / 2 : cy - r.top;
  const ux = (gs.scrollLeft + px) / zoom, uy = (gs.scrollTop + py) / zoom;
  zoom = z; if (user) userZoom = true;
  applySize();
  gs.scrollLeft = ux * z - px; gs.scrollTop = uy * z - py;
}
const startZoom = () => (matchMedia("(max-width:760px)").matches ? 1 : Math.min(1, Math.max(0.85, gs.clientWidth / size.w)));
function resetZoom() { userZoom = false; zoom = startZoom(); applySize(); gs.scrollLeft = 0; gs.scrollTop = 0; }
function graphShown() {
  if (!shownOnce) { shownOnce = true; graphStale = false; applyLayout(); resetZoom(); }
  else {
    if (graphStale) { graphStale = false; applyLayout(); }
    if (!userZoom) resetZoom();
  }
}
$("#gzin").addEventListener("click", () => setZoom(zoom * 1.25, null, null, true));
$("#gzout").addEventListener("click", () => setZoom(zoom / 1.25, null, null, true));
$("#gzreset").addEventListener("click", resetZoom);
$("#gzfit").addEventListener("click", () => { setZoom(Math.min(1, gs.clientWidth / size.w), null, null, true); gs.scrollLeft = 0; gs.scrollTop = 0; });
gs.addEventListener("wheel", (e) => {
  if (!(e.ctrlKey || e.metaKey)) return; // a plain wheel scrolls the graph
  e.preventDefault();
  setZoom(zoom * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY, true);
}, { passive: false });
// drag to pan with a mouse; a touch screen pans natively
let drag = null, dragged = false;
gs.addEventListener("pointerdown", (e) => {
  if (e.pointerType !== "mouse" || e.button !== 0) return;
  drag = { x: e.clientX, y: e.clientY, l: gs.scrollLeft, t: gs.scrollTop }; dragged = false;
});
window.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!dragged && Math.hypot(dx, dy) < 5) return;
  dragged = true; gs.classList.add("drag");
  gs.scrollLeft = drag.l - dx; gs.scrollTop = drag.t - dy;
});
window.addEventListener("pointerup", () => { drag = null; gs.classList.remove("drag"); });
gs.addEventListener("click", (e) => { if (dragged) { dragged = false; e.stopPropagation(); e.preventDefault(); } }, true);

// filters
const pressed = (b, on) => b.setAttribute("aria-pressed", String(on));
function syncPills() {
  $$("[data-gtrack]").forEach((b) => pressed(b, b.dataset.gtrack === F.track));
  $$("[data-gstate]").forEach((b) => pressed(b, b.dataset.gstate === F.state));
  pressed($("#ghide"), F.hideDone && F.state !== "done");
}
$$("[data-gtrack]").forEach((b) => b.addEventListener("click", () => { F.track = b.dataset.gtrack; syncPills(); applyLayout(); announceShown(); }));
$$("[data-gstate]").forEach((b) => b.addEventListener("click", () => {
  hideAuto = false;
  const was = F.state;
  F.state = b.dataset.gstate;
  if (F.state === "done" && was !== "done") hideBefore = F.hideDone;
  if (was === "done" && F.state !== "done") F.hideDone = hideBefore;
  if (F.state === "done") F.hideDone = false;
  syncPills(); applyLayout(); announceShown();
}));
$("#ghide").addEventListener("click", () => { hideAuto = false; F.hideDone = !(F.hideDone && F.state !== "done"); hideBefore = F.hideDone; if (F.state === "done" && F.hideDone) F.state = "all"; syncPills(); applyLayout(); announceShown(); });
function announceShown() {
  const n = Object.keys(view.show).length;
  foundEl.textContent = plural(n, "todo", "todos") + " shown.";
}

// selection
const SUM0 = "Select a todo to see what blocks it and what it unlocks.";
function setBadge(id, text) { const b = nodeEl[id].querySelector(".badge"); b.textContent = text || ""; }
function paint() {
  const hl = new Set();
  const ancs = sel && !cpOn ? ancestors(sel) : new Set(), descs = sel && !cpOn ? descendants(sel) : new Set();
  const cp = cpOn ? new Set(CHAIN) : new Set();
  for (const id of ALL) {
    const g = nodeEl[id];
    const isSel = id === sel && !cpOn, a = ancs.has(id), d = descs.has(id), c = cp.has(id);
    g.classList.toggle("sel", isSel); g.classList.toggle("anc", a); g.classList.toggle("desc", d); g.classList.toggle("cp", c);
    g.setAttribute("aria-pressed", String(id === sel));
    setBadge(id, isSel ? "selected" : a ? "needs" : d ? "unlocks" : c ? String(CHAIN.indexOf(id) + 1) : MARK[id] === "new" ? "new" : MARK[id] === "done" ? "just done" : "");
    g.classList.toggle("hl", isSel || a || d || c);
    if (isSel || a || d || c) hl.add(id);
  }
  const chainPair = new Set(CHAIN.slice(1).map((id, i) => CHAIN[i] + ">" + id));
  for (const e of edges) {
    const a = e.dataset.a, b = e.dataset.b;
    const ea = sel && !cpOn && ancs.has(a) && (b === sel || ancs.has(b));
    const ed = sel && !cpOn && (a === sel || descs.has(a)) && descs.has(b);
    const ec = cpOn && chainPair.has(a + ">" + b);
    e.classList.toggle("anc", Boolean(ea)); e.classList.toggle("desc", Boolean(ed)); e.classList.toggle("cp", ec);
    e.classList.toggle("hl", Boolean(ea || ed || ec));
  }
  svg.classList.toggle("hlmode", Boolean(sel || cpOn));
  $("#gopen").hidden = !sel || cpOn; $("#gclear").hidden = !(sel || cpOn);
}
// The summary line counts over the whole graph. When a filter hides some of those todos, it says how many are on screen.
function describe() {
  const on = (id) => Boolean(pos[id]);
  let related, text;
  if (cpOn) {
    const ch = CHAIN, first = TODOS[ch[0]];
    related = ch;
    text = "The longest unfinished chain has " + ch.length + " todos, from " + ch[0] + " to " + ch[ch.length - 1] + ", numbered in the order to do them. The first todo that can start is " + ch[0] + " " + first.title + " (" + LABEL[first.state].toLowerCase() + ").";
  } else if (sel) {
    const anc = ancestors(sel), desc = descendants(sel);
    related = [...anc, ...desc];
    text = sel + " " + TODOS[sel].title + ". Needs " + plural([...anc].filter((x) => TODOS[x].state !== "done").length, "todo", "todos") + " not yet done; unlocks " + desc.size + ". Select it again, or press Open details, to read the whole todo.";
  } else return;
  const hide = F.hideDone && F.state !== "done", why = [];
  for (const id of related) {
    if (on(id)) continue;
    const t = TODOS[id], r = hide && t.state === "done" ? "the Hide done todos toggle" : F.track !== "all" && t.track !== F.track ? "the track filter" : "the state filter";
    if (!why.includes(r)) why.push(r);
  }
  const shown = related.filter(on).length;
  sumEl.textContent = text + (shown < related.length ? " " + shown + " of these " + related.length + " related todos are on screen; " + why.join(" and ") + (why.length > 1 ? " hide" : " hides") + " the rest." : "");
}
function select(id, opts) {
  if (!TODOS[id].on) return;
  opts = opts || {};
  cpOn = false; sel = id;
  describe();
  paint();
  if (opts.scroll) reveal(id, true);
}
function clearSel(quiet) {
  sel = null; cpOn = false; paint();
  sumEl.textContent = quiet ? SUM0 : "Selection cleared. " + SUM0;
}
function activate(id, el) {
  if (sel === id && !cpOn) { setPending(el); location.hash = "#todo=" + id + tsuf(); return; }
  select(id);
}
$("#gclear").addEventListener("click", () => { clearSel(); if (rov && nodeEl[rov]) nodeEl[rov].focus(); });
$("#gopen").addEventListener("click", (e) => { if (!sel) return; setPending(e.currentTarget); location.hash = "#todo=" + sel + tsuf(); });
function reveal(id, center) {
  const p = pos[id]; if (!p) return;
  const l = p[0] * zoom, t = p[1] * zoom, w = p[2] * zoom, h = p[3] * zoom;
  if (center) { gs.scrollLeft = l + w / 2 - gs.clientWidth / 2; gs.scrollTop = t + h / 2 - gs.clientHeight / 2; return; }
  if (l < gs.scrollLeft) gs.scrollLeft = l - 16; else if (l + w > gs.scrollLeft + gs.clientWidth) gs.scrollLeft = l + w - gs.clientWidth + 16;
  if (t < gs.scrollTop) gs.scrollTop = t - 16; else if (t + h > gs.scrollTop + gs.clientHeight) gs.scrollTop = t + h - gs.clientHeight + 16;
}
svg.addEventListener("click", (e) => {
  const g = e.target.closest && e.target.closest(".gn");
  if (g) { rov = g.dataset.id; $$(".gn", svg).forEach((x) => { x.tabIndex = x === g ? 0 : -1; }); activate(g.dataset.id, g); }
  else if (sel || cpOn) clearSel();
});
function focusNode(id) {
  if (!nodeEl[id] || !pos[id]) return;
  if (rov && nodeEl[rov]) nodeEl[rov].tabIndex = -1;
  rov = id; nodeEl[id].tabIndex = 0; nodeEl[id].focus({ preventScroll: true }); reveal(id, false);
}
function neighbour(id, key) {
  const p = pos[id];
  const nearest = (ids) => ids.filter((x) => pos[x] && (view.show[x] || view.small[x])).sort((a, b) => Math.abs(pos[a][1] - p[1]) - Math.abs(pos[b][1] - p[1]))[0];
  if (key === "ArrowLeft") return nearest(TODOS[id].needs);
  if (key === "ArrowRight") return nearest(UNL[id].filter((x) => view.show[x]));
  const same = ORDER.filter((x) => pos[x] && Math.abs(pos[x][0] + pos[x][2] - (p[0] + p[2])) < 1).sort((a, b) => pos[a][1] - pos[b][1]);
  const i = same.indexOf(id);
  return key === "ArrowUp" ? same[i - 1] : same[i + 1];
}
svg.addEventListener("keydown", (e) => {
  const g = e.target.closest && e.target.closest(".gn");
  if (!g) return;
  const id = g.dataset.id;
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(id, g); return; }
  if (e.key === "Escape" && (sel || cpOn)) { e.preventDefault(); clearSel(); return; }
  if (!/^Arrow(Left|Right|Up|Down)$/.test(e.key)) return;
  e.preventDefault();
  const to = neighbour(id, e.key);
  if (to) focusNode(to);
});

// the longest unfinished chain
$("#gchain").addEventListener("click", () => {
  const ch = CHAIN;
  if (!ch.length) { sumEl.textContent = "Every todo is done, so no chain is left."; return; }
  F.track = "all"; F.state = "all"; F.hideDone = true; hideBefore = true; hideAuto = false;
  if (tableOn) setTable(false);
  syncPills(); applyLayout();
  sel = null; cpOn = true; paint();
  describe();
  focusNode(ch[0]); reveal(ch[0], true);
});

// find a todo
const matchList = (q) => {
  q = q.trim().toLowerCase();
  if (!q) return [];
  const exact = ORDER.filter((id) => id.toLowerCase() === q);
  return [...exact, ...ORDER.filter((id) => !exact.includes(id) && (id + " " + TODOS[id].title).toLowerCase().includes(q))];
};
function showMatch() {
  const id = matches[matchAt];
  if (!id || !TODOS[id].on) { foundEl.textContent = $("#gq").value.trim() ? "No todo matches." : ""; return; }
  let note = "";
  if (!pos[id]) {
    F.track = "all"; F.state = "all";
    if (TODOS[id].state === "done") { F.hideDone = false; hideBefore = false; hideAuto = false; }
    syncPills(); applyLayout();
    note = " The filters were reset to show it.";
  }
  if (tableOn) { renderTable(); }
  select(id, { scroll: true });
  if (rov && nodeEl[rov]) nodeEl[rov].tabIndex = -1;
  rov = id; nodeEl[id].tabIndex = 0;
  foundEl.textContent = (matches.length > 1 ? "Match " + (matchAt + 1) + " of " + matches.length + ": " : "") + id + "." + note + (matches.length > 1 ? " Press Enter for the next." : "");
}
$("#gq").addEventListener("input", (e) => { matches = matchList(e.target.value); matchAt = 0; showMatch(); });
$("#gq").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  if (matches.length > 1) matchAt = (matchAt + 1) % matches.length;
  showMatch();
});

// the table: the same relationships as text, for the keyboard and for screen readers
function renderTable() {
  const rows = ORDER.filter((id) => view.show[id]);
  $("#gtable").innerHTML = '<table class="rt"><caption class="small muted">' + plural(rows.length, "todo", "todos") + ". Each todo with what it needs and what it unlocks. Every chip opens the todo.</caption><thead><tr><th scope=\"col\">Todo</th><th scope=\"col\">State</th><th scope=\"col\">Needs</th><th scope=\"col\">Unlocks</th></tr></thead><tbody>" +
    rows.map((id) => {
      const t = TODOS[id];
      return '<tr><th scope="row" data-label="Todo">' + chip(id) + ' <span class="rtl">' + esc(t.title) + '</span></th><td data-label="State">' + esc(LABEL[t.state]) + '</td><td data-label="Needs">' + chipRow(t.needs) + '</td><td data-label="Unlocks">' + chipRow(UNL[id]) + "</td></tr>";
    }).join("") + "</tbody></table>";
}
function setTable(on) {
  tableOn = on;
  pressed($("#gtable-toggle"), on);
  $("#gtable").hidden = !on; $("#gview").hidden = on;
  $$(".gz").forEach((b) => { b.disabled = on; });
  if (on) renderTable();
}
$("#gtable-toggle").addEventListener("click", () => { setTable(!tableOn); if (!tableOn) { userZoom = false; resetZoom(); } });
if (matchMedia("(max-width:760px)").matches) $("#gfilters").open = false;

// ---- answer boxes: kept in this browser, and copied as text for the manager --------------------------------------------------
const DECISIONS = DATA.answers;
const out = $("#answers-out");
if (out) {
  const KEY = DATA.storageKey;
  const copied = $("#copied"), keep = $("#keep"), undoBtn = $("#undo-clear");
  const clean = (v) => { // keep only well-formed stored answers
    const r = Object.create(null);
    if (v && typeof v === "object" && !Array.isArray(v)) for (const k of Object.keys(v)) { const s = v[k]; if (s && typeof s === "object") r[k] = { choice: typeof s.choice === "string" ? s.choice : "", note: typeof s.note === "string" ? s.note : "" }; }
    return r;
  };
  let saved = Object.create(null), undo = null;
  try { saved = clean(JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (e) { saved = Object.create(null); }
  const persist = () => {
    try { localStorage.setItem(KEY, JSON.stringify(saved)); keep.textContent = ""; }
    catch (e) { keep.textContent = "Your answers are not being saved in this browser. Copy them before you close this page."; }
  };
  const text = () => {
    const lines = DECISIONS.flatMap((d) => {
      const s = saved[d.id] || {};
      const choice = d.o.includes(s.choice) ? s.choice : "";
      const note = (s.note || "").trim().replace(/\s*\n\s*/g, "\n    ");
      const a = [choice, note].filter(Boolean).join(" - ");
      return a ? ["- " + d.id + ": " + d.q, "  Answer: " + a] : [];
    });
    return lines.length ? "# My answers to the open decisions\n" + lines.join("\n") : "";
  };
  const show = () => { out.value = text() || "(no answers yet)"; };
  const changed = () => { persist(); undo = null; undoBtn.hidden = true; copied.textContent = ""; show(); };
  const fill = () => {
    $$(".dec").forEach((dec) => {
      const s = saved[dec.dataset.id] || {};
      dec.querySelector("textarea").value = s.note || "";
      dec.querySelectorAll("input[type=radio]").forEach((r) => { r.checked = r.value === s.choice; });
    });
    show();
  };
  $$(".dec").forEach((dec) => {
    const id = dec.dataset.id, d = DECISIONS.find((x) => x.id === id), note = dec.querySelector("textarea"), agree = dec.querySelector("[data-agree]");
    const get = () => saved[id] || { choice: "", note: "" };
    dec.querySelectorAll("input[type=radio]").forEach((r) => r.addEventListener("change", () => { saved[id] = { choice: r.value, note: get().note }; changed(); }));
    note.addEventListener("input", () => { saved[id] = { choice: get().choice, note: note.value }; changed(); });
    if (agree) agree.addEventListener("click", () => { // adds to what you typed, and drops the option you picked, so the two cannot disagree
      const line = "Agree with the recommendation: " + d.r, typed = note.value.trim();
      if (!typed.includes(line)) note.value = typed ? typed + "\n" + line : line;
      dec.querySelectorAll("input[type=radio]").forEach((r) => { r.checked = false; });
      saved[id] = { choice: "", note: note.value }; changed();
    });
  });
  $("#clear-answers").addEventListener("click", () => {
    if (!Object.keys(saved).length) { copied.textContent = "There is nothing to clear."; return; }
    undo = saved; saved = Object.create(null); persist(); fill(); undoBtn.hidden = false; copied.textContent = "Cleared.";
  });
  undoBtn.addEventListener("click", () => { if (undo) { saved = undo; undo = null; persist(); fill(); } undoBtn.hidden = true; $("#clear-answers").focus(); copied.textContent = "Your answers are back."; });
  $("#copy-answers").addEventListener("click", async () => {
    const t = text();
    if (!t) { copied.textContent = "Nothing to copy yet."; return; }
    try { await navigator.clipboard.writeText(t); copied.textContent = "Copied." + (DATA.managerName ? " Paste it to " + DATA.managerName + "." : ""); }
    catch (e) { out.focus(); out.select(); copied.textContent = "Copy was blocked. The text is selected: press Ctrl+C or Cmd+C."; }
  });
  persist(); fill();
}

// ---- the time control ----------------------------------------------------------------------------------------------------------
// A step is a commit of main that changed the board (see SN above), and the last one is always "now". loadStep() rewrites TODOS for
// a step, and showStep() paints everything that follows it: the header, the board, the graph and the control itself.
// Nothing here writes to localStorage; the step lives in the hash only (#board&t=abc1234).
const MARK = bare({}); // id -> "new" or "done", for the step against the one before it
let sliderSay = 0, graphStale = false, playing = false, timer = 0, speed = 2, tnote = "", quietTimer = 0, CHART = null;
const QUIET = ["shown", "gsum", "gfound", "gzoom"]; // live regions that would repeat at every step, so they go quiet while the step changes
const quiet = (on) => QUIET.forEach((id) => { const e = document.getElementById(id); if (e) e.setAttribute("aria-live", on ? "off" : "polite"); });
const pcOf = (n, total) => (total ? Math.round((n / total) * 100) : 0);
const fmtAt = (a) => a.replace("T", " ") + " UTC";
const has = (k, id) => IDX[id] !== undefined && SN[k].st[IDX[id]] !== "-";

function computeChain() { // the same walk as the build: the longest line of not-done todos, each needing the one before it
  const len = new Map(), via = new Map(), busy = new Set();
  const walk = (id) => {
    if (len.has(id)) return len.get(id);
    if (busy.has(id)) return 0;
    busy.add(id);
    let best = 0, from = null;
    for (const d of TODOS[id].needs) {
      if (TODOS[d].state === "done") continue;
      const l = walk(d);
      if (l > best) { best = l; from = d; }
    }
    busy.delete(id); len.set(id, best + 1); via.set(id, from);
    return best + 1;
  };
  let end = null;
  for (const id of ORDER) if (TODOS[id].state !== "done" && (end === null || walk(id) > walk(end))) end = id;
  const ids = [];
  for (let id = end; id; id = via.get(id)) ids.unshift(id);
  return ids;
}
function loadStep(k) {
  const S = SN[k];
  if (k === LAST) {
    ORDER = DATA.order; CHAIN = DATA.chain;
    for (const id of ALL) { const t = TODOS[id], l = LIVE[id]; t.on = Boolean(l); if (l) Object.assign(t, l); }
  } else {
    ORDER = [];
    for (const id of ALL) {
      const t = TODOS[id], c = S.st[IDX[id]];
      t.on = c !== "-";
      if (!t.on) continue;
      ORDER.push(id);
      const deps = S.deps[id] || [];
      t.state = LETTER[c]; t.title = S.title[id] || ""; t.size = S.size[id] || "";
      t.needs = deps.filter((d) => has(k, d)); t.missing = deps.filter((d) => !has(k, d));
    }
  }
  rebuildUnl();
  if (k !== LAST) CHAIN = computeChain();
  for (const id of Object.keys(MARK)) delete MARK[id];
  if (k > 0) for (const id of ALL) {
    const a = SN[k - 1].st[IDX[id]], b = S.st[IDX[id]];
    if (b !== "-" && a === "-") MARK[id] = "new";
    else if (b === "d" && a !== "d" && a !== "-") MARK[id] = "done";
  }
}

// What changed in this step, as a list of short phrases.
function changeParts(k) {
  const S = SN[k];
  if (k === 0) return ["first step, with " + plural(ORDER.length, "todo", "todos")];
  const P = SN[k - 1], out = [];
  const A = { added: [], removed: [], d: [], p: [], r: [], o: [], w: [], renamed: [], resized: [], deps: [] };
  const same = (x, y) => JSON.stringify(x || []) === JSON.stringify(y || []);
  for (const id of ALL) {
    const a = P.st[IDX[id]], b = S.st[IDX[id]];
    if (a === "-" && b === "-") continue;
    if (a === "-") { A.added.push(id); continue; }
    if (b === "-") { A.removed.push(id); continue; }
    if (a !== b) A[b].push(id);
    if (P.title[id] !== S.title[id]) A.renamed.push(id);
    if ((P.size[id] || "") !== (S.size[id] || "")) A.resized.push(id);
    if (!same(P.deps[id], S.deps[id])) A.deps.push(id);
  }
  const names = (ids) => (ids.length > 6 ? ids.slice(0, 6).join(", ") + " and " + (ids.length - 6) + " more" : ids.join(", "));
  const add = (ids, text) => { if (ids.length) out.push(names(ids) + " " + text); };
  add(A.d, "moved to done"); add(A.added, "added"); add(A.p, "moved to in progress"); add(A.r, "now ready"); add(A.o, "now waiting on you"); add(A.w, "now waiting on others");
  add(A.removed, "removed"); add(A.renamed, "renamed"); add(A.resized, "changed size"); add(A.deps, "changed dependencies");
  if (P.o !== S.o || P.n !== S.n) out.push("decisions: " + S.o + " open and " + S.n + " answered, before " + P.o + " and " + P.n);
  return out.length ? out : ["nothing that this page shows"];
}

// ---- the header, the board and the graph follow the step -----------------------------------------------------------------------
const counts = () => { const c = { doing: 0, owner: 0, ready: 0, waiting: 0, done: 0 }; for (const id of ORDER) c[TODOS[id].state]++; return c; };
function statsHtml(c, total, time) {
  const m = { done: ["ok", "done"], doing: ["primary", "in progress"], owner: ["attn", time ? "waiting on you" : "need " + esc(DATA.ownerLabel)], ready: ["", "ready"], waiting: ["", "waiting"] };
  return (time ? ["done", "doing", "owner", "ready", "waiting"] : ["doing", "owner", "ready", "waiting", "done"])
    .map((k) => '<span class="chip' + (m[k][0] ? " " + m[k][0] : "") + '">' + c[k] + " " + m[k][1] + " (" + pcOf(c[k], total) + "%)</span>").join("");
}
function renderHeader() {
  const c = counts(), total = ORDER.length, p = pcOf(c.done, total), bar = $("#h-bar");
  $("#h-done").innerHTML = "<strong>" + c.done + " of " + total + " done</strong> (" + p + "%)";
  bar.setAttribute("aria-valuenow", c.done); bar.setAttribute("aria-valuemax", total); bar.firstElementChild.style.width = p + "%";
  $("#h-stats").innerHTML = statsHtml(c, total, false);
  $("#tab-board .chip").textContent = total;
}
const KEEP = { cols: cols.map((c) => c.innerHTML), tracks: $(".tracks").innerHTML };
function cardPast(id) {
  const t = TODOS[id], href = esc("#todo=" + id + tsuf());
  const wait = t.needs.filter((d) => TODOS[d].state !== "done"), waits = wait.length || t.missing.length
    ? '<p class="small muted">Waits on: ' + wait.map(chip).join(" ") + (wait.length && t.missing.length ? " " : "") + t.missing.map((d) => '<span class="mono">' + esc(d) + "</span>").join(" ") + "</p>" : "";
  return '<details class="todo" data-track="' + esc(t.track) + '" data-text="' + esc((id + " " + t.title).toLowerCase()) + '"><summary><span class="mono id">' + esc(id) + '</span><a class="ttl" href="' + href + '">' + esc(t.title) + '</a><span class="meta"><span class="chip">' + esc(t.size || "?") + "</span></span></summary>" +
    '<div class="body">' + waits + '<p class="small"><a href="' + href + '">Read the details</a></p></div></details>';
}
function renderBoard() {
  const past = step !== LAST, total = ORDER.length;
  if (!past) { cols.forEach((c, i) => { c.innerHTML = KEEP.cols[i]; }); $(".tracks").innerHTML = KEEP.tracks; }
  else {
    cols.forEach((c, i) => {
      const [key, title, hint] = DATA.cols[i], ids = ORDER.filter((id) => TODOS[id].state === key);
      const tone = key === "doing" ? "primary" : key === "owner" ? "attn" : key === "done" ? "ok" : "", lab = ids.length + " · " + pcOf(ids.length, total) + "%";
      c.innerHTML = "<summary><h2>" + esc(title) + '</h2><span class="chip ' + tone + ' count" data-total="' + ids.length + '" data-label="' + lab + '">' + lab + '</span></summary><p class="small muted hint">' + esc(hint) + "</p>" + (ids.length ? ids.map(cardPast).join("") : '<p class="small muted empty">Nothing here.</p>');
    });
    // Keep this card markup in step with trackStats in the build script.
    $(".tracks").innerHTML = Object.keys(DATA.track).map((k) => {
      const items = ORDER.filter((id) => TODOS[id].track === k), d = items.filter((id) => TODOS[id].state === "done").length, g = items.filter((id) => TODOS[id].state === "doing").length, p = pcOf(d, items.length), name = DATA.track[k];
      return '<div class="card trk"><div class="small"><button type="button" class="track-name" data-trackcard="' + esc(k) + '" aria-pressed="false"><strong>' + esc(name) + '</strong></button></div><div class="small">' + d + " of " + items.length + " done (" + p + "%)" + (g ? ", " + g + " in progress" : "") + '</div><div class="progress" role="progressbar" aria-valuenow="' + d + '" aria-valuemin="0" aria-valuemax="' + items.length + '" aria-label="' + esc(name) + ' done"><span style="width:' + p + '%"></span></div></div>';
    }).join("");
  }
  $$(".todo", board).forEach((el) => {
    $$(".nmk", el).forEach((x) => x.remove());
    const m = MARK[el.querySelector(".id").textContent];
    if (m) el.querySelector(".meta").insertAdjacentHTML("afterbegin", m === "new" ? '<span class="chip primary nmk">new</span>' : '<span class="chip ok nmk">just done</span>');
  });
  $("#live-panels").hidden = past;
  applyBoard(true);
}

// ---- the control itself ------------------------------------------------------------------------------------------------------------
const TC = H ? { box: $("#time"), slider: $("#tslider"), label: $("#tlabel"), count: $("#tcount"), change: $("#tchange"), note: $("#tnote"), msg: $("#tmsg"), back: $("#tback"), fwd: $("#tfwd"), play: $("#tplay"), now: $("#tnow"), banner: $("#pastbanner"), bmsg: $("#pastmsg"), q: $("#qnote") || {}, qmsg: $("#qmsg") || {}, strip: $("#strip"), sin: $("#sin"), mark: $("#tmark"), dot: $("#tdot") } : null;
const flag = (el, on) => el.setAttribute("aria-disabled", String(on));
const stepText = (k) => (k === LAST ? "Now" : "Step " + (k + 1) + " of " + SN.length);
function labelText() {
  const S = SN[step];
  return step === LAST
    ? "Now (step " + SN.length + " of " + SN.length + "): the live board, with the claims on branches. Branch " + DATA.main + " is at " + S.sha + ", " + fmtAt(S.at) + ": " + S.sub
    : "Step " + (step + 1) + " of " + SN.length + ": " + fmtAt(S.at) + ", " + S.sha + ", " + S.sub;
}
function summaryText() { // for a screen reader, once per manual step and when Play stops
  const c = counts();
  return labelText() + ". " + c.done + " done, " + c.doing + " in progress, " + c.owner + " waiting on you, " + c.ready + " ready, " + c.waiting + " waiting. What changed in this step: " + changeParts(step).join("; ") + ".";
}
function setNote(text) { TC.note.textContent = text; const q = $("#qtnote"); if (q) q.textContent = text; }
function say(text) {
  const m = panel.hidden ? TC.msg : $("#pmsg"); // the page behind the panel is inert, so its live region is silent
  m.textContent = "";
  setTimeout(() => { m.textContent = text; }, 40);
}
function drawChart() {
  const n = SN.length, top = 5, bot = 51;
  const tot = SN.map((s) => [...s.st].filter((c) => c !== "-").length), dn = SN.map((s) => [...s.st].filter((c) => c === "d").length), max = Math.max(1, ...tot);
  const X = (i) => (n > 1 ? (i / (n - 1)) * 1000 : 0), Y = (v) => bot - (v / max) * (bot - top);
  const path = (a) => a.map((v, i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(v).toFixed(1)).join("");
  $("#tchart").innerHTML = '<path class="tl-fill" d="' + path(dn) + "L1000 " + bot + "L0 " + bot + 'Z"/><path class="tl-all" d="' + path(tot) + '"/><path class="tl-done" d="' + path(dn) + '"/>';
  CHART = { dn, Y };
  $("#tfirst").textContent = fmtAt(SN[0].at);
}
function updateControl() {
  const past = step !== LAST, S = SN[step], c = counts(), frac = LAST ? step / LAST : 1;
  TC.slider.value = String(step);
  const sub = S.sub.length > 60 ? S.sub.slice(0, 59) + "…" : S.sub;
  TC.slider.setAttribute("aria-valuetext", (step === LAST ? "Now, step " : "Step ") + (step + 1) + " of " + SN.length + ", " + fmtAt(S.at) + ": " + sub);
  TC.label.textContent = labelText();
  TC.count.innerHTML = statsHtml(c, ORDER.length, true);
  TC.change.textContent = "What changed in this step: " + changeParts(step).join("; ") + ".";
  setNote(tnote);
  flag(TC.back, step === 0); flag(TC.fwd, step === LAST); flag(TC.now, !past);
  TC.play.textContent = playing ? "Pause" : step === LAST ? "Replay" : "Play";
  TC.banner.hidden = !past;
  TC.bmsg.textContent = past ? "Viewing the board as of " + fmtAt(S.at) + " (" + S.sha + "): " + S.sub + ". This is a past state; nothing here can change." : "";
  TC.q.hidden = !past;
  TC.qmsg.textContent = past ? "Viewing the board as of " + fmtAt(S.at) + " (" + S.sha + "): " + S.sub + ". This is a past state; nothing here can change. This tab always shows today's questions. At that step, " + S.o + " decisions were open and " + S.n + " were answered." : "";
  TC.mark.style.left = frac * 100 + "%"; TC.dot.style.left = frac * 100 + "%"; TC.dot.style.top = (CHART.Y(CHART.dn[step]) / 56) * 100 + "%";
  document.title = past ? "Todo board as of " + S.at.slice(0, 10) + " (" + S.sha + ")" : DATA.title;
}
function showStep() {
  renderHeader(); renderBoard();
  if (curTab === "graph" && shownOnce) applyLayout(); else graphStale = true;
  if (TC) updateControl();
}
function setStep(k, o) {
  o = o || {};
  k = Math.max(0, Math.min(LAST, k));
  if (k === step && !o.force) return;
  step = k; tnote = "";
  if (!playing) quiet(true);
  loadStep(k);
  // Until you choose, done todos are hidden at Now and shown at a past step, so that the boxes stay where they are while the slider moves.
  if (hideAuto && F.state !== "done" && F.hideDone !== (k === LAST)) { F.hideDone = k === LAST; hideBefore = F.hideDone; syncPills(); }
  showStep();
  if (!playing) { clearTimeout(quietTimer); quietTimer = setTimeout(() => { if (!playing) quiet(false); }, 300); }
  if (o.say) say(summaryText());
  if (o.hash !== false && !playing) syncHash();
}
function stopPlay(announce) {
  if (!playing) return;
  playing = false; clearInterval(timer);
  TC.play.textContent = step === LAST ? "Replay" : "Play";
  clearTimeout(quietTimer); quietTimer = setTimeout(() => quiet(false), 300);
  syncHash();
  if (announce) say((step === LAST ? "Reached Now. Playback stopped. " : "Paused. ") + summaryText());
}
function tick() {
  if (step >= LAST) { stopPlay(true); return; }
  setStep(step + 1, { hash: false });
  if (step >= LAST) stopPlay(true);
}
function startPlay() {
  if (playing) return;
  if (step === LAST) setStep(0, { hash: false });
  playing = true; quiet(true);
  TC.play.textContent = "Pause";
  timer = setInterval(tick, 1000 / speed);
}
function toNow(from) { // from: the element that asked, which may be hidden by the time Now is shown
  stopPlay(false);
  setStep(LAST, { say: true });
  if (from === "tab") { const t = $("[role=tab][aria-selected=true]"); if (t) t.focus(); }
}
if (TC) {
  TC.slider.max = String(LAST);
  drawChart(); updateControl();
  TC.slider.addEventListener("input", () => { stopPlay(false); setStep(Number(TC.slider.value)); });
  // a keyboard step, or the end of a drag, is announced once, after a short pause so that a held key does not speak at every step
  TC.slider.addEventListener("change", () => { clearTimeout(sliderSay); sliderSay = setTimeout(() => { if (!playing) say(summaryText()); }, 350); });
  TC.back.addEventListener("click", () => { stopPlay(false); if (step === 0) say("This is the first step."); else setStep(step - 1, { say: true }); });
  TC.fwd.addEventListener("click", () => { stopPlay(false); if (step === LAST) say("This is Now, the last step."); else setStep(step + 1, { say: true }); });
  TC.play.addEventListener("click", () => { if (playing) stopPlay(true); else startPlay(); });
  TC.now.addEventListener("click", () => { if (step !== LAST) toNow(false); });
  if ($("#qnow")) $("#qnow").addEventListener("click", () => toNow("tab"));
  $$("[data-speed]", TC.box).forEach((b) => b.addEventListener("click", () => {
    speed = Number(b.dataset.speed);
    $$("[data-speed]", TC.box).forEach((x) => pressed(x, x === b));
    if (playing) { clearInterval(timer); timer = setInterval(tick, 1000 / speed); }
  }));
  // the strip: click or drag to jump
  let dragging = false;
  const fromX = (x) => { const r = TC.sin.getBoundingClientRect(); return Math.round(Math.min(1, Math.max(0, (x - r.left) / (r.width || 1))) * LAST); };
  TC.strip.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    dragging = true; stopPlay(false);
    try { TC.strip.setPointerCapture(e.pointerId); } catch (x) { /* a synthetic pointer cannot be captured */ }
    setStep(fromX(e.clientX), { hash: false });
  });
  TC.strip.addEventListener("pointermove", (e) => { if (dragging) setStep(fromX(e.clientX), { hash: false }); });
  const release = () => { if (!dragging) return; dragging = false; syncHash(); say(summaryText()); };
  TC.strip.addEventListener("pointerup", release);
  TC.strip.addEventListener("pointercancel", release);
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopPlay(true); });
}
// The step is part of the hash: #board&t=abc1234, #graph&t=abc1234, #todo=T5a&t=abc1234, or #t=abc1234 on the tab that shows.
// No t, or t=now, means Now. A step is written with replaceState, so stepping does not fill the history.
function tsuf() { return H && step !== LAST ? "&t=" + SN[step].sha : ""; }
function syncHash() {
  if (!H) return;
  const h = !panel.hidden && openId ? "#todo=" + openId + tsuf() : "#" + curTab + tsuf();
  if (location.hash === h || (step === LAST && !/(^|&)t=/.test(location.hash))) return;
  try { history.replaceState(history.state, "", h); } catch (e) { /* some browsers refuse on file: pages */ }
}
function stepOf(q) { // a step for the text after t=; -1 when none matches, -2 when several do
  if (q === null || q === "" || q === "now") return LAST;
  q = q.toLowerCase();
  if (!/^[0-9a-f]{4,40}$/.test(q)) return -1;
  const hits = SN.map((s, k) => k).filter((k) => k < LAST && SN[k].sha.startsWith(q.slice(0, 7)));
  if (hits.length > 1) return -2;
  return hits.length ? hits[0] : (SN[LAST].sha.startsWith(q.slice(0, 7)) ? LAST : -1);
}
function applyT(q) {
  if (!H) return;
  let k = stepOf(q);
  const miss = k < 0, many = k === -2;
  if (miss) k = LAST;
  if (k !== step) setStep(k, { hash: false });
  if (miss) { tnote = (many ? "More than one step starts with t=" + q.slice(0, 40) + ", so use more characters. The board shows Now." : "No step matches t=" + q.slice(0, 40) + ", so the board shows Now."); setNote(tnote); }
}

// ---- the colour mode switch (only when the project has both a light and a dark mode) ------------------------------------------
{
  const buttons = $$("[data-mode]"), cfg = DATA.modeSwitch;
  if (buttons.length && cfg) {
    const KEY = DATA.storageKey + "-mode", doc = document.documentElement;
    const apply = (m) => {
      if (cfg.kind === "class") { doc.classList.remove(cfg.dark, cfg.light); if (m !== "system") doc.classList.add(m === "dark" ? cfg.dark : cfg.light); }
      else if (m === "system") doc.removeAttribute(cfg.name);
      else doc.setAttribute(cfg.name, m === "dark" ? cfg.dark : cfg.light);
      buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === m)));
    };
    let saved = "system";
    try { const v = localStorage.getItem(KEY); if (v === "light" || v === "dark") saved = v; } catch (e) { /* storage blocked: the choice lasts for this visit */ }
    apply(saved);
    buttons.forEach((b) => b.addEventListener("click", () => {
      apply(b.dataset.mode);
      try { if (b.dataset.mode === "system") localStorage.removeItem(KEY); else localStorage.setItem(KEY, b.dataset.mode); } catch (e) { /* not kept */ }
    }));
  }
}

// ---- start --------------------------------------------------------------------------------------------------------------------
window.addEventListener("hashchange", route);
window.addEventListener("resize", () => { if (curTab === "graph" && shownOnce && !userZoom && !tableOn) resetZoom(); });
{
  const h = parseHash(location.hash);
  if (H) { TC.box.hidden = curTab === "questions"; if (h.t !== null) applyT(h.t); }
  if (h.tab) pick(h.tab);
  else if (curTab === "graph") graphShown();
  route();
}
`;
const script = CLIENT.replace("/*SHARED*/", () => SHARED);
if (/<\/script|<!--/i.test(script)) throw new Error("The page script holds a sequence that would end its script element.");

// ---- the time control ----------------------------------------------------------------------------------------------------
// The banner sits inside the time control, below its buttons, so that nothing above it moves when a past step is chosen.
const pastBanner = `<section id="pastbanner" class="banner past" hidden><p id="pastmsg"></p></section>`;
const timeControl = `<section id="time" class="card time" aria-labelledby="time-h" hidden>
<h2 id="time-h" class="vh">Time: walk through the history of the board</h2>
<div class="track" id="ttrack"><div class="strip" id="strip" aria-hidden="true"><div class="sin" id="sin"><svg id="tchart" viewBox="0 0 1000 56" preserveAspectRatio="none" focusable="false"></svg><i class="tnowline"></i><i class="tmark" id="tmark"></i><i class="tdot" id="tdot"></i></div></div>
<input type="range" id="tslider" min="0" max="0" step="1" value="0" aria-label="Step in the history of ${esc(MAIN)}"></div>
<div class="tends small muted" aria-hidden="true"><span id="tfirst"></span><span>Now</span></div>
<div class="row tctl"><button type="button" class="btn outline sm" id="tback">Back</button><button type="button" class="btn sm" id="tplay">Play</button><button type="button" class="btn outline sm" id="tfwd">Forward</button>
<span class="speed" role="group" aria-label="Play speed"><button type="button" class="pill" data-speed="1" aria-pressed="false">Slow</button><button type="button" class="pill" data-speed="2" aria-pressed="true">Normal</button><button type="button" class="pill" data-speed="4" aria-pressed="false">Fast</button></span>
<button type="button" class="btn outline sm" id="tnow" aria-disabled="true">Back to now</button></div>
${pastBanner}
<p id="tlabel" class="tlabel"></p>
<p id="tcount" class="stats"></p>
<p id="tchange" class="small"></p>
<p id="tnote" class="small attn-text"></p>
<details class="tabout"><summary class="small">About these steps</summary><p class="small muted">Each step is a commit of ${esc(MAIN)} that changed the board: the todos and their folders, a title, a size, a dependency, or the number of decisions. The line on the strip is the number of done todos (green) out of all todos (dashed), step by step. Old steps read the todo files of that commit and use today's list of owner todos. Claims on branches, the sessions and the recent merges show only at Now. On the Relationships tab, a past step shows the done todos as well, so every box keeps its place while the slider moves; the Hide done todos button changes that.</p></details>
<p id="tmsg" class="vh" role="status" aria-live="polite"></p>
</section>`;

// In live mode the page polls a sidecar script (board.live.js, next to the page) that sets window.__boardBuild. A different value
// means the page was rebuilt, so it reloads. A <script> element is used because a page opened from a file: cannot fetch().
const buildId = Date.now().toString(36);
const liveFile = join(dirname(out), basename(out, ".html") + ".live.js");
const liveScript = live ? `<script>
(() => {
  const ID = ${JSON.stringify(buildId)}, SIDE = ${JSON.stringify(basename(liveFile))};
  let busy = false;
  setInterval(() => {
    if (busy || document.hidden) return;
    const playing = document.getElementById("tplay") && document.getElementById("tplay").textContent === "Pause";
    if (playing) return;
    busy = true;
    const s = document.createElement("script");
    s.src = SIDE + "?" + Date.now();
    s.onload = () => { busy = false; s.remove(); if (window.__boardBuild && window.__boardBuild !== ID) location.reload(); };
    s.onerror = () => { busy = false; s.remove(); };
    document.head.appendChild(s);
  }, 2000);
})();
</script>` : "";

// A project with both a light and a dark mode gets a switch (Light, Dark, System). The choice is kept in the browser under
// <storageKey>-mode, and applied before the page paints. The mode is set on <html> by the project's own convention (theme.modeSwitch).
const bothModes = theme.modes.light && theme.modes.dark;
const modeHtml = bothModes ? `<div class="modesw" role="group" aria-label="Colour mode"><button type="button" class="pill" data-mode="light" aria-pressed="false">Light</button><button type="button" class="pill" data-mode="dark" aria-pressed="false">Dark</button><button type="button" class="pill" data-mode="system" aria-pressed="true">System</button></div>` : "";
const modeBoot = bothModes ? `<script>(function(){try{var m=localStorage.getItem(${JSON.stringify(CFG.storageKey + "-mode")}),r=document.documentElement,c=${JSON.stringify(theme.modes.switch)};if(m==="light"||m==="dark"){if(c.kind==="class")r.classList.add(m==="dark"?c.dark:c.light);else r.setAttribute(c.name,m==="dark"?c.dark:c.light)}}catch(e){}})()</script>` : "";

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(CFG.projectName)}: todo board</title>
<link rel="icon" href="data:,">
<!-- Generated by scripts/build-todo-board.mjs. Do not edit. The page loads nothing from the network unless theme.fontStylesheet is set. -->
${modeBoot}
${fontLink}
<style>
${tokens}

*{box-sizing:border-box}
body{margin:0;background:var(--surface);color:var(--on-surface);font:var(--fw-body) 1rem/var(--lh) var(--font);letter-spacing:var(--ls)}
h1,h2,h3{font-family:var(--font-heading);font-weight:var(--fw-heading)}h1{font-size:var(--fs-h1);margin:0 0 .25rem}h2{font-size:var(--fs-h2);margin:0}h3{font-size:var(--fs-h3);margin:0 0 .35rem}p{margin:0 0 .5rem}
a{color:var(--primary)}:focus-visible{outline:var(--focus-w) solid var(--focus-color);outline-offset:var(--focus-offset);border-radius:var(--r-xs)}
.modesw{display:flex;gap:.4rem;flex-wrap:wrap;margin:.4rem 0 0}.mono{font-family:var(--font-mono)}.muted{color:var(--on-surface-variant)}.small{font-size:var(--fs-small)}
.vh{position:absolute!important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.wrap{max-width:1500px;margin:0 auto;padding:1.25rem 1rem 3rem}
.top{display:flex;gap:1rem;align-items:flex-end;justify-content:space-between;flex-wrap:wrap;margin-bottom:1rem}
.banner{background:var(--secondary-container);color:var(--on-secondary-container);border-radius:var(--r);padding:.75rem 1rem;margin-bottom:1rem}details.banner>summary{cursor:pointer}.banner ul{margin:.25rem 0 0;padding-left:1.1rem}
.chip{display:inline-flex;align-items:center;min-height:var(--chip-h);border-radius:var(--chip-radius);padding:.05rem var(--chip-px);font-size:var(--chip-fs);font-weight:var(--chip-fw);background:var(--surface-high);color:var(--on-surface)}
.chip.primary{background:var(--primary-container);color:var(--on-primary-container)}
.chip.attn{background:var(--secondary-container);color:var(--on-secondary-container)}
.chip.ok{background:var(--success-container);color:var(--on-success-container)}
.card{background:var(--surface-lowest);border:var(--card-border);border-radius:var(--card-radius);box-shadow:var(--card-shadow);padding:var(--card-pad)}
.progress{height:10px;background:var(--surface-highest);border-radius:99px;overflow:hidden;border:1px solid var(--outline-variant)}
.progress>span{display:block;height:100%;background:var(--primary)}
.stats{display:flex;gap:.5rem;flex-wrap:wrap;margin:.6rem 0 0}
.panels{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:1rem;margin:1rem 0}
.panels ul{margin:.25rem 0 0;padding-left:1.1rem}.panels li{margin-bottom:.35rem}
.panels .card a.mono{display:inline-flex;align-items:center;min-height:44px}
.tracks{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:1rem;margin:1rem 0}.trk{padding:.7rem 1rem}
.track-name{background:none;border:0;padding:0;margin:0;font:inherit;color:inherit;cursor:pointer;text-align:left;min-height:24px}.track-name:hover strong{text-decoration:underline}
.trk.active{outline:2px solid var(--primary);outline-offset:-1px}
.decs{list-style:none;margin:.75rem 0;padding:0}.dec{border:var(--card-border);border-radius:var(--r);padding:.8rem 1rem;margin-bottom:.75rem;background:var(--surface-low)}
.dec.flash,.answered li.flash{background:var(--primary-container);outline:2px solid var(--primary)}
.answered li{padding:.15rem .3rem;border-radius:var(--r-sm)}
.opts{border:0;padding:0;margin:.4rem 0}.opt{display:flex;gap:.5rem;align-items:flex-start;min-height:44px;padding:.2rem 0;cursor:pointer}.opt input{margin-top:.35rem}
textarea{font:inherit;font-size:var(--input-fs);width:100%;padding:.5rem var(--input-px);border:var(--input-border);border-radius:var(--input-radius);background:var(--surface-lowest);color:var(--on-surface)}
.row{display:flex;gap:.75rem;align-items:center;flex-wrap:wrap;margin:.5rem 0}
.btn{font:inherit;font-size:var(--btn-fs);font-weight:var(--btn-fw);border-radius:var(--btn-radius);padding:.25rem var(--btn-px);min-height:var(--btn-h);border:var(--btn-bw) solid transparent;cursor:pointer;background:var(--primary);color:var(--on-primary)}.btn.outline{background:transparent;color:var(--primary);border-color:var(--outline)}.btn.sm{padding:.25rem var(--btn-px);font-size:var(--btn-fs-sm)}
.btn:disabled{opacity:.45;cursor:default}
.answered{margin-top:.75rem}.answered summary{cursor:pointer;min-height:44px;display:flex;align-items:center;color:var(--primary);font-weight:var(--fw-strong)}
.dec,.opt,.answered li{overflow-wrap:anywhere}
.attn-text{color:var(--on-secondary-container);font-weight:var(--fw-strong)}.attn-text:empty{display:none}
.wide{grid-column:1/-1}.wide ul{columns:2 340px;column-gap:2rem}.wide li{break-inside:avoid}
.bar{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin:1rem 0 .25rem}
.pill{font:inherit;font-weight:var(--fw-strong);font-size:.9375rem;border:var(--input-border);background:var(--surface-lowest);color:var(--on-surface);border-radius:var(--chip-radius);padding:.3rem .8rem;min-height:36px;cursor:pointer;display:inline-flex;align-items:center;gap:.4rem}
.pill[aria-pressed=true]{background:var(--primary-container);color:var(--on-primary-container);border-color:var(--primary)}
.pill[aria-pressed=true]::before{content:"✓ "}
input[type=search]{font:inherit;font-size:var(--input-fs);padding:.4rem var(--input-px);min-height:var(--input-h);border:var(--input-border);border-radius:var(--input-radius);background:var(--surface-lowest);color:var(--on-surface);min-width:12rem}
#shown{margin:0 0 .75rem}
.board{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(300px,1fr);gap:1rem;overflow-x:auto;align-items:start;padding-bottom:.5rem}
.col{background:var(--surface-low);border:var(--card-border);border-radius:var(--r-lg);padding:.75rem}
.col>summary{display:flex;align-items:center;gap:.5rem;cursor:pointer;list-style:none;margin-bottom:.35rem;min-height:44px}
.col>summary::-webkit-details-marker{display:none}
.col>summary .chip{margin-left:auto}
.col>summary::after,.todo>summary::after{content:"▸";color:var(--on-surface-variant)}
.col[open]>summary::after,.todo[open]>summary::after{content:"▾"}
.col.doing{border-color:var(--primary)}.col.owner{border-color:var(--secondary)}
.hint{margin:0 0 .6rem}.empty{padding:.5rem .25rem}
.todo{background:var(--surface-lowest);border:var(--card-border);border-radius:var(--r);margin-bottom:.5rem}
.todo>summary{position:relative;min-height:44px;display:grid;grid-template-columns:auto 1fr;gap:.1rem .6rem;align-items:center;padding:.3rem 2rem .3rem .75rem;cursor:pointer;list-style:none}
.todo>summary::-webkit-details-marker{display:none}
.todo>summary::after{position:absolute;right:.75rem;top:.6rem}
.id{font-weight:var(--fw-strong);color:var(--primary);font-size:.875rem}.ttl{font-size:.9375rem;color:var(--on-surface);text-decoration:none;display:flex;align-items:center;min-height:44px}.ttl:hover{text-decoration:underline;color:var(--primary)}.meta{grid-column:2;display:flex;gap:.35rem;flex-wrap:wrap}
.todo .body{padding:0 .75rem .6rem}.todo .body a{display:inline-flex;align-items:center;min-height:44px}
.todo .body .tchip{min-height:32px}
.todo[hidden]{display:none}
footer{margin-top:1.5rem}
.tabs{display:flex;gap:.25rem;border-bottom:1px solid var(--outline-variant);margin:1rem 0;overflow-x:auto}
.tab{font:inherit;font-weight:var(--fw-strong);min-height:var(--tab-h);padding:.5rem 1rem;background:none;border:0;border-bottom:3px solid transparent;color:var(--on-surface-variant);cursor:pointer;display:inline-flex;gap:.5rem;align-items:center;white-space:nowrap}
.tab[aria-selected=true]{color:var(--primary);border-bottom-color:var(--primary)}
.tab:focus-visible{outline:var(--focus-w) solid var(--focus-color);outline-offset:-2px}
[role=tabpanel][hidden]{display:none}
/* states: a shape and a colour, never a colour alone */
.s-done{--sc:var(--success);--sf:var(--success-container)}
.s-doing{--sc:var(--primary);--sf:var(--primary-container)}
.s-owner{--sc:var(--secondary);--sf:var(--secondary-container)}
.s-ready{--sc:var(--primary);--sf:var(--surface-lowest)}
.s-waiting{--sc:var(--outline);--sf:var(--surface-high)}
.mk{width:1em;height:1em;flex:none;display:inline-block;vertical-align:-.15em;color:var(--sc)}
.tchip{background:var(--sf);border:1px solid var(--sc);gap:.3rem;text-decoration:none;color:var(--on-surface);min-height:28px}
a.tchip:hover{text-decoration:underline}
.tchip .mono{font-weight:var(--fw-strong)}
.lg{display:inline-flex;align-items:center;justify-content:center;min-width:2.2rem;max-width:4.2rem;height:1.6rem;padding:0 .35rem;border-radius:6px;border:1.5px solid var(--sc,var(--outline));background:var(--sf,var(--surface-lowest));font-size:.75rem;font-weight:var(--fw-bold)}
.s-waiting.lg,.lg.s-waiting{border-style:dashed}
.lg-small{--sc:var(--outline-variant);--sf:var(--surface-high)}.lg-small .mk{color:var(--success)}
.lg-sel{border:3px solid var(--on-surface);background:var(--surface-lowest)}
.lg-anc{border:3px solid var(--error);background:var(--surface-lowest);color:var(--error)}
.lg-desc{border:3px solid var(--primary);background:var(--surface-lowest);color:var(--primary)}
.lg-cp{border:3px dotted var(--on-surface);background:var(--surface-lowest)}
.legend{margin:1rem 0}.legend ul{list-style:none;margin:.4rem 0 0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:.4rem .75rem}.legend li{display:grid;grid-template-columns:4.2rem 1fr;gap:.5rem;align-items:center}.legend .lg{justify-self:start}
/* the Relationships tab */
.gintro{max-width:60rem;margin-bottom:.25rem}
.gtools .row{margin:.3rem 0}.gtop input{flex:1 1 10rem;max-width:20rem;min-width:0}
.gtools .bar{margin:.3rem 0}
.gfilters{margin:.1rem 0}.gfilters>summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:var(--fw-strong);color:var(--primary)}
.gsumrow{display:flex;gap:.75rem;align-items:center;flex-wrap:wrap;margin:.5rem 0}.gsum{margin:0;font-weight:var(--fw-strong);flex:1 1 20rem;min-height:1.5rem}.gsumbtn{margin:0}
.gview{position:relative;border:var(--card-border);border-radius:var(--r-lg);background:var(--surface-lowest);overflow:hidden}
.gzoomctl{position:absolute;z-index:2;right:1.1rem;top:.6rem;display:flex;flex-direction:column;gap:.3rem;align-items:flex-end}
.gzoomctl .btn{background:var(--surface-lowest);min-width:44px}.gzoomctl .small{background:var(--surface-lowest);border-radius:6px;padding:0 .35rem}
.gscroll{overflow:auto;height:min(72vh,780px);min-height:320px;cursor:grab;overscroll-behavior:contain}.gscroll.drag{cursor:grabbing;user-select:none}
.gsvg{display:block}
.gsvg text{font-family:var(--font);fill:var(--on-surface);pointer-events:none}
.gn{cursor:pointer;outline:none}
.gn .r{fill:var(--sf);stroke:var(--sc);stroke-width:2}
.gn.s-waiting .r{stroke-dasharray:6 4}
.gn .nid{font-family:var(--font-mono);font-weight:var(--fw-bold);font-size:13px}.gn .nsz{font-size:11px;fill:var(--on-surface-variant);font-weight:var(--fw-strong)}.gn .nt{font-size:12px;fill:var(--on-surface-variant)}
.gn .mk{color:var(--sc)}
.gn .sv,.gn.sm .fv{display:none}.gn.sm .sv{display:inline}
.gn.sm .r{fill:var(--surface-high);stroke:var(--outline-variant);stroke-dasharray:none}.gn.sm .nid{font-size:12px;fill:var(--on-surface-variant)}
.gn .hit{fill:transparent}
.gn .ring,.gn .fring{fill:none;stroke:transparent;stroke-width:3;pointer-events:none}
.gn:focus-visible .fring{stroke:var(--primary);stroke-width:3}
.gn.sel .ring{stroke:var(--on-surface);stroke-width:4}
.gn.anc .ring{stroke:var(--error)}.gn.desc .ring{stroke:var(--primary)}
.gn.cp .ring{stroke:var(--on-surface);stroke-dasharray:2 4;stroke-width:4;stroke-linecap:round}
.gn .badge{font-size:11px;font-weight:var(--fw-bold);fill:var(--on-surface)}.gn.anc .badge{fill:var(--error)}.gn.desc .badge{fill:var(--primary)}
.gn.gone,.ge.gone{display:none}
.ge{fill:none;stroke:var(--outline);stroke-width:1.4;opacity:.75;marker-end:url(#arr)}
.arrp{fill:var(--outline)}.arrp-a{fill:var(--error)}.arrp-d{fill:var(--primary)}.arrp-c{fill:var(--on-surface)}
.ge.anc{stroke:var(--error);stroke-width:2.8;opacity:1;marker-end:url(#arr-a)}
.ge.desc{stroke:var(--primary);stroke-width:2.8;opacity:1;marker-end:url(#arr-d)}
.ge.cp{stroke:var(--on-surface);stroke-width:3;opacity:1;stroke-dasharray:2 5;stroke-linecap:round;marker-end:url(#arr-c)}
.gsvg.hlmode .gn:not(.hl){opacity:.3}.gsvg.hlmode .ge:not(.hl){opacity:.12}
.ge{pointer-events:none}.gtable{overflow-x:auto}
.rt{border-collapse:collapse;width:100%}.rt caption{text-align:left;padding:.25rem 0}
.rt th,.rt td{text-align:left;vertical-align:top;padding:.45rem .6rem;border-bottom:1px solid var(--outline-variant)}
.rt thead th{background:var(--surface-low)}
.rt td .tchip,.rt th .tchip{margin:.15rem .1rem}
.rtl{margin-left:.3rem}
/* the time control: a strip that draws the history, and a slider under it */
.time{margin:0 0 1rem;padding:.7rem 1rem}.time[hidden],.banner.past[hidden]{display:none}
.time>p{margin:.25rem 0}.tabout>summary{cursor:pointer;min-height:44px;display:flex;align-items:center;color:var(--primary);font-weight:var(--fw-strong)}
.track{margin-top:.35rem}
.strip{position:relative;height:56px;cursor:pointer;touch-action:pan-y;user-select:none}
.sin{position:absolute;inset:0 16px;background:var(--surface-low);border-radius:var(--r-sm);overflow:hidden}
.sin svg{position:absolute;inset:0;width:100%;height:100%}
.tl-fill{fill:var(--success-container);opacity:.6;stroke:none}
.tl-all{fill:none;stroke:var(--outline);stroke-width:1.5;stroke-dasharray:4 3;vector-effect:non-scaling-stroke}
.tl-done{fill:none;stroke:var(--success);stroke-width:2.5;stroke-linejoin:round;vector-effect:non-scaling-stroke}
.tnowline{position:absolute;top:0;bottom:0;right:0;border-right:2px dashed var(--on-surface-variant)}
.tmark{position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:var(--primary)}
.tdot{position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:var(--primary);border:2px solid var(--surface-lowest)}
#tslider{display:block;width:100%;height:44px;margin:0;padding:0;background:transparent;-webkit-appearance:none;appearance:none;cursor:pointer}
#tslider::-webkit-slider-runnable-track{height:8px;background:var(--surface-highest);border-radius:99px;border:1px solid var(--outline-variant)}
#tslider::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:32px;height:32px;margin-top:-13px;border-radius:50%;background:var(--primary);border:3px solid var(--surface-lowest);box-shadow:0 0 0 1px var(--primary)}
#tslider::-moz-range-track{height:8px;background:var(--surface-highest);border-radius:99px;border:1px solid var(--outline-variant)}
#tslider::-moz-range-thumb{width:26px;height:26px;border-radius:50%;background:var(--primary);border:3px solid var(--surface-lowest);box-shadow:0 0 0 1px var(--primary)}
#tslider:focus-visible{outline:var(--focus-w) solid var(--focus-color);outline-offset:var(--focus-offset);border-radius:var(--r-sm)}
.tends{display:flex;justify-content:space-between;margin:0 .3rem}
.tctl{gap:.5rem;margin:.4rem 0}.speed{display:inline-flex;gap:.4rem;flex-wrap:wrap;margin-left:auto}.tctl #tnow{margin-left:.25rem}
.btn[aria-disabled=true]{opacity:.45;cursor:default}
#tplay{min-width:6rem}
.tlabel{margin:.4rem 0 .2rem;font-weight:var(--fw-strong);overflow-wrap:anywhere}
.time .stats{margin:.3rem 0}
.banner.past{background:var(--primary-container);color:var(--on-primary-container);border:2px solid var(--primary);font-weight:var(--fw-strong)}
.banner.past p{margin:0 0 .25rem;overflow-wrap:anywhere}.banner.past .row{margin:.25rem 0 0}.time .banner.past{margin:.4rem 0}
.nmk{font-size:.75rem}.panels[hidden]{display:none}
.pnote{background:var(--secondary-container);color:var(--on-secondary-container);border-radius:var(--r);padding:.5rem .8rem;margin:.5rem 0}
#qnote{margin-top:0}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;animation:none!important;scroll-behavior:auto!important}}
/* the detail panel */
.scrim{position:fixed;inset:0;z-index:40;background:color-mix(in srgb,var(--on-surface) 40%,transparent)}
.sheet{position:fixed;z-index:50;top:0;right:0;bottom:0;width:min(640px,100vw);display:flex;flex-direction:column;background:var(--surface);border-left:1px solid var(--outline-variant);box-shadow:var(--panel-shadow)}
.sheet[hidden],.scrim[hidden]{display:none}
.sheet:focus{outline:none}
.phead{display:flex;gap:.75rem;align-items:flex-start;justify-content:space-between;padding:.9rem 1rem .6rem;border-bottom:1px solid var(--outline-variant);background:var(--surface-lowest)}
.ptitle{font-size:1.15rem;line-height:1.3;margin:0;overflow-wrap:anywhere}.ptitle .mono{color:var(--primary)}
.pbody{overflow:auto;padding:.75rem 1rem 2rem;overscroll-behavior:contain;flex:1}
.pbody section{margin:1.1rem 0}.pbody h3{font-size:1.05rem;display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;border-bottom:1px solid var(--outline-variant);padding-bottom:.25rem}
.pstate{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap}
.facts{display:grid;grid-template-columns:auto 1fr;gap:.25rem 1rem;margin:.5rem 0}.facts dt{color:var(--on-surface-variant);font-weight:var(--fw-strong)}.facts dd{margin:0;overflow-wrap:anywhere}
.nl{list-style:none;margin:0;padding:0}.nl li{padding:.2rem 0;display:grid;grid-template-columns:5.2rem 1fr;gap:.5rem;align-items:start}.nl li>:first-child{justify-self:start}.ptl{overflow-wrap:anywhere}.ptl .small{display:block}
.progress.sm{height:6px;margin:.2rem 0 .5rem}
.md{overflow-wrap:anywhere}.md h4,.md h5,.md h6{margin:.9rem 0 .3rem;font-size:.95rem}.md p{margin:0 0 .6rem}.md ul,.md ol{margin:0 0 .6rem;padding-left:1.3rem}.md li{margin:.15rem 0}
.md code{font-family:var(--font-mono);font-size:.85em;background:var(--surface-high);border-radius:4px;padding:0 .25rem}
.md pre{overflow:auto;background:var(--surface-high);border-radius:var(--r-sm);padding:.6rem .8rem}.md pre code{background:none;padding:0}
.md blockquote{margin:0 0 .6rem;padding:.2rem .8rem;border-left:3px solid var(--outline-variant);color:var(--on-surface-variant)}
.md .tw{overflow-x:auto;margin:0 0 .7rem}.md table{border-collapse:collapse;font-size:.875rem}.md th,.md td{border:1px solid var(--outline-variant);padding:.3rem .5rem;text-align:left;vertical-align:top}.md th{background:var(--surface-low)}
.md li.task{list-style:none;margin-left:-1.3rem;padding-left:1.7rem;position:relative}
.cb{position:absolute;left:0;top:.28rem;width:1.05rem;height:1.05rem;border:2px solid var(--outline);border-radius:4px;background:var(--surface-lowest)}
.cb.is-done{background:var(--success);border-color:var(--success)}.cb.is-done::after{content:"";position:absolute;left:.22rem;top:.02rem;width:.28rem;height:.55rem;border:solid var(--surface-lowest);border-width:0 2px 2px 0;transform:rotate(45deg)}
html.lock{overflow:hidden}
@media (max-width:760px){
  .board{display:block;overflow:visible}.col{margin-bottom:.75rem}.pill,input[type=search]{min-height:44px}
  .tchip,.todo .body .tchip{min-height:44px}
  .gscroll{height:68vh}
  .gzoomctl{position:static;flex-direction:row;align-items:center;flex-wrap:wrap;padding:.4rem;border-bottom:1px solid var(--outline-variant)}.gzoomctl .small{background:none}
  .tabs{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;overflow:visible}
  .tab{flex-direction:column;gap:.1rem;padding:.4rem .2rem;font-size:.875rem;white-space:normal;text-align:center;justify-content:center}
  .sheet{top:8vh;left:0;width:100%;border-left:0;border-top:1px solid var(--outline-variant);border-radius:var(--panel-radius) var(--panel-radius) 0 0;box-shadow:0 -8px 32px color-mix(in srgb,var(--on-surface) 25%,transparent)}
  html.lock body{position:fixed;left:0;right:0;overflow:hidden}
  .rt,.rt thead,.rt tbody,.rt tr,.rt th,.rt td,.rt caption{display:block}.rt thead{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
  .rt tr{border:var(--card-border);border-radius:var(--r);margin:.5rem 0;padding:.3rem .5rem;background:var(--surface-lowest)}.rt th,.rt td{border:0;padding:.25rem .1rem}
  .rt td::before{content:attr(data-label) ": ";font-weight:var(--fw-strong);color:var(--on-surface-variant);font-size:.875rem}
  .facts{grid-template-columns:1fr}.facts dd{margin-bottom:.4rem}.facts a{display:inline-flex;align-items:center;min-height:44px}
  .panels .card a.mono{min-width:44px}.dlink{min-height:44px}
  .legend ul{grid-template-columns:1fr}
  .time{padding:.6rem .7rem}.speed{margin-left:0}.pnote a{display:inline-flex;align-items:center;min-height:44px}
}
</style></head>
<body>${markSymbols}<main class="wrap">
<div class="top"><div><h1>Todo board</h1><p class="muted">${esc(CFG.projectName)}.${CFG.managerName ? ` Managed by ${esc(CFG.managerName)}.` : ""} Branch ${esc(MAIN)} is at <span class="mono">${esc(mainSha)}</span>. Updated ${esc(stamp)}.</p>${modeHtml}</div>
<div style="min-width:260px;flex:1;max-width:460px"><div class="small" id="h-done"><strong>${done} of ${total} done</strong> (${pct}%)</div><div class="progress" id="h-bar" role="progressbar" aria-valuenow="${done}" aria-valuemin="0" aria-valuemax="${total}" aria-label="Todos done"><span style="width:${pct}%"></span></div>
<div class="stats" id="h-stats"><span class="chip primary">${count("doing")} in progress (${pc(count("doing"))}%)</span><span class="chip attn">${count("owner")} need ${esc(CFG.ownerLabel)} (${pc(count("owner"))}%)</span><span class="chip">${count("ready")} ready (${pc(count("ready"))}%)</span><span class="chip">${count("waiting")} waiting (${pc(count("waiting"))}%)</span><span class="chip ok">${done} done (${pct}%)</span></div></div></div>
${banner}
<div class="tabs" role="tablist" aria-label="Board sections">
${CFG.ownerDecisions ? `<button type="button" class="tab" role="tab" id="tab-questions" data-tab="questions" aria-controls="panel-questions" aria-selected="${firstTab === "questions"}" tabindex="${firstTab === "questions" ? 0 : -1}">Questions for you <span class="chip attn">${questionCount}</span></button>` : ""}
<button type="button" class="tab" role="tab" id="tab-board" data-tab="board" aria-controls="panel-board" aria-selected="${firstTab === "board"}" tabindex="${firstTab === "board" ? 0 : -1}">Todo board <span class="chip">${total}</span></button>
<button type="button" class="tab" role="tab" id="tab-graph" data-tab="graph" aria-controls="panel-graph" aria-selected="false" tabindex="-1">Relationships</button>
</div>
${hasHistory ? timeControl : ""}
${CFG.ownerDecisions ? `<div role="tabpanel" id="panel-questions" aria-labelledby="tab-questions"${firstTab === "questions" ? "" : " hidden"}>
${hasHistory ? '<p id="qtnote" class="small attn-text" role="status"></p><section id="qnote" class="banner past" hidden><p id="qmsg"></p><div class="row"><button type="button" class="btn outline sm" id="qnow">Back to now</button></div></section>' : ""}
<div class="panels">
${decisionsPanel}
</div>
</div>` : ""}
<div role="tabpanel" id="panel-board" aria-labelledby="tab-board"${firstTab === "board" ? "" : " hidden"}>
<div class="tracks">${trackStats}</div>
<div class="bar" role="group" aria-label="Show columns"><span class="small muted">Columns</span>${columnPills}</div>
<div class="bar" role="group" aria-label="Filter by track"><span class="small muted">Track</span>${trackPills("data-track")}<label class="small muted" for="q">Search</label><input type="search" id="q" placeholder="Search id or title"></div>
<p id="shown" class="small muted" role="status" aria-live="polite">${total} todos shown.</p>

<div class="board">${COLS.map(column).join("")}</div>

<div class="panels" id="live-panels">
${SESSIONS.length ? SESSIONS.map((s) => sessionCard(s, doingList.filter(owns(s)))).join("") + (others.length ? sessionCard("Others", others) : "") : sessionCard("Claimed todos", doingList)}
<section class="card"><h3>Recent commits on ${esc(MAIN)}</h3><ul>${history.slice(0, 5).map(([sha, date, subj]) => `<li><span class="mono small">${esc(sha)}</span> <span class="small muted">${esc(date)}</span><br>${esc(subj || "")}</li>`).join("")}</ul></section>
${notes.managerNotes.length ? `<section class="card"><h3>Notes${CFG.managerName ? ` from ${esc(CFG.managerName)}` : ""}</h3><ul>${notes.managerNotes.map((q) => `<li>${esc(q)}</li>`).join("")}</ul></section>` : ""}
</div>
</div>
<div role="tabpanel" id="panel-graph" aria-labelledby="tab-graph" hidden>
${graphPanel}
</div>

<footer class="small muted"><p>Source: the todo files in docs/todos, the claims on the branches named ${esc(CFG.claimBranchPrefix)}&lt;ID&gt;-..., and the history of ${esc(MAIN)}. Regenerate with <span class="mono">node scripts/build-todo-board.mjs</span> or keep <span class="mono">node scripts/watch-todo-board.mjs</span> running.${live ? " Live mode: this page reloads itself after each rebuild." : ""}</p></footer>
</main>
<div id="scrim" class="scrim" hidden></div>
<div id="panel" class="sheet" role="dialog" aria-modal="true" aria-labelledby="p-title" tabindex="-1" hidden>
<div class="phead"><h2 id="p-title" class="ptitle"></h2><button type="button" class="btn outline sm" id="p-close" aria-label="Close the todo details">Close</button></div>
<div class="pbody" id="p-body"></div>
<div id="pmsg" class="vh" role="status" aria-live="polite"></div>
</div>
<script type="application/json" id="board-data">${jsonForScript(pageData)}</script>
<script>
(() => {
${script}
})();
</script>${liveScript}</body></html>
`;
mkdirSync(dirname(out), { recursive: true });
// Write beside the page, then rename: a browser or the watcher's server never reads a half-written page. The temp name is
// this build's own, so a build by hand during a watcher rebuild cannot move the other's file away.
const tempOut = `${out}.${process.pid}.tmp`;
writeFileSync(tempOut, html);
renameSync(tempOut, out);
if (live) writeFileSync(liveFile, `window.__boardBuild = ${JSON.stringify(buildId)};\n`);
console.log(`History of ${MAIN}: ${hasHistory ? histData.snaps.length : 0} snapshot(s) from ${hist0.commits} commit(s) in ${(histMs / 1000).toFixed(1)} s.`);
console.log(`Branch claims read: ${applied} applied of ${[...claims.values()].flat().length}; ${warnings.length} warning(s).`);
console.log(`Wrote ${out}: ${total} todos (${done} done, ${count("doing")} in progress, ${count("owner")} owner, ${count("ready")} ready, ${count("waiting")} waiting), ${MAIN} ${mainSha}`);
