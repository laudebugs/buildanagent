// Serves the built docs on a loopback port with the response headers that `dist/_headers` gives Cloudflare, so the
// browser checks run each page under the same content security policy the deployed site sends.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, normalize, sep } from "node:path";

/** One header operation of a `_headers` rule: set a value, or (`!`) drop what earlier rules set. */
type Operation =
  | { readonly kind: "set"; readonly name: string; readonly value: string }
  | { readonly kind: "drop"; readonly name: string };

/** One `_headers` rule: a path pattern and its operations, in file order. */
export interface HeaderRule {
  readonly pattern: string;
  readonly operations: readonly Operation[];
}

/**
 * Parses the subset of Cloudflare's `_headers` format the docs use: a path that starts with `/` and may hold `*`
 * splats, then indented `Name: value` lines and `! Name` lines. Anything else throws, so a new kind of rule in the
 * file fails the check instead of being served wrongly.
 */
export function parseHeaders(text: string): HeaderRule[] {
  const rules: { pattern: string; operations: Operation[] }[] = [];
  for (const [index, line] of text.split("\n").entries()) {
    const where = `_headers line ${index + 1}`;
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      if (!line.startsWith("/") || /[:]/.test(line)) throw new Error(`${where}: unsupported rule pattern ${line}`);
      rules.push({ pattern: line.trim(), operations: [] });
      continue;
    }
    const rule = rules.at(-1);
    if (rule === undefined) throw new Error(`${where}: a header comes before any rule`);
    const drop = /^\s+!\s*([\w-]+)\s*$/.exec(line);
    const set = /^\s+([\w-]+):\s*(.+)$/.exec(line);
    if (drop?.[1] !== undefined) rule.operations.push({ kind: "drop", name: drop[1].toLowerCase() });
    else if (set?.[1] !== undefined && set[2] !== undefined) {
      rule.operations.push({ kind: "set", name: set[1].toLowerCase(), value: set[2].trim() });
    } else throw new Error(`${where}: unsupported header line ${line.trim()}`);
  }
  return rules;
}

const matches = (pattern: string, path: string): boolean =>
  new RegExp(
    `^${pattern
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*")}$`,
  ).test(path);

/**
 * The headers for `path`, applying every matching rule in file order: a value joins earlier values of the same name
 * with a comma, as Cloudflare joins them, and a drop removes them.
 */
export function headersFor(rules: readonly HeaderRule[], path: string): Map<string, string> {
  const values = new Map<string, string[]>();
  for (const rule of rules) {
    if (!matches(rule.pattern, path)) continue;
    for (const operation of rule.operations) {
      if (operation.kind === "drop") values.delete(operation.name);
      else values.set(operation.name, [...(values.get(operation.name) ?? []), operation.value]);
    }
  }
  return new Map([...values].map(([name, list]) => [name, list.join(", ")]));
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

/** Serves `root` on a free loopback port. A folder serves its `index.html`; a missing file gets `404.html` and a 404. */
export async function serveDist(root: string): Promise<{ server: Server; port: number }> {
  const rules = parseHeaders(readFileSync(join(root, "_headers"), "utf8"));
  const base = root.endsWith(sep) ? root : root + sep;
  const server = createServer((request, response) => {
    let path: string;
    try {
      path = decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname);
    } catch {
      response.writeHead(400).end("bad request");
      return;
    }
    let file = join(base, normalize(path));
    if (!file.startsWith(base) && `${file}${sep}` !== base) {
      response.writeHead(400).end("bad request");
      return;
    }
    let status = 200;
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!existsSync(file) || file.endsWith(`${sep}_headers`)) {
      status = 404;
      file = join(base, "404.html");
    }
    for (const [name, value] of headersFor(rules, path)) response.setHeader(name, value);
    response.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
    response.setHeader("cache-control", "no-store");
    response.statusCode = status;
    createReadStream(file)
      .on("error", () => response.destroy())
      .pipe(response);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the server has no port");
  return { server, port: address.port };
}
