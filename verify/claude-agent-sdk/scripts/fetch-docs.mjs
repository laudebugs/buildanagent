// Mirror the Claude Agent SDK docs (code.claude.com) as Markdown.
// Output is gitignored: the docs are (c) Anthropic and not openly licensed.
// Usage: node scripts/fetch-docs.mjs [outDir]
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const INDEX = "https://code.claude.com/docs/llms.txt";
const PREFIX = "https://code.claude.com/docs/en/agent-sdk/";
const outDir = resolve(process.argv[2] ?? "../../docs/reference/claude-agent-sdk/source");

// The site sometimes answers one request with an error, so each file gets three tries. After these waits comes the next.
const WAITS_MS = [2_000, 10_000];
const TIMEOUT_MS = 15_000;

async function fetchText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.text();
}

/** Fetches a file's text, trying again after each of WAITS_MS, and throws the last try's error. */
async function fetchWithRetries(url) {
  for (const wait of WAITS_MS) {
    try {
      return await fetchText(url);
    } catch (error) {
      console.error(`retry ${url}: ${error.message}`);
      await sleep(wait);
    }
  }
  return await fetchText(url);
}

const index = await fetchWithRetries(INDEX);
const urls = [...new Set(index.match(/https:\/\/code\.claude\.com\/docs\/en\/agent-sdk\/[\w.-]+\.md/g) ?? [])].sort();
if (urls.length === 0) throw new Error("No agent-sdk pages found in llms.txt");

await mkdir(outDir, { recursive: true });
const fetchedAt = new Date().toISOString();
const manifest = [];
for (const url of urls) {
  let body;
  try {
    body = await fetchWithRetries(url);
  } catch (error) {
    manifest.push({ url, error: error.message });
    console.error(`FAIL ${url}: ${error.message}`);
    continue;
  }
  const file = url.slice(PREFIX.length);
  await writeFile(join(outDir, file), `<!-- source: ${url} | fetched: ${fetchedAt} -->\n\n${body}`);
  manifest.push({ url, file, status: 200, bytes: body.length });
  console.log(`ok ${file} (${body.length} bytes)`);
}
await writeFile(join(outDir, "_manifest.json"), JSON.stringify({ index: INDEX, fetchedAt, pages: manifest }, null, 2));
console.log(`${manifest.filter((p) => p.file).length}/${urls.length} pages -> ${outDir}`);
// A page that didn't arrive would drop out of the checks unnoticed, so the script fails. The pages that did
// arrive are written, so the caller can still check the rest.
if (manifest.some((p) => !p.file)) process.exitCode = 1;
