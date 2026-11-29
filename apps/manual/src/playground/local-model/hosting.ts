// Where the local model comes from (book plan BK25), and the models the playground offers. WebLLM's prebuilt entries
// fetch a model's weights from Hugging Face and its compiled library from GitHub; MODEL_HOSTING is the one setting
// that names those places, so a copy on R2 can replace them by changing it alone. The book's content security policy
// lets a page and its workers connect to exactly the origins connectSources() derives from it, and a test holds
// public/_headers to that list.
//
// Hugging Face answers a request for a large file under `/resolve/` with a redirect to its CDN, and the browser follows
// it, so the CDN's host must be allowed too. The host is the one huggingface.co redirected to on 2026-11-29, for both
// the tokenizer and the weight shards; it depends on where the request comes from, so a reader elsewhere may be sent
// to another host, which the policy blocks and the playground reports as a failed download. R2 removes that risk.

/** The places a local model loads from. Every URL ends in a slash, and each is the start of a prebuilt entry's URL. */
export interface ModelHosting {
  /** Where a model's repository starts: a model's files are under `<weights><model id>/resolve/<revision>/`. */
  readonly weights: string;
  /** The origins `weights` redirects to for a file's bytes, such as Hugging Face's CDN. */
  readonly redirects: readonly string[];
  /** Where WebLLM's compiled model libraries start: a library is `<libraries><its path in the prebuilt entry>`. */
  readonly libraries: string;
}

/** WebLLM 0.2.89's own hosting, which its prebuilt entries name. */
export const WEBLLM_HOSTING: ModelHosting = {
  weights: "https://huggingface.co/mlc-ai/",
  redirects: ["https://us.aws.cdn.hf.co"],
  libraries: "https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/",
};

/** The hosting the playground uses: Hugging Face and GitHub for now, R2 later if the owner chooses it. */
export const MODEL_HOSTING: ModelHosting = WEBLLM_HOSTING;

/** The origins a page and its workers must be able to connect to for `hosting`, each once, in a fixed order. */
export function connectSources(hosting: ModelHosting): string[] {
  const origins = [hosting.weights, ...hosting.redirects, hosting.libraries].map((url) => new URL(url).origin);
  return [...new Set(origins)];
}

/** One model the playground can load: WebLLM's prebuilt id, the Hugging Face commit its weights load from, and names. */
export interface LocalModelSpec {
  /** The key the reader's choice names, such as `1.7b`. */
  readonly key: string;
  /** WebLLM's prebuilt model id. */
  readonly id: string;
  /** The model's name in the panel. */
  readonly label: string;
  /** The commit of the weights' repository, so every reader loads the weights T81a measured. */
  readonly revision: string;
  /** The weights' size, the `ParamBytes` of the revision's tensor-cache.json, in bytes. */
  readonly bytes: number;
}

/**
 * The models T81a's measurement passed, with the revisions it pinned (docs/research/book/tool-calling-on-small-browser-
 * models.md). Qwen3 0.6B failed it and is not offered.
 */
export const LOCAL_MODELS: readonly LocalModelSpec[] = [
  {
    key: "1.7b",
    id: "Qwen3-1.7B-q4f16_1-MLC",
    label: "Qwen3 1.7B",
    revision: "80b3abcec6c3b3f5355dc0cc99cc4fb578f192bc",
    bytes: 968_001_536,
  },
  {
    key: "4b",
    id: "Qwen3-4B-q4f16_1-MLC",
    label: "Qwen3 4B",
    revision: "a5c9fab855e3ccbdfed2e7e69683d75f30332161",
    bytes: 2_262_920_192,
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
 * `<weights><id>/resolve/<revision>/` and the library from the same path under `hosting.libraries`. Throws when the
 * record does not start where WebLLM's own hosting does, because the rewrite would then be wrong.
 */
export function pinnedRecord(record: PrebuiltRecord, spec: LocalModelSpec, hosting: ModelHosting): PrebuiltRecord {
  const repository = `${WEBLLM_HOSTING.weights}${spec.id}`;
  if (record.model_id !== spec.id) throw new HostingMismatchError(`the record is for ${record.model_id}`);
  if (record.model.replace(/\/+$/, "") !== repository) {
    throw new HostingMismatchError(`${spec.id}'s weights are at ${record.model}, not ${repository}`);
  }
  if (!record.model_lib.startsWith(WEBLLM_HOSTING.libraries)) {
    throw new HostingMismatchError(
      `${spec.id}'s library is at ${record.model_lib}, not under ${WEBLLM_HOSTING.libraries}`,
    );
  }
  return {
    ...record,
    model: `${hosting.weights}${spec.id}/resolve/${spec.revision}/`,
    model_lib: `${hosting.libraries}${record.model_lib.slice(WEBLLM_HOSTING.libraries.length)}`,
  };
}
