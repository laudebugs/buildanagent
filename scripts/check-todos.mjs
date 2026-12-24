#!/usr/bin/env node
// Validates the todo board under docs/todos/. Zero dependencies.
//   node scripts/check-todos.mjs                         validate (exit 1 on problems)
//   node scripts/check-todos.mjs --board                 print the derived board
//   node scripts/check-todos.mjs --plan <slug>           print only the todos of docs/plans/<slug>.md, with
//                                                        their files (exit 2 when there is no such plan)
// The board is never committed: a committed board changes in every PR that moves a todo,
// and each merge would make every other open PR conflict.
// The two board views print what they can read and exit 0 even when the board has problems; only the plain run
// reports problems.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { planSlugOfCell, STATES, TODO_ID_SOURCE, todoFolderLinks } from "./lib/todo-plans.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TODOS_DIR = join(ROOT, "docs/todos");
const PLANS_DIR = join(ROOT, "docs/plans");

/** A todo file's name, `<ID>-<kebab-slug>.md`; the ID is group 1. */
const TODO_FILE_NAME = new RegExp(`^(${TODO_ID_SOURCE})-[a-z0-9]+(-[a-z0-9]+)*\\.md$`);
const TODO_ID = new RegExp(`^${TODO_ID_SOURCE}$`);
/** A `Depends on` cell that names no todo. */
const NO_DEPENDENCIES = /^(none|—|-)$/i;

/** The value of one row of a todo's field table, without backticks, or null when the table has no such row. */
function fieldValue(todoText, fieldName) {
  const row = todoText.match(new RegExp(`^\\|\\s*${fieldName}\\s*\\|\\s*(.+?)\\s*\\|\\s*$`, "mi"));
  return row ? row[1].replace(/`/g, "").trim() : null;
}

/**
 * Every todo under docs/todos/<state>/, with the problems each file has on its own: a bad name, a repeated ID, a
 * Status that is missing or differs from the folder, a malformed `Depends on` cell or a `Blocks` row. A todo's
 * `depends` holds only well-formed IDs.
 */
function readTodos() {
  const todos = [];
  const problems = [];
  const firstFileById = new Map();
  for (const state of STATES) {
    const stateDir = join(TODOS_DIR, state);
    if (!existsSync(stateDir)) continue;
    for (const fileName of readdirSync(stateDir)) {
      if (!fileName.endsWith(".md") || fileName === "README.md") continue;
      const where = `${state}/${fileName}`;
      const id = fileName.match(TODO_FILE_NAME)?.[1];
      if (id === undefined) {
        problems.push(`${where}: name must be <ID>-<kebab-slug>.md with an ID like B4 or B4a`);
        continue;
      }
      const text = readFileSync(join(stateDir, fileName), "utf8");

      // IDs differ by more than case, so that B4a and B4A cannot both exist on a case-insensitive file system.
      const idKey = id.toLowerCase();
      if (firstFileById.has(idKey)) {
        problems.push(`${where}: duplicate ID ${id} (also ${firstFileById.get(idKey)})`);
      } else {
        firstFileById.set(idKey, where);
      }

      const status = fieldValue(text, "Status");
      if (status === null) {
        problems.push(`${where}: no Status row in the field table`);
      } else if (status !== state) {
        problems.push(`${where}: Status "${status}" does not match its folder`);
      }

      const dependsCell = fieldValue(text, "Depends on") ?? "None";
      const namedDependencies = NO_DEPENDENCIES.test(dependsCell) ? [] : dependsCell.split(/[,\s]+/).filter(Boolean);
      for (const named of namedDependencies) {
        if (!TODO_ID.test(named)) {
          problems.push(`${where}: "Depends on" must be IDs separated by commas or "None", got "${named}"`);
        }
      }

      todos.push({
        id,
        state,
        file: `docs/todos/${where}`,
        status,
        depends: namedDependencies.filter((named) => TODO_ID.test(named)),
        title: text.match(/^#\s+(.+)$/m)?.[1] ?? fileName,
        planSlug: planSlugOfCell(fieldValue(text, "Plan") ?? ""),
      });

      if (/^\|\s*Blocks\s*\|/im.test(text)) {
        problems.push(`${where}: has a "Blocks" row; "Depends on" is the only record of ordering`);
      }
    }
  }
  return { todos, problems };
}

/** A dependency that names no todo, and a done todo that depends on an unfinished one. */
function dependencyProblems(todos, todoById) {
  const problems = [];
  for (const todo of todos) {
    for (const dependencyId of todo.depends) {
      const dependency = todoById.get(dependencyId);
      if (!dependency) {
        problems.push(`${todo.file}: depends on unknown todo ${dependencyId}`);
      } else if (todo.state === "done" && dependency.state !== "done") {
        problems.push(`${todo.file}: is done but depends on unfinished ${dependencyId}`);
      }
    }
  }
  return problems;
}

/** One problem per dependency cycle, found by a depth-first walk that remembers the path it is on. */
function cycleProblems(todos, todoById) {
  const problems = [];
  const onPath = new Set();
  const finished = new Set();
  const walk = (todo, pathIds) => {
    if (finished.has(todo.id)) return;
    if (onPath.has(todo.id)) {
      problems.push(`dependency cycle: ${[...pathIds, todo.id].join(" -> ")}`);
      return;
    }
    onPath.add(todo.id);
    for (const dependencyId of todo.depends) {
      if (todoById.has(dependencyId)) walk(todoById.get(dependencyId), [...pathIds, todo.id]);
    }
    onPath.delete(todo.id);
    finished.add(todo.id);
  };
  for (const todo of todos) {
    walk(todo, []);
  }
  return problems;
}

/** One problem per plan link into a todo state folder: the todo moves between folders, so such a link breaks. */
function planLinkProblems(planFileNames) {
  const problems = [];
  for (const planFileName of planFileNames) {
    const planText = readFileSync(join(PLANS_DIR, planFileName), "utf8");
    for (const { line, target } of todoFolderLinks(planText)) {
      problems.push(
        `docs/plans/${planFileName}:${line} links into a todo state folder (${target}); name the todo by ID (see docs/todos/README.md)`,
      );
    }
  }
  return problems;
}

/**
 * The plan named after --plan, or undefined when the flag is absent. Exits 2 when the name is missing or names no
 * plan, listing the plans there are.
 */
function requestedPlanSlug(planSlugs) {
  const planFlagIndex = process.argv.indexOf("--plan");
  if (planFlagIndex < 0) return undefined;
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
  return requestedPlan;
}

/** Prints the board by state. With a plan, prints only that plan's todos, each with its file. */
function printBoard(todos, todoById, planSlug) {
  const isPlanView = planSlug !== undefined;
  const shown = isPlanView ? todos.filter((todo) => todo.planSlug === planSlug) : todos;
  if (isPlanView && shown.length === 0) {
    console.log(`No todos name docs/plans/${planSlug}.md in their Plan row.`);
    return;
  }
  for (const state of STATES) {
    const inState = shown.filter((todo) => todo.state === state);
    console.log(`\n## ${state} (${inState.length})`);
    for (const todo of inState) {
      const waitingOn =
        todo.state === "ready"
          ? todo.depends.filter((dependencyId) => todoById.get(dependencyId)?.state !== "done")
          : [];
      // Dependants from every plan, so a plan view still shows what waits on it elsewhere.
      const unblocks = todos.filter((other) => other.depends.includes(todo.id)).map((other) => other.id);
      let line = `- ${todo.id}  ${todo.title}`;
      if (isPlanView) {
        line += `  (${todo.state}/${basename(todo.file)})`;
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
}

const { todos, problems: fileProblems } = readTodos();
const todoById = new Map(todos.map((todo) => [todo.id, todo]));
const planFileNames = existsSync(PLANS_DIR) ? readdirSync(PLANS_DIR).filter((name) => name.endsWith(".md")) : [];
// The plans --plan accepts and lists. The folder's index and the template are not plans a todo can belong to.
const planSlugs = planFileNames
  .map((name) => basename(name, ".md"))
  .filter((slug) => slug !== "README" && slug !== "TEMPLATE")
  .sort();

const planSlug = requestedPlanSlug(planSlugs);
if (planSlug !== undefined || process.argv.includes("--board")) {
  printBoard(todos, todoById, planSlug);
  process.exit(0);
}

const problems = [
  ...fileProblems,
  ...dependencyProblems(todos, todoById),
  ...cycleProblems(todos, todoById),
  ...planLinkProblems(planFileNames),
];
if (problems.length) {
  console.error(problems.map((problem) => `todos: ${problem}`).join("\n"));
  process.exit(1);
}
console.log(`todos: ok (${todos.length} todo${todos.length === 1 ? "" : "s"})`);
