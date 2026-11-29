// How much a local model downloads, read from the measured sizes in model-sizes.json (book plan BK25). The sizes are
// the pinned repositories' own file sizes: scripts/model-sizes.ts sums them from Hugging Face's tree API at each
// model's revision, and from GitHub's contents API for its library at LIBRARY_COMMIT, and writes the JSON, which is
// committed so the build and CI never need the network. The playground's build reads the JSON through
// modelDownloads(), which fails when a model's revision, repository or library differs from hosting.ts, so a changed
// pin cannot ship with the old pin's sizes. The panel shows only what the manifest carries, never a number of its own,
// and a test fails when a size appears in the panel's code.
import { LIBRARY_COMMIT, type LocalModelSpec } from "./hosting.js";

/** The files WebLLM 0.2.89 fetches from a model's repository: its chat config, tensor cache, tokenizer and shards. */
export const DOWNLOADED_FILE = /^(mlc-chat-config\.json|tensor-cache\.json|tokenizer\.json|params_shard_\d+\.bin)$/;

/** One measured file. */
export interface MeasuredFile {
  readonly path: string;
  readonly bytes: number;
}

/** One model's measurement, as model-sizes.json holds it. */
export interface MeasuredModel {
  readonly key: string;
  readonly repository: string;
  readonly revision: string;
  /** The API address the files were read from. */
  readonly source: string;
  /** The files WebLLM fetches (DOWNLOADED_FILE), with their sizes at the revision. */
  readonly files: readonly MeasuredFile[];
  /** Every file in the repository at the revision, summed, for the record. */
  readonly repositoryBytes: number;
  readonly library: { readonly path: string; readonly bytes: number; readonly source: string };
}

/** The whole of model-sizes.json. */
export interface MeasuredSizes {
  readonly measured: string;
  readonly libraryCommit: string;
  readonly models: readonly MeasuredModel[];
}

/** What one model downloads, as the manifest carries it to the panel. */
export interface ModelDownload {
  /** The bytes a first load fetches: the repository's files WebLLM reads, plus the library. */
  readonly bytes: number;
  /** How many files that is. */
  readonly files: number;
  /** The repository and revision the weights come from, such as `mlc-ai/Qwen3-1.7B-q4f16_1-MLC`. */
  readonly repository: string;
  readonly revision: string;
  /** The day the sizes were measured. */
  readonly measured: string;
}

/** Thrown when model-sizes.json does not describe the pinned models. */
export class StaleSizesError extends Error {
  override readonly name = "StaleSizesError";
}

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

function checkShape(value: unknown): asserts value is MeasuredSizes {
  const sizes = value as Partial<MeasuredSizes> | null;
  if (typeof sizes?.measured !== "string" || typeof sizes.libraryCommit !== "string" || !Array.isArray(sizes.models)) {
    throw new StaleSizesError("model-sizes.json is not a measurement: it needs measured, libraryCommit and models");
  }
  for (const model of sizes.models as Partial<MeasuredModel>[]) {
    const filesHold =
      Array.isArray(model.files) &&
      model.files.length > 0 &&
      model.files.every((file) => typeof file?.path === "string" && isCount(file.bytes));
    if (typeof model.key !== "string" || !filesHold || !isCount(model.library?.bytes)) {
      throw new StaleSizesError(`model-sizes.json has a malformed entry for ${String(model.key)}`);
    }
  }
}

/**
 * Each pinned model's download, from the measurement. Throws a StaleSizesError when the measurement misses a model or
 * was taken at another revision, repository or library than `models` and LIBRARY_COMMIT pin: run
 * `pnpm --filter @buildanagent/manual model-sizes` to measure again.
 */
export function modelDownloads(
  measured: unknown,
  models: readonly LocalModelSpec[],
  libraryCommit: string = LIBRARY_COMMIT,
): Record<string, ModelDownload> {
  checkShape(measured);
  const stale = (why: string) => new StaleSizesError(`model-sizes.json is stale: ${why}. Run the model-sizes script.`);
  if (measured.libraryCommit !== libraryCommit) {
    throw stale(`it measured the libraries at ${measured.libraryCommit}, not ${libraryCommit}`);
  }
  const downloads: Record<string, ModelDownload> = {};
  for (const spec of models) {
    const entry = measured.models.find((model) => model.key === spec.key);
    if (entry === undefined) throw stale(`it has no entry for ${spec.key}`);
    if (entry.repository !== `mlc-ai/${spec.id}`) throw stale(`${spec.key} names ${entry.repository}`);
    if (entry.revision !== spec.revision) throw stale(`${spec.key} was measured at ${entry.revision}`);
    if (entry.library.path !== spec.library) throw stale(`${spec.key}'s library is ${entry.library.path}`);
    const unexpected = entry.files.find((file) => !DOWNLOADED_FILE.test(file.path));
    if (unexpected !== undefined) throw stale(`${spec.key} lists ${unexpected.path}, which WebLLM does not fetch`);
    const weights = entry.files.reduce((sum, file) => sum + file.bytes, 0);
    downloads[spec.key] = {
      bytes: weights + entry.library.bytes,
      files: entry.files.length + 1,
      repository: entry.repository,
      revision: entry.revision,
      measured: measured.measured,
    };
  }
  return downloads;
}

/** A download's size in words, such as "512 MB" or "1.25 GB", in the decimal units a browser's storage settings use. */
export function downloadSize(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
  if (bytes >= 1_000_000) return `${Math.round(bytes / 1_000_000)} MB`;
  return `${Math.max(1, Math.round(bytes / 1000))} KB`;
}
