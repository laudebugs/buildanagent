/**
 * The guard of `check-runner.ts`: loaded with `--import` before anything else in the process that runs a check. Node's
 * `--permission` flags keep a check from the files outside its folder and from other programs. On Node 22 and 24 they
 * leave the network and `node:sqlite` open, and on every version they let a process signal another one, so this file
 * switches those off. It stops accidents, and no code that means to get out.
 *
 * Node runs this file as it is, so it uses nothing but Node's modules, and only TypeScript that Node can strip.
 */
import Module, { registerHooks, syncBuiltinESMExports } from "node:module";
import net from "node:net";
import os from "node:os";
import process from "node:process";
import v8 from "node:v8";

const REFUSED_MODULES: ReadonlySet<string> = new Set([
  "dgram",
  "dns",
  "dns/promises",
  "http",
  "http2",
  "https",
  "inspector",
  "inspector/promises",
  "net",
  "quic",
  "sqlite",
  "tls",
  // Writes a log file, although the flags refuse every write.
  "trace_events",
  // Node's older names for the parts of the modules above.
  "_http_agent",
  "_http_client",
  "_http_common",
  "_http_incoming",
  "_http_outgoing",
  "_http_server",
  "_tls_common",
  "_tls_wrap",
]);

/** An error with the code that Node's own flags give, so a check and its author meet one code for every refusal. */
function refusal(what: string): Error {
  return Object.assign(new Error(`A check can't use ${what}`), { code: "ERR_ACCESS_DENIED" });
}

function refuseModule(specifier: string): void {
  const name = specifier.replace(/^node:/, "");
  if (REFUSED_MODULES.has(name)) throw refusal(name);
}

/** Replaces a member for good, so a check or a library in it can't put the original back. */
function lock(owner: object, member: string, value: unknown): void {
  Object.defineProperty(owner, member, { value, writable: false, configurable: false, enumerable: true });
}

function switchOff(owner: object, label: string, members: readonly string[]): void {
  for (const member of members) {
    lock(owner, member, () => {
      throw refusal(`${label}.${member}`);
    });
  }
}

// `import`, `import()` and `require()` all pass through this hook.
registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context);
    refuseModule(resolved.url);
    return resolved;
  },
});
const getBuiltinModule = process.getBuiltinModule;
lock(process, "getBuiltinModule", (id: string) => {
  refuseModule(String(id));
  return getBuiltinModule(id);
});
// A hook of the check's own would run before the one above and could give a refused module another name.
switchOff(Module, "module", ["registerHooks"]);

for (const name of ["fetch", "WebSocket", "EventSource"]) Reflect.deleteProperty(globalThis, name);

// `process.stderr` is a pipe here, so it leads to the network's `Socket` class and to the handle below it. The
// handle's `bind` creates a file, although the flags refuse every write.
switchOff(net.Socket.prototype, "socket", ["connect"]);
const pipe = (process.stderr as unknown as { readonly _handle: object })._handle;
switchOff(Object.getPrototypeOf(pipe), "pipe", ["bind", "connect", "listen"]);

switchOff(process, "process", ["binding", "_linkedBinding", "kill", "_kill", "_debugProcess"]);
switchOff(os, "os", ["setPriority"]);
// It writes a file when the memory runs out, although the flags refuse every write.
switchOff(v8, "v8", ["setHeapSnapshotNearHeapLimit"]);

// Electron's `fs` reads the archives of every app on the computer, although the flags refuse the same files to Node.
if (process.versions.electron !== undefined) lock(process, "noAsar", true);
// In an Electron app this variable starts the process as Node. A check sees the same environment everywhere.
Reflect.deleteProperty(process.env, "ELECTRON_RUN_AS_NODE");

// Passes the replaced members on to code that imports them by name, as in `import { kill } from "node:process"`.
syncBuiltinESMExports();
