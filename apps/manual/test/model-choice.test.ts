// The playground's model choice and the sizes it shows (book plan BK25): the picker's groups and default, the stored
// choice and readiness with and without storage, the size reader over the committed measurement, the cache removal's
// sweep, and a scan that fails when the panel's code holds a size of its own instead of the manifest's.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript-api";
import { describe, expect, it } from "vitest";
import {
  belongsTo,
  type CacheStorageLike,
  hasCachedModel,
  removeCachedModel,
} from "../src/playground/local-model/cache.js";
import {
  LIBRARY_COMMIT,
  LOCAL_MODELS,
  MODEL_HOSTING,
  pinnedRecord,
  WEBLLM_HOSTING,
} from "../src/playground/local-model/hosting.js";
import {
  downloadSize,
  type MeasuredSizes,
  modelDownloads,
  StaleSizesError,
} from "../src/playground/local-model/model-sizes.js";
import {
  CHOICE_KEY,
  initialChoice,
  isModelKey,
  overrideOf,
  PICKER_GROUPS,
  READY_KEY,
  rememberedReady,
  rememberReady,
  SCRIPTED,
  storeChoice,
  storedChoice,
} from "../src/playground/model-choice.js";
import type { KeyValueStore } from "../src/playground/panel-state.js";

const APP = fileURLToPath(new URL("..", import.meta.url));
const measured = JSON.parse(
  readFileSync(join(APP, "src/playground/local-model/model-sizes.json"), "utf8"),
) as MeasuredSizes;

function memory(): KeyValueStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) };
}

const refusing: KeyValueStore = {
  getItem: () => {
    throw new DOMException("denied", "SecurityError");
  },
  setItem: () => {
    throw new DOMException("full", "QuotaExceededError");
  },
};

const spec17 = LOCAL_MODELS[0];
const spec4 = LOCAL_MODELS[1];
if (spec17 === undefined || spec4 === undefined) throw new Error("two local models are expected");

describe("the picker's models", () => {
  it("groups the scripted model and Qwen's two cleared models, and never offers 0.6B or SmolLM3", () => {
    expect(PICKER_GROUPS.map((group) => [group.provider, group.monogram, group.models])).toEqual([
      ["Scripted", "S", ["scripted"]],
      ["Qwen", "Q", ["1.7b", "4b"]],
    ]);
    expect(isModelKey("0.6b")).toBe(false);
    expect(isModelKey("smollm3")).toBe(false);
    for (const spec of LOCAL_MODELS) {
      expect(spec.licence).toBe("Apache-2.0");
      expect(spec.card).toMatch(/^https:\/\/huggingface\.co\/Qwen\/Qwen3-(1\.7B|4B)$/);
    }
  });

  it("starts on the scripted model, then the stored choice, then the address's override, which it never stores", () => {
    const storage = memory();
    expect(initialChoice({ search: "", storage })).toBe("scripted");
    expect(storeChoice(storage, SCRIPTED)).toBe(true);
    expect(storage.values.get(CHOICE_KEY)).toBe("scripted");
    expect(initialChoice({ search: "", storage })).toBe("scripted");
    expect(initialChoice({ search: "?local-model=4b", storage })).toBe("4b");
    expect(initialChoice({ search: "?local-model", storage })).toBe("1.7b");
    expect(initialChoice({ search: "?local-model=0.6b", storage })).toBe("scripted");
    expect(storage.values.get(CHOICE_KEY)).toBe("scripted");
    expect(overrideOf("?other=1")).toBeUndefined();
  });

  it("ignores a stored choice the picker no longer offers", () => {
    const storage = memory();
    storage.values.set(CHOICE_KEY, "0.6b");
    expect(storedChoice(storage)).toBeUndefined();
    expect(initialChoice({ search: "", storage })).toBe("scripted");
  });

  it("works without storage: nothing reads as stored, and writes report that they were refused", () => {
    expect(storedChoice(refusing)).toBeUndefined();
    expect(storedChoice(undefined)).toBeUndefined();
    expect(storeChoice(refusing, "4b")).toBe(false);
    expect(initialChoice({ search: "", storage: refusing })).toBe("scripted");
    expect(rememberedReady(refusing, spec17)).toBe(false);
    expect(rememberReady(refusing, spec17, true)).toBe(false);
  });

  it("remembers a download by its revision, forgets it on removal, and reads malformed storage as nothing", () => {
    const storage = memory();
    expect(rememberedReady(storage, spec17)).toBe(false);
    rememberReady(storage, spec17, true);
    rememberReady(storage, spec4, true);
    expect(rememberedReady(storage, spec17)).toBe(true);
    rememberReady(storage, spec17, false);
    expect(rememberedReady(storage, spec17)).toBe(false);
    expect(rememberedReady(storage, spec4)).toBe(true);
    // A download of another revision is not this model's download.
    storage.values.set(READY_KEY, JSON.stringify({ "4b": "0000000" }));
    expect(rememberedReady(storage, spec4)).toBe(false);
    for (const value of ["{", "[]", "null", '{"4b": 7}']) {
      storage.values.set(READY_KEY, value);
      expect(rememberedReady(storage, spec4)).toBe(false);
    }
  });
});

describe("the size reader", () => {
  it("sums each pinned model's downloaded files and its library from the committed measurement", () => {
    const downloads = modelDownloads(measured, LOCAL_MODELS);
    for (const spec of LOCAL_MODELS) {
      const entry = measured.models.find((model) => model.key === spec.key);
      if (entry === undefined) throw new Error(`no measurement for ${spec.key}`);
      const sum = entry.files.reduce((total, file) => total + file.bytes, 0) + entry.library.bytes;
      expect(downloads[spec.key]).toEqual({
        bytes: sum,
        files: entry.files.length + 1,
        repository: `mlc-ai/${spec.id}`,
        revision: spec.revision,
        measured: measured.measured,
      });
      expect(entry.source).toBe(`https://huggingface.co/api/models/mlc-ai/${spec.id}/tree/${spec.revision}`);
      expect(entry.files.map((file) => file.path)).toEqual(
        expect.arrayContaining(["mlc-chat-config.json", "tensor-cache.json", "tokenizer.json", "params_shard_0.bin"]),
      );
    }
    expect(measured.libraryCommit).toBe(LIBRARY_COMMIT);
  });

  it("fails on a measurement taken at another revision, library or commit, or one that misses a model", () => {
    const first = measured.models[0];
    if (first === undefined) throw new Error("empty measurement");
    const variants: unknown[] = [
      { ...measured, libraryCommit: "0".repeat(40) },
      { ...measured, models: measured.models.slice(1) },
      { ...measured, models: [{ ...first, revision: "0".repeat(40) }, ...measured.models.slice(1)] },
      {
        ...measured,
        models: [{ ...first, library: { ...first.library, path: "x.wasm" } }, ...measured.models.slice(1)],
      },
      {
        ...measured,
        models: [{ ...first, files: [...first.files, { path: "README.md", bytes: 1 }] }, ...measured.models.slice(1)],
      },
      { ...measured, models: [{ ...first, files: [] }] },
      null,
    ];
    for (const variant of variants) expect(() => modelDownloads(variant, LOCAL_MODELS)).toThrow(StaleSizesError);
  });

  it("words sizes in decimal units", () => {
    expect(downloadSize(986_150_347)).toBe("986 MB");
    expect(downloadSize(2_281_400_242)).toBe("2.28 GB");
    expect(downloadSize(2_075)).toBe("2 KB");
  });

  // The panel shows only the sizes the build put in the manifest. A size typed into the panel's code would go stale
  // when a revision changes, so this fails on any measured size, in bytes or in words; on any string or template text
  // that reads as a size in MB or GB; and on any number literal of ten million or more, exponents included, that is
  // not a power of ten (a unit). It reads every file of the playground's own modules, its page scripts and its frame.
  it("finds no size typed into the panel's code", () => {
    const downloads = Object.values(modelDownloads(measured, LOCAL_MODELS));
    const numbers = new Set<string>();
    for (const entry of measured.models) {
      for (const bytes of [entry.repositoryBytes, entry.library.bytes, ...entry.files.map((file) => file.bytes)]) {
        if (bytes >= 1_000_000) numbers.add(String(bytes));
      }
    }
    for (const download of downloads) numbers.add(String(download.bytes));
    const words = downloads.flatMap((download) => [
      downloadSize(download.bytes),
      `${Math.round(download.bytes / 1_000_000)} MB`,
      `${(download.bytes / 1_000_000).toFixed(1)} MB`,
    ]);
    const code = /\.(ts|mjs|js)$/;
    const walk = (dir: string): string[] =>
      readdirSync(join(APP, dir), { withFileTypes: true }).flatMap((entry) => {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) return walk(path);
        return /\.(ts|mjs|js|astro|html)$/.test(entry.name) ? [path] : [];
      });
    const files = [
      ...walk("src/playground"),
      ...walk("public/playground"),
      ...walk("src/components"),
      ...readdirSync(join(APP, "src/scripts"))
        .filter((name) => name.startsWith("playground") && code.test(name))
        .map((name) => `src/scripts/${name}`),
    ];
    expect(files).toEqual(
      expect.arrayContaining([
        "src/scripts/playground-model.ts",
        "src/playground/local-model/engine-worker.ts",
        "public/playground/frame.js",
      ]),
    );
    // The size pattern's legitimate matches, by file: the help text's size of esbuild, which no model pin changes.
    const allowed: Readonly<Record<string, readonly string[]>> = { "src/scripts/playground.ts": ["3 MB"] };
    const sizeWords = /\b\d+(\.\d+)?\s?(?:[KMG]i?B|(?:kilo|mega|giga)bytes?)\b/gi;
    for (const file of files) {
      const text = readFileSync(join(APP, file), "utf8");
      const digits = text.replace(/(\d)_(?=\d)/g, "$1");
      for (const number of numbers) expect(digits.includes(number), `${file} holds ${number}`).toBe(false);
      for (const word of words) expect(text.includes(word), `${file} holds "${word}"`).toBe(false);
      const { strings, literals } = code.test(file) ? tokensOf(file, text) : markupTokensOf(file, text);
      if (!code.test(file)) {
        for (const number of markupNumbers(text)) expect.fail(`${file} holds the number ${number} in its markup`);
      }
      for (const value of literals) {
        expect(value < 10_000_000 || /^10*$/.test(String(value)), `${file} holds the number ${value}`).toBe(true);
      }
      for (const literal of digits.match(/\b\d{8,}\b/g) ?? []) {
        expect(/^10*$/.test(literal), `${file} holds the number ${literal}`).toBe(true);
      }
      for (const string of strings) {
        for (const match of string.match(sizeWords) ?? []) {
          expect(allowed[file] ?? [], `${file} holds the size "${match}"`).toContain(match);
        }
      }
    }
  });

  it("catches a size hidden in an exponent or a template", () => {
    const { strings, literals } = tokensOf(
      "x.ts",
      ["const a = 9.86e8;", "const b = `about $", "{n} or 986 MB`;"].join(""),
    );
    expect(literals).toContain(986_000_000);
    expect(strings.some((text) => /986 MB/.test(text))).toBe(true);
  });

  it("reads the scripts of an .astro or .html file, and a bigint", () => {
    const astro = ["---", "const a = 986_000_000n;", "---", "<p>Hi</p>", "<script>const b = 9.86e8;</script>"].join(
      "\n",
    );
    expect(markupTokensOf("x.astro", astro).literals).toEqual([986_000_000, 986_000_000]);
    const html = '<p>Hi</p><script type="module">const c = `986 MB`;</script>';
    expect(markupTokensOf("x.html", html).strings.some((text) => /986 MB/.test(text))).toBe(true);
  });

  it("catches a number in an exponent or in groups of digits in the markup itself", () => {
    expect(markupNumbers(["---", "---", "<p>{9.86e8} bytes</p>"].join("\n"))).toEqual(["9.86e8"]);
    expect(markupNumbers("<p>{986_000_000}</p>")).toEqual(["986_000_000"]);
    expect(markupNumbers("<p>Qwen3 1.7B, 4 GB of memory</p>")).toEqual([]);
  });
});

/**
 * The numbers an .astro or .html file's whole text writes as an exponent or in groups of digits, which the scan's
 * plain digit check misses in a template expression such as `{9.86e8}`.
 */
function markupNumbers(text: string): string[] {
  return [...text.matchAll(/\b\d+(\.\d+)?e\d+\b/gi), ...text.matchAll(/\b\d{1,3}(_\d{3}){2,}\b/g)].map(
    (match) => match[0],
  );
}

/** The text of every string literal and template part in a script, and the value of every number literal. */
function tokensOf(file: string, text: string): { strings: string[]; literals: number[] } {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const strings: string[] = [];
  const literals: number[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) strings.push(node.text);
    if (ts.isNumericLiteral(node)) literals.push(Number(node.getText(source).replace(/_/g, "")));
    if (ts.isBigIntLiteral(node)) literals.push(Number(node.getText(source).replace(/[_n]/g, "")));
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { strings, literals };
}

/**
 * The same for an .astro or .html file: its whole text, for the sizes its markup shows, and the strings and numbers of
 * its frontmatter and its <script> blocks, which tokensOf() reads as TypeScript.
 */
function markupTokensOf(file: string, text: string): { strings: string[]; literals: number[] } {
  const scripts = [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((match) => match[1] ?? "");
  const frontmatter = file.endsWith(".astro") ? /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] : undefined;
  const parts = [...(frontmatter === undefined ? [] : [frontmatter]), ...scripts].map((code) =>
    tokensOf(`${file}.ts`, code),
  );
  return {
    strings: [text, ...parts.flatMap((part) => part.strings)],
    literals: parts.flatMap((part) => part.literals),
  };
}

describe("the model's files in the cache", () => {
  const record = pinnedRecord(
    {
      model: `${WEBLLM_HOSTING.weights}${spec17.id}`,
      model_id: spec17.id,
      model_lib: `${WEBLLM_HOSTING.libraries}${spec17.library}`,
    },
    spec17,
    MODEL_HOSTING,
  );
  const base = record.model;
  const other = `${WEBLLM_HOSTING.weights}${spec4.id}/resolve/${spec4.revision}/params_shard_0.bin`;

  const shardList = { records: [{ dataPath: "params_shard_0.bin" }, { dataPath: "params_shard_1.bin" }] };

  function fakeCaches(entries: Record<string, string[]>) {
    const stores = new Map(Object.entries(entries).map(([name, keys]) => [name, new Set(keys)]));
    const storage: CacheStorageLike = {
      async open(name) {
        const keys = stores.get(name) ?? new Set<string>();
        stores.set(name, keys);
        return {
          async match(request) {
            if (!keys.has(request)) return undefined;
            return { json: async () => (request.endsWith("/tensor-cache.json") ? shardList : {}) };
          },
          async keys() {
            return [...keys].map((url) => ({ url }));
          },
          async delete(request) {
            return keys.delete(request);
          },
        };
      },
    };
    return { storage, stores };
  }

  it("calls WebLLM's removal when the shard list is cached, and sweeps the rest of the model", async () => {
    const { storage, stores } = fakeCaches({
      "webllm/model": [`${base}tensor-cache.json`, `${base}params_shard_0.bin`, other],
      "webllm/config": [`${base}mlc-chat-config.json`],
      "webllm/wasm": [record.model_lib],
    });
    let webllm = 0;
    await removeCachedModel(record, storage, async () => {
      webllm += 1;
    });
    expect(webllm).toBe(1);
    expect([...(stores.get("webllm/model") ?? [])]).toEqual([other]);
    expect(stores.get("webllm/config")?.size).toBe(0);
    expect(stores.get("webllm/wasm")?.size).toBe(0);
  });

  it("skips WebLLM's removal, which would fetch the shard list, after a download that stopped before it", async () => {
    const { storage, stores } = fakeCaches({ "webllm/wasm": [record.model_lib], "webllm/config": [] });
    await removeCachedModel(record, storage, async () => {
      throw new Error("must not be called");
    });
    expect(stores.get("webllm/wasm")?.size).toBe(0);
    expect(belongsTo(other, record)).toBe(false);
  });

  it("sweeps the model at any revision and its library at any commit, and nothing of another model or the book", async () => {
    const oldWeights = `${WEBLLM_HOSTING.weights}${spec17.id}/resolve/0123456789abcdef/params_shard_0.bin`;
    const mainWeights = `${WEBLLM_HOSTING.weights}${spec17.id}/resolve/main/tokenizer.json`;
    const oldLibrary = `${WEBLLM_HOSTING.libraries}${spec17.library}`;
    const otherCommit = record.model_lib.replace(LIBRARY_COMMIT, "5b7251f3");
    const otherLibrary = `${MODEL_HOSTING.libraries}${spec4.library}`;
    const lookalike = `${WEBLLM_HOSTING.weights}${spec17.id}-extra/resolve/main/tokenizer.json`;
    const book = "https://manual.buildanagent.fyi/playground/manifest.json";
    const { storage, stores } = fakeCaches({
      "webllm/model": [oldWeights, mainWeights, other, lookalike],
      "webllm/wasm": [oldLibrary, otherCommit, otherLibrary],
      "webllm/config": [],
      "manual-offline": [book, oldWeights],
    });
    await removeCachedModel(record, storage, async () => {
      throw new Error("must not be called");
    });
    expect([...(stores.get("webllm/model") ?? [])]).toEqual([other, lookalike]);
    expect([...(stores.get("webllm/wasm") ?? [])]).toEqual([otherLibrary]);
    expect([...(stores.get("manual-offline") ?? [])]).toEqual([book, oldWeights]);
  });

  it("reads as cached only when the shards, the tokenizer, the chat config and the library are all there", async () => {
    const complete = {
      "webllm/model": [
        `${base}tensor-cache.json`,
        `${base}params_shard_0.bin`,
        `${base}params_shard_1.bin`,
        `${base}tokenizer.json`,
      ],
      "webllm/config": [`${base}mlc-chat-config.json`],
      "webllm/wasm": [record.model_lib],
    };
    expect(await hasCachedModel(record, fakeCaches(complete).storage)).toBe(true);
    for (const [scope, keys] of Object.entries(complete)) {
      for (const key of keys) {
        const partial = { ...complete, [scope]: keys.filter((each) => each !== key) };
        expect(await hasCachedModel(record, fakeCaches(partial).storage), `without ${key}`).toBe(false);
      }
    }
  });
});
