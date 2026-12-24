#!/usr/bin/env node
// Validates the todo board under docs/todos/. Zero dependencies.
//   node scripts/check-todos.mjs                         validate (exit 1 on problems)
//   node scripts/check-todos.mjs --board                 print the derived board
//   node scripts/check-todos.mjs --plan <slug>           print only the todos of docs/plans/<slug>.md, with
//                                                        their files (exit 2 when there is no such plan)
// The board is never committed: a committed board changes in every PR that moves a todo,
// and each merge would make every other open PR conflict.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { planSlugOfCell, STATES, todoFolderLinks } from "./lib/todo-plans.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BASE = join(ROOT, "docs/todos");
const PLANS = join(ROOT, "docs/plans");

const field = (text, name) => {
  const m = text.match(new RegExp(`^\\|\\s*${name}\\s*\\|\\s*(.+?)\\s*\\|\\s*$`, "mi"));
  return m ? m[1].replace(/`/g, "").trim() : null;
};

const NAME = /^([A-Z]\d+[a-z]?\d?)-[a-z0-9]+(-[a-z0-9]+)*\.md$/;
const ID = /^[A-Z]\d+[a-z]?\d?$/;
const todos = [];
const problems = [];
const seen = new Map();
for (const state of STATES) {
  const dir = join(BASE, state);
  if (!existsSync(dir)) continue;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".md") || f === "README.md") continue;
    const m = f.match(NAME);
    if (!m) {
      problems.push(`${state}/${f}: name must be <ID>-<kebab-slug>.md with an ID like B4 or B4a`);
      continue;
    }
    const text = readFileSync(join(dir, f), "utf8");
    const id = m[1];
    const key = id.toLowerCase();
    if (seen.has(key)) problems.push(`${state}/${f}: duplicate ID ${id} (also ${seen.get(key)})`);
    else seen.set(key, `${state}/${f}`);
    const status = field(text, "Status");
    if (status === null) problems.push(`${state}/${f}: no Status row in the field table`);
    else if (status !== state) problems.push(`${state}/${f}: Status "${status}" does not match its folder`);
    const dependsRaw = field(text, "Depends on") ?? "None";
    const depends = /^(none|—|-)$/i.test(dependsRaw) ? [] : dependsRaw.split(/[,\s]+/).filter(Boolean);
    for (const d of depends)
      if (!ID.test(d))
        problems.push(`${state}/${f}: "Depends on" must be IDs separated by commas or "None", got "${d}"`);
    const title = text.match(/^#\s+(.+)$/m)?.[1] ?? f;
    const planSlug = planSlugOfCell(field(text, "Plan") ?? "");
    todos.push({
      id,
      state,
      file: `docs/todos/${state}/${f}`,
      status,
      depends: depends.filter((d) => ID.test(d)),
      title,
      planSlug,
    });
    if (/^\|\s*Blocks\s*\|/im.test(text))
      problems.push(`${state}/${f}: has a "Blocks" row; "Depends on" is the only record of ordering`);
  }
}

const byId = new Map(todos.map((t) => [t.id, t]));
for (const t of todos) {
  for (const d of t.depends) {
    const dep = byId.get(d);
    if (!dep) problems.push(`${t.file}: depends on unknown todo ${d}`);
    else if (t.state === "done" && dep.state !== "done")
      problems.push(`${t.file}: is done but depends on unfinished ${d}`);
  }
}
const visiting = new Set(),
  visited = new Set();
const visit = (t, path) => {
  if (visited.has(t.id)) return;
  if (visiting.has(t.id)) {
    problems.push(`dependency cycle: ${[...path, t.id].join(" -> ")}`);
    return;
  }
  visiting.add(t.id);
  for (const d of t.depends) if (byId.has(d)) visit(byId.get(d), [...path, t.id]);
  visiting.delete(t.id);
  visited.add(t.id);
};
for (const t of todos) {
  visit(t, []);
}

const planFiles = existsSync(PLANS) ? readdirSync(PLANS).filter((f) => f.endsWith(".md")) : [];
for (const f of planFiles) {
  for (const { line, target } of todoFolderLinks(readFileSync(join(PLANS, f), "utf8"))) {
    problems.push(
      `docs/plans/${f}:${line} links into a todo state folder (${target}); name the todo by ID (see docs/todos/README.md)`,
    );
  }
}
// The plans --plan accepts and lists. The folder's index and the template are not plans a todo can belong to.
const planSlugs = planFiles
  .map((f) => basename(f, ".md"))
  .filter((slug) => slug !== "README" && slug !== "TEMPLATE")
  .sort();

const planFlagIndex = process.argv.indexOf("--plan");
const isPlanView = planFlagIndex >= 0;
if (isPlanView || process.argv.includes("--board")) {
  let shown = todos;
  if (isPlanView) {
    const requestedPlan = process.argv[planFlagIndex + 1];
    // A flag after --plan, as in "--plan --board", means the name was left out.
    if (requestedPlan === undefined || requestedPlan.startsWith("-")) {
      console.error(`--plan needs a plan's name; plans: ${planSlugs.join(", ")}`);
      process.exit(2);
    }
    if (!planSlugs.includes(requestedPlan)) {
      console.error(`no plan docs/plans/${requestedPlan}.md; plans: ${planSlugs.join(", ")}`);
      process.exit(2);
    }
    shown = todos.filter((t) => t.planSlug === requestedPlan);
    if (shown.length === 0) {
      console.log(`No todos name docs/plans/${requestedPlan}.md in their Plan row.`);
      process.exit(0);
    }
  }
  for (const state of STATES) {
    console.log(`\n## ${state} (${shown.filter((t) => t.state === state).length})`);
    for (const t of shown.filter((x) => x.state === state)) {
      const waitingOn = t.state === "ready" ? t.depends.filter((d) => byId.get(d)?.state !== "done") : [];
      // Dependants from every plan, so a plan view still shows what waits on it elsewhere.
      const unblocks = todos.filter((o) => o.depends.includes(t.id)).map((o) => o.id);
      let line = `- ${t.id}  ${t.title}`;
      if (isPlanView) {
        line += `  (${t.state}/${basename(t.file)})`;
      }
      if (waitingOn.length) {
        line += `  [blocked by ${waitingOn.join(", ")}]`;
      }
      if (unblocks.length) {
        line += `  (unblocks ${unblocks.join(", ")})`;
      }
      console.log(line);
    }
  }
  process.exit(0);
}
if (problems.length) {
  console.error(problems.map((p) => `todos: ${p}`).join("\n"));
  process.exit(1);
}
console.log(`todos: ok (${todos.length} todo${todos.length === 1 ? "" : "s"})`);
