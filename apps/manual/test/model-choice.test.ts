// The playground's model choice and the sizes it shows (book plan BK25): the picker's groups and default, the stored
// choice and readiness with and without storage, the size reader over the committed measurement, the cache removal's
// sweep, and a scan that fails when the panel's code holds a size of its own instead of the manifest's.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { belongsTo, type CacheStorageLike, removeCachedModel } from "../src/playground/local-model/cache.js";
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
  // when a revision changes, so this fails on any measured size, in bytes or in words, and on any literal of ten
  // million or more that is not a power of ten (a unit), in the page scripts and the playground's own modules.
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
    const dirs = ["src/scripts", "src/playground", "src/playground/local-model", "src/components"];
    const files = dirs.flatMap((dir) =>
      readdirSync(join(APP, dir))
        .filter((name) => /\.(ts|astro)$/.test(name))
        .map((name) => join(dir, name)),
    );
    expect(files).toContain("src/scripts/playground-model.ts");
    for (const file of files) {
      const text = readFileSync(join(APP, file), "utf8");
      const digits = text.replace(/(\d)_(?=\d)/g, "$1");
      for (const number of numbers) expect(digits.includes(number), `${file} holds ${number}`).toBe(false);
      for (const word of words) expect(text.includes(word), `${file} holds "${word}"`).toBe(false);
      for (const literal of digits.match(/\b\d{8,}\b/g) ?? []) {
        expect(/^10*$/.test(literal), `${file} holds the number ${literal}`).toBe(true);
      }
    }
  });
});

describe("removing a model from the cache", () => {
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

  function fakeCaches(entries: Record<string, string[]>) {
    const stores = new Map(Object.entries(entries).map(([name, keys]) => [name, new Set(keys)]));
    const storage: CacheStorageLike = {
      async open(name) {
        const keys = stores.get(name) ?? new Set<string>();
        stores.set(name, keys);
        return {
          async match(request) {
            return keys.has(request) ? {} : undefined;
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
});
