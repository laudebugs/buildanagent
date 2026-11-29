// The playground's model choice that needs no page (book plan BK25): which models the picker offers and how it groups
// them, which one a page starts on, and what the reader's browser remembers about them. src/scripts/playground-model.ts
// uses it, and test/model-choice.test.ts tests it.
//
// The reader's choice and each model's readiness live in localStorage, and every read and write goes through
// readStored() and writeStored(), which turn a refusal into "nothing stored", so the picker works without storage and
// only forgets the choice when the page closes.
import { DEFAULT_LOCAL_MODEL, LOCAL_MODELS, type LocalModelSpec, localModelOf } from "./local-model/hosting.js";
import { type KeyValueStore, readStored, writeStored } from "./panel-state.js";

/** Where the reader's model choice is kept: `scripted` or a local model's key. */
export const CHOICE_KEY = "manual-playground-model";

/** Where the models that finished downloading are kept, as JSON from each model's key to the revision it downloaded. */
export const READY_KEY = "manual-playground-model-ready";

/** The query parameter that overrides the choice for one page, for testing and debugging; it is never stored. */
export const MODEL_PARAMETER = "local-model";

/** The scripted model's key. */
export const SCRIPTED = "scripted";

/** A model the picker offers: the scripted model, or one of the local models. */
export type ModelKey = typeof SCRIPTED | LocalModelSpec["key"];

/** One group of the picker: a provider, the monogram its badge shows, and its models. */
export interface PickerGroup {
  readonly provider: string;
  /** The badge's letter. The picker draws monograms because no vendor's terms clearly allow its official mark. */
  readonly monogram: string;
  readonly models: readonly ModelKey[];
}

/** The picker's groups, in order: the scripted model first, then Qwen's models, smallest first. */
export const PICKER_GROUPS: readonly PickerGroup[] = [
  { provider: "Scripted", monogram: "S", models: [SCRIPTED] },
  { provider: "Qwen", monogram: "Q", models: LOCAL_MODELS.map((model) => model.key) },
];

/** Whether `key` names a model the picker offers. */
export const isModelKey = (key: string | null | undefined): key is ModelKey =>
  key === SCRIPTED || localModelOf(key) !== undefined;

/** The model the page's address asks for: a bare `?local-model` names the default; anything unknown names none. */
export function overrideOf(search: string): ModelKey | undefined {
  const params = new URLSearchParams(search);
  if (!params.has(MODEL_PARAMETER)) return undefined;
  const wanted = params.get(MODEL_PARAMETER) || DEFAULT_LOCAL_MODEL;
  return isModelKey(wanted) ? wanted : undefined;
}

/** The reader's stored choice, or undefined when none is stored, storage refuses, or it names a model no longer offered. */
export function storedChoice(storage: KeyValueStore | undefined): ModelKey | undefined {
  const value = readStored(storage, CHOICE_KEY);
  return isModelKey(value) ? value : undefined;
}

/** Stores the reader's choice; false when storage refuses, and the choice then lasts for this page only. */
export const storeChoice = (storage: KeyValueStore | undefined, key: ModelKey): boolean =>
  writeStored(storage, CHOICE_KEY, key);

/**
 * The model a page starts on: the address's override, then the reader's stored choice, then the scripted model. The owner decided on
 * 2026-11-29 that a reader's first Run plays the scripted model; Qwen3 1.7B stays recommended (DEFAULT_LOCAL_MODEL)
 * and the bare override means it. A browser without WebGPU runs the scripted model whatever this says, and keeps the stored choice for
 * a browser that has it (playground-model.ts).
 */
export const initialChoice = (options: { readonly search: string; readonly storage: KeyValueStore | undefined }) =>
  overrideOf(options.search) ?? storedChoice(options.storage) ?? SCRIPTED;

/** The stored readiness: each downloaded model's key and the revision it downloaded. Anything malformed reads as none. */
function readiness(storage: KeyValueStore | undefined): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(readStored(storage, READY_KEY) ?? "{}");
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
  } catch {
    return {};
  }
}

/**
 * Whether the browser remembers `spec` as downloaded at its pinned revision. It is a hint for the picker: the browser
 * may have deleted the files since, so a Run asks the engine before it trusts it.
 */
export const rememberedReady = (storage: KeyValueStore | undefined, spec: LocalModelSpec): boolean =>
  readiness(storage)[spec.key] === spec.revision;

/** Remembers that `spec` finished downloading, or forgets it; false when storage refuses. */
export function rememberReady(storage: KeyValueStore | undefined, spec: LocalModelSpec, ready: boolean): boolean {
  const current = readiness(storage);
  if (ready) current[spec.key] = spec.revision;
  else delete current[spec.key];
  return writeStored(storage, READY_KEY, JSON.stringify(current));
}
