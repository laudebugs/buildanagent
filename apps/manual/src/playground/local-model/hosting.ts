// Where the local model comes from (book plan BK25), and the models the playground offers. WebLLM's prebuilt entries
// fetch a model's weights from Hugging Face and its compiled library from GitHub; MODEL_HOSTING is the one setting
// that names those places, so a copy on R2 can replace them by changing it alone. Only the engine worker connects to
// them: public/_headers gives /playground/local-model/* its own content security policy, whose connect-src is exactly
// what connectSources() derives from this setting, and a test holds the file to that list. Every page keeps
// connect-src 'self'.
//
// Hugging Face answers a request for a large file under `/resolve/` with a redirect to its CDN, and the browser follows
// it, so the CDN must be allowed too. On 2026-11-29 huggingface.co sent a request from the United States to
// us.aws.cdn.hf.co; the host depends on where the request comes from, and Hugging Face also serves files from
// cdn-lfs*.hf.co and cas-bridge.xethub.hf.co, so the policy allows every host under hf.co.
//
// WebLLM's records name its libraries on the binary-mlc-llm-libs repository's main branch, which can change under a
// reader. MODEL_HOSTING pins them to one commit instead, and each model carries the SRI hashes of its library, its chat
// config and its tokenizer, which WebLLM checks after each download and before it uses the file.

/** The places a local model loads from. Every URL ends in a slash, and each is the start of a prebuilt entry's URL. */
export interface ModelHosting {
  /** Where a model's repository starts: a model's files are under `<weights><model id>/resolve/<revision>/`. */
  readonly weights: string;
  /**
   * Where `weights` redirects a file's bytes to, such as Hugging Face's CDN, as content security policy host sources:
   * an https origin, or `https://*.<domain>` for every host under a domain.
   */
  readonly redirects: readonly string[];
  /** Where WebLLM's compiled model libraries start: a library is `<libraries><its path in the prebuilt entry>`. */
  readonly libraries: string;
}

/** WebLLM 0.2.89's own hosting, which its prebuilt entries name: the libraries on the main branch. */
export const WEBLLM_HOSTING: ModelHosting = {
  weights: "https://huggingface.co/mlc-ai/",
  redirects: ["https://*.hf.co"],
  libraries: "https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/",
};

/**
 * The commit of mlc-ai/binary-mlc-llm-libs the libraries load from: "[WASM] Add v0_2_87 models (#168)", 2026-10-30,
 * the last commit to touch the v0_2_87 Qwen3 libraries as of 2026-11-29, when main was at 5b7251f3 and served the
 * same bytes.
 */
export const LIBRARY_COMMIT = "146ed9cd4b4062e967b017fd2291f7106b50599f";

/** The hosting the playground uses: Hugging Face, and GitHub at LIBRARY_COMMIT; R2 later if the owner chooses it. */
export const MODEL_HOSTING: ModelHosting = {
  ...WEBLLM_HOSTING,
  libraries: `https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/${LIBRARY_COMMIT}/web-llm-models/`,
};

/** The sources the engine worker must be able to connect to for `hosting`, each once, in a fixed order. */
export function connectSources(hosting: ModelHosting): string[] {
  const origin = (url: string) => new URL(url).origin;
  return [...new Set([origin(hosting.weights), ...hosting.redirects, origin(hosting.libraries)])];
}

/** The SRI hashes WebLLM checks for one model (web-llm 0.2.89, lib/integrity.d.ts), all sha384. */
export interface ModelIntegrity {
  /** The model's `mlc-chat-config.json` at its revision. */
  readonly config: string;
  /** The compiled library, `library` under MODEL_HOSTING.libraries. */
  readonly model_lib: string;
  /** The tokenizer files WebLLM reads, by name: only `tokenizer.json` for Qwen3. */
  readonly tokenizer: Readonly<Record<string, string>>;
}

/** One model the playground can load: WebLLM's prebuilt id, the Hugging Face commit its weights load from, and names. */
export interface LocalModelSpec {
  /** The key the reader's choice names, such as `1.7b`. */
  readonly key: string;
  /** WebLLM's prebuilt model id. */
  readonly id: string;
  /** The model's name in the panel. */
  readonly label: string;
  /** The commit of the weights' repository, so every reader loads the weights the measurement passed. */
  readonly revision: string;
  /** The library's path under the hosting's `libraries`, as WebLLM's record names it; the hashes are for this file. */
  readonly library: string;
  /** The hashes of the files at `revision` and of `library` at LIBRARY_COMMIT, computed on 2026-11-29. */
  readonly integrity: ModelIntegrity;
  /** The original model's card on Hugging Face, which states its licence. */
  readonly card: string;
  /** The licence that card states, as its SPDX id. */
  readonly licence: string;
}

/**
 * The models that passed the tool-calling measurement, with the revisions it pinned: Qwen3 1.7B and 4B ran every
 * listing's loop through the manual JSON bridge, and Qwen3 0.6B answered without calling the tools it needed, so it is
 * not offered (docs/research/book/tool-calling-on-small-browser-models.md).
 */
export const LOCAL_MODELS: readonly LocalModelSpec[] = [
  {
    key: "1.7b",
    id: "Qwen3-1.7B-q4f16_1-MLC",
    label: "Qwen3 1.7B",
    revision: "80b3abcec6c3b3f5355dc0cc99cc4fb578f192bc",
    library: "v0_2_87/base/Qwen3-1.7B-q4f16_1_cs1k-webgpu.wasm",
    integrity: {
      config: "sha384-X+UwGfB2vtN1DuSZFxz1/41rzSrFguvyGeha2kgsNuD8HOxT7CgMQqI+8+70J0co",
      model_lib: "sha384-HYefZvkREfflCquVaivHxf5fs3k3OYE6Zs8texL5vI6FP3g+HWIx8B5/rQu2IvO+",
      tokenizer: { "tokenizer.json": "sha384-bBcp1iraOY8O3lJXFKDjSlRbqFZ2wbSX1HMscuq4lbj4bO+YyBt2tRf6Kj8+hxFw" },
    },
    card: "https://huggingface.co/Qwen/Qwen3-1.7B",
    licence: "Apache-2.0",
  },
  {
    key: "4b",
    id: "Qwen3-4B-q4f16_1-MLC",
    label: "Qwen3 4B",
    revision: "a5c9fab855e3ccbdfed2e7e69683d75f30332161",
    library: "v0_2_87/base/Qwen3-4B-q4f16_1_cs1k-webgpu.wasm",
    integrity: {
      config: "sha384-Yo1DjNqBDvWubvvsyygtHsm1QMVZSH2/kEysKCGdOFTlH3pYFhOkkv5HTm9H7EBV",
      model_lib: "sha384-cwAPeZ0xlwml4GreBfWz6rgWtDDJX94WJKQozkQMBK9DNE3aPvYeYOWKlHhrMbry",
      tokenizer: { "tokenizer.json": "sha384-bBcp1iraOY8O3lJXFKDjSlRbqFZ2wbSX1HMscuq4lbj4bO+YyBt2tRf6Kj8+hxFw" },
    },
    card: "https://huggingface.co/Qwen/Qwen3-4B",
    licence: "Apache-2.0",
  },
];

/** The model the playground loads when the reader asks for a local model without naming one. */
export const DEFAULT_LOCAL_MODEL = "1.7b";

/** The model a key names, or undefined. */
export const localModelOf = (key: string | null | undefined): LocalModelSpec | undefined =>
  LOCAL_MODELS.find((model) => model.key === key);

/** The fields of a WebLLM prebuilt model record that the playground reads and rewrites. */
export interface PrebuiltRecord {
  readonly model: string;
  readonly model_id: string;
  readonly model_lib: string;
  readonly [key: string]: unknown;
}

/** Thrown when a prebuilt record names another host than WEBLLM_HOSTING, as a WebLLM upgrade might. */
export class HostingMismatchError extends Error {
  override readonly name = "HostingMismatchError";
}

/**
 * The prebuilt record for `spec`, moved onto `hosting` and pinned to the spec's revision: the weights load from
 * `<weights><id>/resolve/<revision>/`, the library from `spec.library` under `hosting.libraries`, and the record
 * carries the spec's hashes. Throws when the record does not start where WebLLM's own hosting does, or names another
 * library than the one the hashes are for, because the rewrite would then be wrong.
 */
export function pinnedRecord(record: PrebuiltRecord, spec: LocalModelSpec, hosting: ModelHosting): PrebuiltRecord {
  const repository = `${WEBLLM_HOSTING.weights}${spec.id}`;
  if (record.model_id !== spec.id) throw new HostingMismatchError(`the record is for ${record.model_id}`);
  if (record.model.replace(/\/+$/, "") !== repository) {
    throw new HostingMismatchError(`${spec.id}'s weights are at ${record.model}, not ${repository}`);
  }
  const library = `${WEBLLM_HOSTING.libraries}${spec.library}`;
  if (record.model_lib !== library) {
    throw new HostingMismatchError(`${spec.id}'s library is ${record.model_lib}, not ${library}`);
  }
  return {
    ...record,
    model: `${hosting.weights}${spec.id}/resolve/${spec.revision}/`,
    model_lib: `${hosting.libraries}${spec.library}`,
    integrity: { ...spec.integrity, onFailure: "error" },
  };
}
