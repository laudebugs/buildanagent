// Run: node --test scripts/test/todo-plans.test.mjs

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { planSlugOfCell, STATES, todoFolderLinks } from "../lib/todo-plans.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));

test("a todo belongs to the first plan its Plan cell links, written from the todo or from the root", () => {
  assert.equal(planSlugOfCell("[component-library](../../plans/component-library.md), section 5"), "component-library");
  assert.equal(planSlugOfCell("See docs/plans/test-suite.md, D3"), "test-suite");
  assert.equal(planSlugOfCell("[funding](../../plans/funding.md) and [markets](../../plans/markets.md)"), "funding");
});

test("a todo whose Plan cell links no plan belongs to none", () => {
  for (const cell of ["None", "The owner's request of 2026-12-10", ""]) {
    assert.equal(planSlugOfCell(cell), "", cell);
  }
});

test("a plan's link into any todo state folder is reported with its line", () => {
  const plan = [
    "# A plan",
    "- **Todos:** [U1](../todos/ready/U1-thing.md)",
    "Then [U2](../todos/ongoing/U2-thing.md) and [U3](../todos/done/U3-thing.md#record).",
  ].join("\n");
  assert.deepEqual(todoFolderLinks(plan), [
    { line: 2, target: "../todos/ready/U1-thing.md" },
    { line: 3, target: "../todos/ongoing/U2-thing.md" },
    { line: 3, target: "../todos/done/U3-thing.md#record" },
  ]);
});

test("links to a todo README or the template, and folder paths in code, are allowed", () => {
  const plan = [
    "See [the board rules](../todos/README.md) and [the template](../todos/TEMPLATE.md).",
    "The wishlist is [ready/README.md](../todos/ready/README.md#wishes), which never moves.",
    "A todo moves from `docs/todos/ready/` to `[U1](../todos/done/U1-thing.md)` when it is done.",
    "```md",
    "- **Todos:** [U1](../todos/ready/U1-thing.md)",
    "```",
    "~~~md",
    "```",
    "- **Todos:** [U2](../todos/ready/U2-thing.md)",
    "~~~",
    "The [ready folder](../todos/ready/) and [a look-alike](../mytodos/done/U3-thing.md).",
  ].join("\n");
  assert.deepEqual(todoFolderLinks(plan), []);
});

test("a link after a fenced block that holds another fence's marker is still reported", () => {
  const plan = ["~~~md", "```", "~~~", "[U1](../todos/ready/U1-thing.md)"].join("\n");
  assert.deepEqual(todoFolderLinks(plan), [{ line: 4, target: "../todos/ready/U1-thing.md" }]);
});

test("a fence line with words after it does not close a block, so code after it stays hidden", () => {
  const plan = ["```md", "```js", "[U1](../todos/ready/U1-thing.md)", "```", "[U2](../todos/ready/U2-thing.md)"].join(
    "\n",
  );
  assert.deepEqual(todoFolderLinks(plan), [{ line: 5, target: "../todos/ready/U2-thing.md" }]);
});

/** A copy of the todo checker in a new folder, with the given todos and plans, so the tests never read the repo's. The folder goes when the test ends. */
const fixtureRepo = (t, { todos, plans }) => {
  const root = mkdtempSync(join(tmpdir(), "todo-plans-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts", "lib"), { recursive: true });
  cpSync(join(REPO, "scripts", "check-todos.mjs"), join(root, "scripts", "check-todos.mjs"));
  cpSync(join(REPO, "scripts", "lib", "todo-plans.mjs"), join(root, "scripts", "lib", "todo-plans.mjs"));
  for (const state of STATES) {
    mkdirSync(join(root, "docs", "todos", state), { recursive: true });
  }
  for (const { id, state, plan } of todos) {
    writeFileSync(
      join(root, "docs", "todos", state, `${id}-thing.md`),
      `# ${id}: A thing\n\n| Field | Value |\n|---|---|\n| ID | \`${id}\` |\n| Status | \`${state}\` |\n| Plan | ${plan} |\n| Depends on | None |\n`,
    );
  }
  mkdirSync(join(root, "docs", "plans"), { recursive: true });
  for (const [slug, text] of Object.entries(plans)) {
    writeFileSync(join(root, "docs", "plans", `${slug}.md`), text);
  }
  return root;
};

const checkTodos = (root, ...args) =>
  spawnSync("node", [join(root, "scripts", "check-todos.mjs"), ...args], { encoding: "utf8" });

const LIBRARY_TESTS_AND_EMPTY = {
  todos: [
    { id: "U1", state: "done", plan: "[library](../../plans/library.md)" },
    { id: "U2", state: "ready", plan: "[library](../../plans/library.md)" },
    { id: "T1", state: "ready", plan: "[tests](../../plans/tests.md)" },
  ],
  plans: {
    library: "# Library\n\n- **Todos:** `U1`, `U2`\n",
    tests: "# Tests\n\n- **Todos:** `T1`\n",
    empty: "# Empty\n",
  },
};

test("the board for one plan lists only that plan's todos, each with its file", (t) => {
  const root = fixtureRepo(t, LIBRARY_TESTS_AND_EMPTY);
  const result = checkTodos(root, "--plan", "library");
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes("- U2  U2: A thing  (ready/U2-thing.md)"), result.stdout);
  assert.ok(result.stdout.includes("- U1  U1: A thing  (done/U1-thing.md)"), result.stdout);
  assert.doesNotMatch(result.stdout, /T1/);
});

test("the board for an unknown plan, or no plan name, fails and names the plans there are", (t) => {
  const root = fixtureRepo(t, LIBRARY_TESTS_AND_EMPTY);
  const result = checkTodos(root, "--board", "--plan", "nope");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /no plan docs\/plans\/nope\.md; plans: empty, library, tests/);
  for (const args of [
    ["--board", "--plan"],
    ["--plan", "--board"],
  ]) {
    const withoutName = checkTodos(root, ...args);
    assert.equal(withoutName.status, 2, args.join(" "));
    assert.match(withoutName.stderr, /--plan needs a plan's name; plans: empty, library, tests/);
  }
});

test("the board for a plan no todo names says so and succeeds", (t) => {
  const root = fixtureRepo(t, LIBRARY_TESTS_AND_EMPTY);
  const result = checkTodos(root, "--board", "--plan", "empty");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "No todos name docs/plans/empty.md in their Plan row.");
});

test("the whole board, without a plan, still lists every todo", (t) => {
  const root = fixtureRepo(t, LIBRARY_TESTS_AND_EMPTY);
  const result = checkTodos(root, "--board");
  assert.equal(result.status, 0, result.stderr);
  for (const id of ["U1", "U2", "T1"]) {
    assert.match(result.stdout, new RegExp(`- ${id} `));
  }
});

test("the check fails on a plan that links into a todo state folder, naming the file and line", (t) => {
  const root = fixtureRepo(t, {
    ...LIBRARY_TESTS_AND_EMPTY,
    plans: { ...LIBRARY_TESTS_AND_EMPTY.plans, tests: "# Tests\n\n- **Todos:** [T1](../todos/ready/T1-thing.md)\n" },
  });
  const result = checkTodos(root);
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /docs\/plans\/tests\.md:3 links into a todo state folder \(\.\.\/todos\/ready\/T1-thing\.md\)/,
  );
});
