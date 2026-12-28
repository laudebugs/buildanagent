// Keeps docs/todos/board.html up to date while you work. It polls every few seconds, cheaply, and rebuilds the board when
//   - a todo file under docs/todos/{ready,ongoing,done} is added, removed or changed,
//   - docs/todos/owner-decisions.json, board-notes.json or board.config.json changes,
//   - a branch that can carry a claim (<claimBranchPrefix>*) or the main branch moves, or HEAD moves.
// The page is built with --live, so an open board.html reloads itself after each rebuild (the tab, the open todo and the time step
// stay, because they live in the URL hash; typed answers are kept in the browser).
// Usage: node scripts/watch-todo-board.mjs [--interval 3] [--out docs/todos/board.html] [--once] [--serve [port]]
//   --interval N  seconds between two polls (default 3, at least 1)
//   --once        build once and exit (to try the setup)
//   --serve [N]   also serve the project folder at http://127.0.0.1:N/ (default 8765). Use it when theme.fonts.files point
//                 outside docs/todos, or when a browser tool will not open file: pages. Only this computer can connect, and
//                 hidden files and folders (.git, .env) are never served.
// Stop it with Ctrl+C.
import { execFileSync, spawnSync } from "node:child_process";
import { createReadStream, existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { pipeline } from "node:stream";
import { createServer } from "node:http";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { escapeRegExp, isTodoFile, loadConfig, STATES } from "./lib/todos.mjs";

const SETTLE_DELAY_MS = 400; // wait this long after a change so a burst of writes gives one rebuild

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const todosDir = join(root, "docs/todos");
const USAGE = "Usage: node scripts/watch-todo-board.mjs [--interval 3] [--out docs/todos/board.html] [--once] [--serve [port]]";
const DEFAULT_PORT = 8765;
const argv = process.argv.slice(2);
const flag = (name) => argv.indexOf(name);
const valueOf = (name) => (flag(name) >= 0 ? argv[flag(name) + 1] : undefined);
const FLAGS_WITH_A_VALUE = ["--interval", "--out"]; // --serve takes an optional port, handled by isFlagValue
const known = new Set([...FLAGS_WITH_A_VALUE, "--once", "--serve"]);
const isPort = (v) => /^\d+$/.test(v ?? "") && Number(v) >= 1 && Number(v) <= 65535;
// Whether argument i is the value of the flag before it.
const isFlagValue = (arg, i) => FLAGS_WITH_A_VALUE.includes(argv[i - 1]) || (argv[i - 1] === "--serve" && isPort(arg));
const once = flag("--once") >= 0;
const serving = flag("--serve") >= 0;
const hasUnknownArgument = argv.some((arg, i) => (arg.startsWith("--") ? !known.has(arg) : !isFlagValue(arg, i)));
const hasBadInterval = flag("--interval") >= 0 && !(Number(valueOf("--interval")) > 0);
const lacksOutValue = flag("--out") >= 0 && !valueOf("--out");
if (hasUnknownArgument || hasBadInterval || lacksOutValue || (serving && once)) {
  console.error(USAGE);
  process.exit(2);
}
const seconds = Math.max(1, Number(valueOf("--interval") ?? 3));
const port = serving && isPort(valueOf("--serve")) ? Number(valueOf("--serve")) : DEFAULT_PORT;

// The path of `path` relative to `base` when it lies inside `base`, else null.
const pathInside = (base, path) => {
  const rel = relative(base, path);
  return rel === "" || rel.startsWith("..") || isAbsolute(rel) ? null : rel;
};
const isHidden = (rel) => rel.split(sep).some((part) => part.startsWith("."));

const out = resolve(root, valueOf("--out") ?? "docs/todos/board.html");
const outInside = pathInside(root, out);
if (outInside === null) { console.error(`--out must name a file inside the project (${root}), but it is ${out}.\n${USAGE}`); process.exit(2); }
// The server never serves hidden folders, so a board inside one could be built but not opened.
if (serving && isHidden(outInside)) { console.error(`--serve cannot open a board inside a hidden folder (${outInside}).\n${USAGE}`); process.exit(2); }
const { config } = loadConfig(root);
// A claim branch starts with the prefix right after refs/heads/ or refs/remotes/<remote>/, and so does the main branch.
const watched = new RegExp(`^[0-9a-f]+ refs/(?:heads/|remotes/[^/]+/)(?:${escapeRegExp(config.claimBranchPrefix)}|${escapeRegExp(config.mainBranch)}$)`);

const git = (args) => {
  try { return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
  catch { return ""; }
};
const stamp = (path) => {
  try { const s = statSync(path); return `${s.mtimeMs}:${s.size}`; } catch { return "-"; }
};

// One string that changes when anything the board reads changes. A poll costs a directory listing, a few stat calls and two
// git processes.
function signature() {
  const parts = [];
  for (const folder of STATES) {
    const dir = join(todosDir, folder);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).filter(isTodoFile).sort()) parts.push(`${folder}/${f}:${stamp(join(dir, f))}`);
  }
  for (const f of ["owner-decisions.json", "board-notes.json", "board.config.json"]) parts.push(`${f}:${stamp(join(todosDir, f))}`);
  const refs = git(["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads/", "refs/remotes/"])
    .split("\n")
    .filter((l) => watched.test(l));
  parts.push(...refs, `HEAD:${git(["rev-parse", "HEAD"])}`);
  return parts.join("\n");
}

const clock = () => new Date().toTimeString().slice(0, 8);
function build(reason) {
  const r = spawnSync(process.execPath, [join(root, "scripts/build-todo-board.mjs"), "--live", "--out", out], { cwd: root, encoding: "utf8" });
  const lastLine = (r.stdout || "").trim().split("\n").pop();
  if (r.status === 0) console.log(`[${clock()}] rebuilt (${reason}): ${lastLine}`);
  else console.error(`[${clock()}] the build failed (${reason}):\n${(r.stderr || r.stdout || "").trim()}`);
  return r.status === 0;
}

if (!existsSync(todosDir)) {
  console.error("docs/todos was not found. Run this script from a project that has the todo board installed.");
  process.exit(1);
}
let last = signature();
const ok = build("first build");
if (once) {
  console.log(`Board: ${pathToFileURL(out).href}`);
  process.exit(ok ? 0 : 1);
}
let server = null;
if (serving) server = serveProject(port); // prints the http:// board URL once it listens
else console.log(`Board: ${pathToFileURL(out).href}`);
console.log(`Watching every ${seconds} s. Open the board once; it reloads itself after each rebuild. Press Ctrl+C to stop.`);

let busy = false;
const timer = setInterval(() => {
  if (busy) return;
  let now;
  try { now = signature(); } catch (e) { console.error(`[${clock()}] watch error: ${e.message}`); return; }
  if (now === last) return;
  busy = true;
  // Wait a moment and look again, so that a save in two steps (or a git checkout) is built once.
  setTimeout(() => {
    try {
      const settled = signature();
      const old = new Set(last.split("\n")), fresh = settled.split("\n").filter((l) => !old.has(l));
      last = settled;
      build(fresh.length ? fresh[0].split(":")[0].replace(/^[0-9a-f]{40,64} /, "") : "a file was removed");
    } catch (e) {
      console.error(`[${clock()}] watch error: ${e.message}`);
    } finally { busy = false; }
  }, SETTLE_DELAY_MS);
}, seconds * 1000);
const stop = () => { clearInterval(timer); server?.close(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

// ---- --serve ------------------------------------------------------------------------------------------------------------
const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf",
};

// The file a request names, or null when it must not be served: outside the project, inside a hidden file or folder,
// or not a file. The check runs on the real path too, so a symbolic link inside the project cannot reach a file outside it.
const realRoot = realpathSync(root);
const isServable = (base, path) => {
  const rel = pathInside(base, path);
  return rel !== null && !isHidden(rel);
};
function fileForRequest(url) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(url, "http://127.0.0.1").pathname); } catch { return null; }
  const path = resolve(root, "." + pathname);
  if (!isServable(root, path)) return null;
  try {
    const realPath = realpathSync(path);
    return isServable(realRoot, realPath) && statSync(realPath).isFile() ? realPath : null;
  } catch { return null; }
}

// Serves the project folder to this computer only. The Host check refuses a page on another site that points its own
// name at 127.0.0.1 (DNS rebinding) and then reads the project through it.
function serveProject(listenPort) {
  // A browser leaves the port out of Host when it is 80.
  const allowedHosts = new Set([`127.0.0.1:${listenPort}`, `localhost:${listenPort}`, ...(listenPort === 80 ? ["127.0.0.1", "localhost"] : [])]);
  const server = createServer((req, res) => {
    if (!allowedHosts.has(req.headers.host ?? "")) { res.writeHead(421).end("Wrong host"); return; }
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, { allow: "GET, HEAD" }).end(); return; }
    const path = fileForRequest(req.url ?? "/");
    if (!path) { res.writeHead(404).end("Not found"); return; }
    res.writeHead(200, { "content-type": CONTENT_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream", "cache-control": "no-store" });
    if (req.method === "HEAD") { res.end(); return; }
    // pipeline closes the file when the client leaves early, and a read error ends this response instead of the process.
    pipeline(createReadStream(path), res, (error) => {
      if (error && error.code !== "ERR_STREAM_PREMATURE_CLOSE") console.error(`[${clock()}] could not send ${req.url}: ${error.message}`);
    });
  });
  server.on("error", (e) => {
    console.error(e.code === "EADDRINUSE" ? `Port ${listenPort} is in use: pass another one after --serve.` : `The server failed: ${e.message}`);
    process.exit(1);
  });
  server.listen(listenPort, "127.0.0.1", () => {
    const boardPath = relative(root, out).split(sep).map(encodeURIComponent).join("/");
    console.log(`Board: http://127.0.0.1:${listenPort}/${boardPath} (serving ${root} to this computer only)`);
  });
  return server;
}
