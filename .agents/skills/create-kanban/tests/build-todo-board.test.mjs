// Run: node --test .agents/skills/create-kanban/tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SKILL = fileURLToPath(new URL("..", import.meta.url));
const INJECTED = "<img src=x onerror=alert(1)>";

// The scripts find the project from their own folder, so each test installs them into a throwaway git project
// the way SKILL.md step 4 does, with the sample todos from step 6.
function makeProject(config = {}) {
  const root = mkdtempSync(join(tmpdir(), "kanban-"));
  cpSync(join(SKILL, "scripts"), join(root, "scripts"), { recursive: true, filter: (p) => !p.includes("/tests") });
  const todosDir = join(root, "docs", "todos");
  for (const state of ["ready", "ongoing", "done"]) {
    mkdirSync(join(todosDir, state), { recursive: true });
    for (const f of readdirSync(join(SKILL, "templates", "sample-todos", state))) {
      cpSync(join(SKILL, "templates", "sample-todos", state, f), join(todosDir, state, f));
    }
  }
  cpSync(join(SKILL, "templates", "README.todos.md"), join(todosDir, "README.md"));
  const base = JSON.parse(readFileSync(join(SKILL, "templates", "board.config.json"), "utf8"));
  writeFileSync(join(todosDir, "board.config.json"), JSON.stringify({ ...base, ...config }, null, 2));
  writeFileSync(join(root, "AGENTS.md"), "# Agents\n");
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "setup");
  return root;
}
const board = (root, ...args) => spawnSync("node", [join(root, "scripts", "build-todo-board.mjs"), ...args], { cwd: root, encoding: "utf8" });

test("labels from board.config.json reach the page escaped", () => {
  const root = makeProject({ ownerLabel: INJECTED, tracks: [{ prefix: "T", label: INJECTED }, { prefix: "D", label: "Design" }] });
  const r = board(root);
  assert.equal(r.status, 0, r.stderr);
  const html = readFileSync(join(root, "docs", "todos", "board.html"), "utf8");
  assert.ok(!html.includes(INJECTED), "a raw <img> tag from the config is in the page");
});

test("labels reach the page's script escaped too", () => {
  const source = readFileSync(join(SKILL, "scripts", "build-todo-board.mjs"), "utf8");
  assert.ok(!/"need " \+ DATA\.ownerLabel/.test(source), "the client puts ownerLabel into innerHTML unescaped");
});

test("--out refuses a file that is not .html", () => {
  const root = makeProject();
  const r = board(root, "--out", "AGENTS.md");
  assert.equal(r.status, 2);
  assert.equal(readFileSync(join(root, "AGENTS.md"), "utf8"), "# Agents\n");
});

test("--out creates a missing folder", () => {
  const root = makeProject();
  const r = board(root, "--out", "site/board/index.html");
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(root, "site", "board", "index.html")));
});

test("the board has a column filter with one toggle per column", () => {
  const root = makeProject();
  assert.equal(board(root).status, 0);
  const html = readFileSync(join(root, "docs", "todos", "board.html"), "utf8");
  for (const column of ["doing", "owner", "ready", "waiting", "done"]) {
    assert.ok(html.includes(`class="pill" data-col="${column}"`), `no toggle for the ${column} column`);
    assert.ok(new RegExp(`<details class="col ${column}"[^>]* data-col="${column}"`).test(html), `the ${column} column has no data-col`);
  }
  assert.ok(html.includes("data-colall"), "no All toggle");
});

test("each track card's name is a filter button, escaped", () => {
  const root = makeProject({ tracks: [{ prefix: "T", label: INJECTED }, { prefix: "D", label: "Design" }] });
  assert.equal(board(root).status, 0);
  const html = readFileSync(join(root, "docs", "todos", "board.html"), "utf8");
  assert.ok(html.includes('class="track-name" data-trackcard="T" aria-pressed="false"'), "no button for the T track card");
  assert.ok(html.includes('class="track-name" data-trackcard="D" aria-pressed="false"><strong>Design</strong>'), "no button for the D track card");
  assert.ok(!html.includes(INJECTED), "a raw <img> tag from a track label is in the page");
});

test("type.weightBody sets the weight of body text", () => {
  const root = makeProject({ theme: { ...JSON.parse(readFileSync(join(SKILL, "templates", "board.config.json"), "utf8")).theme, type: { weightBody: "300" } } });
  assert.equal(board(root).status, 0);
  const html = readFileSync(join(root, "docs", "todos", "board.html"), "utf8");
  assert.ok(html.includes("--fw-body:300"), "the weight is not in the page's tokens");
  assert.ok(html.includes("font:var(--fw-body) 1rem"), "body text does not use the weight");
});

test("two builds at once both succeed", async () => {
  const root = makeProject();
  const build = () => new Promise((resolveBuild) => {
    spawn(process.execPath, [join(root, "scripts", "build-todo-board.mjs")], { cwd: root, stdio: "ignore" }).on("exit", resolveBuild);
  });
  for (let round = 0; round < 8; round += 1) {
    const codes = await Promise.all([build(), build(), build()]);
    assert.deepEqual(codes, [0, 0, 0], `round ${round}: a build failed`);
  }
  assert.deepEqual(readdirSync(join(root, "docs", "todos")).filter((f) => f.endsWith(".tmp")), [], "a temp file was left behind");
});

test("a folder's README is not a todo, so the board does not warn about it", () => {
  const root = makeProject();
  writeFileSync(join(root, "docs", "todos", "ready", "README.md"), "# Ready\n\nTodos that have not started.\n");
  assert.equal(board(root).status, 0);
  const html = readFileSync(join(root, "docs", "todos", "board.html"), "utf8");
  assert.ok(!html.includes("README.md has no ID"), "the board warns about a README");
});

test("a folder's README is not a todo, so the index check passes with a README in a state folder", () => {
  const root = makeProject();
  writeFileSync(join(root, "docs", "todos", "ready", "README.md"), "# Ready\n\nTodos that have not started.\n");
  const index = (...args) => spawnSync("node", [join(root, "scripts", "build-todo-index.mjs"), ...args], { cwd: root, encoding: "utf8" });
  const build = index();
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const check = index("--check");
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("the warnings start folded, so a long list does not push the board down", () => {
  const root = makeProject();
  writeFileSync(join(root, "docs", "todos", "ready", "NOTES.md"), "A note with no table.\n");
  assert.equal(board(root).status, 0);
  const html = readFileSync(join(root, "docs", "todos", "board.html"), "utf8");
  assert.match(html, /<details class="banner"><summary><strong>This board may be incomplete\.<\/strong> \(\d+ warnings?\)<\/summary>/);
  assert.ok(!html.includes('<details class="banner" open'), "the warnings start open");
});
