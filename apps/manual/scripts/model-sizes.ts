// Measures what each local model downloads and writes src/playground/local-model/model-sizes.json (book plan BK25).
// For each model in LOCAL_MODELS it reads Hugging Face's tree API at the model's pinned revision,
// https://huggingface.co/api/models/<repository>/tree/<revision>, which lists every file with its size, and keeps the
// files WebLLM fetches (DOWNLOADED_FILE in model-sizes.ts). It reads the compiled library's size from GitHub's contents API
// at LIBRARY_COMMIT. This is the only step that needs the network: the build reads the committed JSON and fails when
// it no longer matches the pins (model-sizes.ts), so a change of revision means running this script again.
//
//   pnpm --filter @buildanagent/manual model-sizes            measure and write the JSON
//   pnpm --filter @buildanagent/manual model-sizes -- --check measure and fail if the committed JSON differs
//   pnpm --filter @buildanagent/manual model-sizes -- --more  measure the tool-calling spike's extra models instead
//                                                            (MORE_MODELS, at MORE_LIBRARY_COMMIT), into
//                                                            more-models-sizes.json in
//                                                            docs/research/book/tool-calling-spike-run/
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { LIBRARY_COMMIT, LOCAL_MODELS, type LocalModelSpec } from "../src/playground/local-model/hosting.js";
import { DOWNLOADED_FILE, type MeasuredModel, type MeasuredSizes } from "../src/playground/local-model/model-sizes.js";
import { MORE_LIBRARY_COMMIT, MORE_MODELS } from "./tool-calling-spike.mjs";

const PLAYGROUND_OUT = fileURLToPath(new URL("../src/playground/local-model/model-sizes.json", import.meta.url));
const MORE_OUT = fileURLToPath(
  new URL("../../../docs/research/book/tool-calling-spike-run/more-models-sizes.json", import.meta.url),
);
const LIBRARIES = "mlc-ai/binary-mlc-llm-libs";

interface TreeEntry {
  readonly type: string;
  readonly path: string;
  readonly size: number;
}

async function json(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: { accept: "application/json", "user-agent": "manual-model-sizes" } });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

/** Every file of a repository at a revision, following the tree API's pages (its Link header) if it has several. */
async function tree(repository: string, revision: string): Promise<{ source: string; entries: TreeEntry[] }> {
  const source = `https://huggingface.co/api/models/${repository}/tree/${revision}`;
  const entries: TreeEntry[] = [];
  let next: string | undefined = `${source}?recursive=true`;
  while (next !== undefined) {
    const response: Response = await fetch(next, { headers: { accept: "application/json" } });
    if (!response.ok) throw new Error(`${next} answered ${response.status}`);
    entries.push(...((await response.json()) as TreeEntry[]));
    next = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get("link") ?? "")?.[1];
  }
  return { source, entries: entries.filter((entry) => entry.type === "file") };
}

/** What measure() reads of a model: its key, WebLLM id, weights revision and library path. */
type MeasuredSpec = Pick<LocalModelSpec, "key" | "id" | "revision" | "library">;

async function measure(spec: MeasuredSpec, libraryCommit: string): Promise<MeasuredModel> {
  const repository = `mlc-ai/${spec.id}`;
  const { source, entries } = await tree(repository, spec.revision);
  const files = entries
    .filter((entry) => DOWNLOADED_FILE.test(entry.path))
    .map((entry) => ({ path: entry.path, bytes: entry.size }))
    .sort((a, b) => a.path.localeCompare(b.path, "en", { numeric: true }));
  if (!files.some((file) => file.path === "tensor-cache.json"))
    throw new Error(`${repository} has no tensor-cache.json`);
  const libraryPath = `web-llm-models/${spec.library}?ref=${libraryCommit}`;
  const librarySource = `https://api.github.com/repos/${LIBRARIES}/contents/${libraryPath}`;
  const library = (await json(librarySource)) as { size?: unknown };
  if (typeof library.size !== "number") throw new Error(`${librarySource} gave no size`);
  return {
    key: spec.key,
    repository,
    revision: spec.revision,
    source,
    files,
    repositoryBytes: entries.reduce((sum, entry) => sum + entry.size, 0),
    library: { path: spec.library, bytes: library.size, source: librarySource },
  };
}

// pnpm passes the `--` of `pnpm model-sizes -- --check` through; it separates nothing here.
const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: { check: { type: "boolean", default: false }, more: { type: "boolean", default: false } },
});
const OUT = values.more ? MORE_OUT : PLAYGROUND_OUT;
const libraryCommit = values.more ? MORE_LIBRARY_COMMIT : LIBRARY_COMMIT;
const specs: MeasuredSpec[] = values.more
  ? Object.entries(MORE_MODELS).map(([key, model]) => ({ key, ...model.webllm }))
  : [...LOCAL_MODELS];
const models = await Promise.all(specs.map((spec) => measure(spec, libraryCommit)));
const committed = existsSync(OUT) ? (JSON.parse(readFileSync(OUT, "utf8")) as MeasuredSizes) : undefined;
const strip = (sizes: MeasuredSizes | undefined) =>
  JSON.stringify(sizes === undefined ? null : { ...sizes, measured: "" });
const sizes: MeasuredSizes = { measured: new Date().toISOString().slice(0, 10), libraryCommit, models };
if (values.check) {
  if (strip(sizes) !== strip(committed)) {
    console.error(`${OUT} differs from the repositories: run the script without --check to rewrite it`);
    process.exit(1);
  }
  console.log(`${OUT} matches the repositories (measured ${committed?.measured})`);
} else {
  // Keep the date of the last measurement when nothing changed, so a rerun leaves the file alone.
  const out = committed !== undefined && strip(sizes) === strip(committed) ? committed : sizes;
  writeFileSync(OUT, `${JSON.stringify(out, null, 2)}\n`);
  for (const model of models) {
    const bytes = model.files.reduce((sum, file) => sum + file.bytes, 0) + model.library.bytes;
    console.log(`${model.key}: ${model.files.length} files and the library, ${bytes} bytes`);
  }
}
