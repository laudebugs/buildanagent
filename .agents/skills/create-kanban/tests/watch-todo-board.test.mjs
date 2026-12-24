// Run: node --test .agents/skills/create-kanban/tests/
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { request } from "node:http";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

const SKILL = fileURLToPath(new URL("..", import.meta.url));
const WATCHER = (root) => join(root, "scripts", "watch-todo-board.mjs");

// A project for the server: the scripts and sample todos, plus files the server must serve (a font) or refuse
// (.env, a symbolic link to a folder outside the project, an unreadable file). No git commit is needed, because the
// server reads only files.
function makeServedProject() {
  const root = mkdtempSync(join(tmpdir(), "kanban-serve-"));
  cpSync(join(SKILL, "scripts"), join(root, "scripts"), { recursive: true });
  const todosDir = join(root, "docs", "todos");
  for (const state of ["ready", "ongoing", "done"]) {
    mkdirSync(join(todosDir, state), { recursive: true });
    for (const f of readdirSync(join(SKILL, "templates", "sample-todos", state))) cpSync(join(SKILL, "templates", "sample-todos", state, f), join(todosDir, state, f));
  }
  cpSync(join(SKILL, "templates", "board.config.json"), join(todosDir, "board.config.json"));
  mkdirSync(join(root, "public", "fonts"), { recursive: true });
  writeFileSync(join(root, "public", "fonts", "a.woff2"), "font bytes");
  writeFileSync(join(root, ".env"), "SECRET=1\n");
  const outside = mkdtempSync(join(tmpdir(), "kanban-outside-"));
  writeFileSync(join(outside, "private.txt"), "not for the server");
  symlinkSync(outside, join(root, "public", "elsewhere"));
  writeFileSync(join(root, "public", "unreadable.txt"), "x");
  chmodSync(join(root, "public", "unreadable.txt"), 0o000);
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  return root;
}

// A port nothing listens on: the system picks one, and it is released before the watcher takes it.
function freePort() {
  return new Promise((resolvePort) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolvePort(port));
    });
  });
}

// Starts the watcher with --serve and resolves once it prints the board URL.
async function startServer(root) {
  const port = await freePort();
  const child = spawn(process.execPath, [WATCHER(root), "--serve", String(port)], { cwd: root });
  return new Promise((resolveStart, rejectStart) => {
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const url = /Board: (http:\/\/127\.0\.0\.1:\d+\/\S+)/.exec(output);
      if (url) resolveStart({ port, boardUrl: url[1], child });
    });
    child.on("exit", (code) => rejectStart(new Error(`the watcher exited (${code}): ${output}`)));
  });
}

// A raw request, so the path reaches the server exactly as written (fetch would normalise "..").
function get(port, path, host = `127.0.0.1:${port}`) {
  return new Promise((resolveGet) => {
    const req = request({ host: "127.0.0.1", port, path, headers: { host } }, (res) => {
      res.resume();
      res.on("end", () => resolveGet({ status: res.statusCode, type: res.headers["content-type"] }));
      res.on("error", () => resolveGet({ status: "aborted" }));
    });
    req.on("error", () => resolveGet({ status: "aborted" }));
    req.end();
  });
}

let server;
before(async () => { server = await startServer(makeServedProject()); });
after(() => server?.child.kill());

test("--serve prints the board URL and serves the board", async () => {
  assert.equal(server.boardUrl, `http://127.0.0.1:${server.port}/docs/todos/board.html`);
  const page = await get(server.port, "/docs/todos/board.html");
  assert.equal(page.status, 200);
  assert.match(page.type, /^text\/html/);
});

test("--serve serves font files elsewhere in the project", async () => {
  const font = await get(server.port, "/public/fonts/a.woff2");
  assert.equal(font.status, 200);
  assert.equal(font.type, "font/woff2");
});

test("--serve refuses paths outside the project", async () => {
  assert.equal((await get(server.port, "/../../etc/passwd")).status, 404);
  assert.equal((await get(server.port, "/%2e%2e/%2e%2e/etc/passwd")).status, 404);
});

test("--serve refuses a symbolic link that leads outside the project", async () => {
  assert.equal((await get(server.port, "/public/elsewhere/private.txt")).status, 404);
});

test("--serve refuses hidden files and folders", async () => {
  assert.equal((await get(server.port, "/.env")).status, 404);
  assert.equal((await get(server.port, "/.git/config")).status, 404);
});

test("--serve refuses a request for another host name", async () => {
  assert.equal((await get(server.port, "/docs/todos/board.html", `evil.example:${server.port}`)).status, 421);
});

test("--serve keeps running after a file it cannot read", async () => {
  await get(server.port, "/public/unreadable.txt");
  assert.equal(server.child.exitCode, null, "the watcher exited");
  assert.equal((await get(server.port, "/docs/todos/board.html")).status, 200);
});

test("--serve refuses --once, and a board inside a hidden folder", () => {
  const root = makeServedProject();
  // A watcher that accepted these would keep serving, so the time limit turns that into a failure instead of a hang.
  const run = (...args) => spawnSync(process.execPath, [WATCHER(root), ...args], { cwd: root, timeout: 15000 }).status;
  assert.equal(run("--serve", "--once"), 2);
  assert.equal(run("--serve", "--out", ".cache/board.html"), 2);
});
