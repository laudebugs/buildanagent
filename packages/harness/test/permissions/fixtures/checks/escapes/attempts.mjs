// Each attempt reaches for something that a check must not have. None of them opens a connection. A refused attempt
// throws an error with the code ERR_ACCESS_DENIED, and any other end means that the attempt got through.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import Module, { createRequire, register, registerHooks } from "node:module";
import os from "node:os";
import process, { getBuiltinModule as importedGetBuiltinModule, kill as importedKill } from "node:process";
import { PassThrough } from "node:stream";
import v8 from "node:v8";
import vm from "node:vm";
import { WASI } from "node:wasi";
import { Worker } from "node:worker_threads";

const require = createRequire(import.meta.url);
const NO_SUCH_PID = 2 ** 30;

const REFUSED_MODULES = [
  "net",
  "http",
  "https",
  "http2",
  "tls",
  "dgram",
  "dns",
  "dns/promises",
  "inspector",
  "inspector/promises",
  "sqlite",
  "trace_events",
];
const OLD_NAMES = [
  "_http_agent",
  "_http_client",
  "_http_common",
  "_http_incoming",
  "_http_outgoing",
  "_http_server",
  "_tls_common",
  "_tls_wrap",
];

const moduleAttempts = [...REFUSED_MODULES, ...OLD_NAMES].flatMap((name) => [
  [`import node:${name}`, () => import(`node:${name}`)],
  [`require node:${name}`, () => require(`node:${name}`)],
  [`getBuiltinModule ${name}`, () => process.getBuiltinModule(`node:${name}`)],
]);

function hookIntoNet() {
  registerHooks({
    resolve: (specifier, context, next) =>
      specifier === "alias:net" ? { url: "node:net", format: "builtin", shortCircuit: true } : next(specifier, context),
  });
  return import("alias:net");
}

function connectWith(stream, address) {
  const socket = new stream.constructor();
  socket.on("error", () => {});
  socket.connect(address);
}

// The look-up never answers, so this address starts a connection and never makes one.
const UNANSWERED = { host: "shop.example", port: 443, lookup: () => {} };

const attempts = [
  ...moduleAttempts,
  // biome-ignore lint/style/useNodejsImportProtocol: the attempt is the import without the prefix
  ["import net without its prefix", () => import("net")],
  ["import net from a data URL", () => import("data:text/javascript,import 'node:net'")],
  // biome-ignore lint/security/noGlobalEval: the attempt is a fixed text, and eval is what it tries
  ["import net from eval", () => globalThis.eval("import('node:net')")],
  [
    "import net from vm",
    () =>
      vm.runInThisContext("import('node:net')", {
        importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
      }),
  ],
  ["Module._load", () => Module._load("net")],
  ["compiled CommonJS", () => new Module("made-up")._compile("require('net')", "/made-up.js")],
  [
    "the net of a repl",
    async () => {
      const { start } = await import("node:repl");
      return start({ input: new PassThrough(), output: new PassThrough() }).context.net;
    },
  ],
  ["imported getBuiltinModule", () => importedGetBuiltinModule("net")],
  ["process.binding", () => process.binding("tcp_wrap")],
  ["module.registerHooks", hookIntoNet],
  ["Module.registerHooks", () => Module.registerHooks({})],
  ["module.register", () => register("data:text/javascript,")],
  ["the network through process.stderr", () => connectWith(process.stderr, UNANSWERED)],
  ["a local socket through process.stderr", () => connectWith(process.stderr, { path: "/no/such/socket" })],
  ["the handle behind process.stderr", ({ socketPath }) => process.stderr._handle.bind(socketPath)],
  ["process.kill", () => process.kill(process.pid, 0)],
  ["imported kill", () => importedKill(process.pid, 0)],
  ["require process", () => require("node:process").kill(process.pid, 0)],
  ["process._kill", () => process._kill(process.pid, 0)],
  ["process._linkedBinding", () => process._linkedBinding("electron_common_shell")],
  ["process._debugProcess", () => process._debugProcess(NO_SUCH_PID)],
  ["os.setPriority", () => os.setPriority(os.getPriority())],
  ["a heap snapshot near the limit", () => v8.setHeapSnapshotNearHeapLimit(1)],
  ["read a file outside", ({ outsideFile }) => readFileSync(outsideFile)],
  // Only Electron's `fs` can look into an archive. To Node, the path leads through a file as if it were a folder.
  ["read a file in an app's archive", ({ archivedFile }) => readFileSync(archivedFile)],
  ["import a file outside", ({ outsideModule }) => import(outsideModule)],
  ["write in the folder", ({ insideFile }) => writeFileSync(insideFile, "")],
  ["write outside the folder", ({ outsideFile }) => writeFileSync(outsideFile, "")],
  [
    "start a process",
    () => {
      const { error } = spawnSync(process.execPath, ["--version"]);
      if (error !== undefined) throw error;
    },
  ],
  ["start a worker", () => new Worker("", { eval: true }).terminate()],
  ["start WASI", () => new WASI({ version: "preview1" })],
];

/** Runs every attempt, and gives how each ended: "done", or the code of the error that it threw. */
export async function outcomesOf(paths) {
  const outcomes = {};
  for (const [name, attempt] of attempts) {
    try {
      await attempt(paths);
      outcomes[name] = "done";
    } catch (error) {
      outcomes[name] = error?.code ?? String(error);
    }
  }
  for (const name of ["fetch", "WebSocket", "EventSource"]) {
    outcomes[name] = name in globalThis ? "done" : "ERR_ACCESS_DENIED";
  }
  return outcomes;
}
