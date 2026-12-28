// Checks a generated board page without a browser: every inline <script> must parse, and the data block must be valid JSON.
// Usage: node scripts/check-board-page.mjs [docs/todos/board.html]
// Portable (no shell quoting, no temporary file). It cannot run the page; open the page in a browser for that.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const file = resolve(root, process.argv[2] || "docs/todos/board.html");
let html;
try { html = readFileSync(file, "utf8"); } catch (e) { console.error(`Cannot read ${file}: ${e.message}`); process.exit(2); }
let scripts = 0, failed = 0;
for (const m of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
  const attrs = m[1], body = m[2];
  scripts++;
  try {
    if (/type="application\/json"/.test(attrs)) JSON.parse(body);
    else new vm.Script(body, { filename: `inline-script-${scripts}` });
  } catch (e) { failed++; console.error(`Script ${scripts}: ${e.message}`); }
}
if (!scripts) { console.error("No <script> found: this is not a board page."); process.exit(1); }
if (failed) process.exit(1);
console.log(`page scripts: ${scripts} checked, syntax ok`);
