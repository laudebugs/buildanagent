// The playground's model picker and the local model on the page (book plan BK25). The panel's row holds one picker,
// which the tabs of our own SDK's listings (packages/sdk) and the AI SDK's use. It offers the scripted model, which a
// page starts on by the owner's decision of 2026-11-29, and Qwen's two models, Qwen3 1.7B (recommended) and 4B, each
// with its download size and whether it is downloaded. The other harnesses' tabs say that their examples run on the
// scripted model, because their SDKs reach the local model only in later work; a line costs the reader less than a
// picker they cannot use.
//
// A Run on a local model asks before anything downloads: the setup dialog names the host, the size, what stays in the
// browser and the licence, and the reader confirms. Then the page checks for WebGPU, starts the engine worker and
// loads the model, showing the progress in each SDK tab's status line. A model the browser remembers as downloaded
// loads without the dialog only after the worker confirms that its files are still in the cache, since the browser or
// another tab may have deleted them; when they are gone, the dialog asks again. The dialog also removes a downloaded
// model. Nothing of WebLLM and none of the weights load before the reader confirms.
//
// Choosing a model only stores the choice; the next Run, or the picker's "About the … download", opens the dialog,
// and the picker says "Download needed" meanwhile. Moving through the models with the arrow keys never ends a
// download in progress: a session that is loading keeps its worker until a Run starts on another model. A Run
// whose model stops being the choice before it asks or loads ends there, with words that say so, and leaves the
// newly chosen model alone.
//
// The choice is kept in localStorage (model-choice.ts), and another tab's change to it, or to what is downloaded,
// shows here at once through the `storage` event. That event only redraws the picker: it never grants or revokes a
// consent, which the cache check before each load decides. `?local-model=1.7b`, `?local-model=4b` or a bare
// `?local-model` overrides it for one page, for testing and debugging, and is never stored; it still asks first.

import {
  type PlaygroundProgram,
  type PlaygroundRun,
  type RunModel,
  type RunOptions,
  runInFrame,
} from "../playground/host.js";
import { LocalModelClient, LocalModelError, webgpuProblem } from "../playground/local-model/client.js";
import { failureMessage } from "../playground/local-model/failures.js";
import {
  DEFAULT_LOCAL_MODEL,
  LIBRARY_COMMIT,
  LOCAL_MODELS,
  type LocalModelSpec,
  localModelOf,
  MODEL_HOSTING,
} from "../playground/local-model/hosting.js";
import { downloadSize, type ModelDownload } from "../playground/local-model/model-sizes.js";
import type { Failure } from "../playground/local-model/protocol.js";
import {
  CHOICE_KEY,
  initialChoice,
  type ModelKey,
  PICKER_GROUPS,
  READY_KEY,
  rememberedReady,
  rememberReady,
  SCRIPTED,
  storeChoice,
  storedChoice,
} from "../playground/model-choice.js";
import type { KeyValueStore, PanelManifest } from "../playground/panel-state.js";
import { closeWhenLeft, element } from "./playground-dom.js";

/** The harnesses whose listings can run on the local model: every harness the playground bundles. */
export const LOCAL_HARNESSES: ReadonlySet<string> = new Set([
  "packages/sdk",
  "verify/vercel-ai-sdk",
  "verify/openai-agents-sdk",
  "verify/langchain",
  "verify/google-adk",
]);

/** How long a run against the local model may take, once the model has loaded. */
const LOCAL_TIMEOUT_MS = 300_000;

type State =
  | { readonly kind: "idle" }
  | { readonly kind: "checking" }
  | { readonly kind: "loading"; readonly progress: number }
  | { readonly kind: "ready" }
  | { readonly kind: "removing" }
  | { readonly kind: "removed" }
  | { readonly kind: "scripted"; readonly why: string }
  | { readonly kind: "failed"; readonly failure: Failure };

const failureOf = (error: unknown): Failure =>
  error instanceof LocalModelError ? error.failure : { kind: "engine", detail: String(error) };

/** One local model on the page: its state and, once a Run or a removal needs it, its engine worker. */
class LocalModelSession {
  readonly spec: LocalModelSpec;
  readonly #workerUrl: string;
  readonly #changed: () => void;
  #state: State = { kind: "idle" };
  #client: LocalModelClient | undefined;
  #loading: Promise<RunModel> | undefined;

  constructor(spec: LocalModelSpec, workerUrl: string, changed: () => void) {
    this.spec = spec;
    this.#workerUrl = workerUrl;
    this.#changed = changed;
  }

  get state(): State {
    return this.#state;
  }

  /** Whether the session is in the middle of something its worker must finish: a check, a load or a removal. */
  get busy(): boolean {
    return ["checking", "loading", "removing"].includes(this.#state.kind);
  }

  set(state: State): void {
    this.#state = state;
    this.#changed();
  }

  #connect(): LocalModelClient {
    this.#client ??= new LocalModelClient(
      this.spec.key,
      () => new Worker(this.#workerUrl, { type: "module", name: "local-model" }),
    );
    return this.#client;
  }

  /** Whether the model is loaded in this page's worker. */
  get loaded(): boolean {
    return this.#client?.ready === true;
  }

  /** Whether the browser's cache still holds the model's weights; asking starts the worker but fetches no weight. */
  cached(): Promise<boolean> {
    return this.#connect().cached();
  }

  /** Loads the model, downloading what the cache lacks. Rejects with a LocalModelError when the load fails. */
  load(): Promise<RunModel> {
    this.#loading ??= this.#load().finally(() => {
      this.#loading = undefined;
    });
    return this.#loading;
  }

  async #load(): Promise<RunModel> {
    const client = this.#connect();
    if (!client.ready) {
      this.set({ kind: "loading", progress: 0 });
      try {
        await client.load((progress) => this.set({ kind: "loading", progress }));
      } catch (error) {
        const failure = failureOf(error);
        this.set(
          failure.kind === "no-webgpu"
            ? { kind: "scripted", why: failureMessage(failure, this.spec.label) }
            : { kind: "failed", failure },
        );
        throw new LocalModelError(failure);
      }
      this.set({ kind: "ready" });
    }
    return {
      id: this.spec.id,
      label: this.spec.label,
      complete: (request, signal) => client.complete(request, signal),
    };
  }

  /** Deletes the model from the browser's cache. Rejects with a LocalModelError when the worker cannot. */
  async remove(): Promise<void> {
    this.set({ kind: "removing" });
    try {
      await this.#connect().remove();
      this.set({ kind: "removed" });
    } catch (error) {
      this.set({ kind: "failed", failure: failureOf(error) });
      throw error;
    }
  }

  /** Ends the worker, so the model leaves the GPU; the next Run starts a new one, which loads from the cache. */
  dispose(): void {
    this.#client?.dispose();
    this.#client = undefined;
    // A model that was loaded or loading is neither once its worker ends; a failure or a removal keeps its words.
    if (["checking", "loading", "ready"].includes(this.#state.kind)) this.#state = { kind: "idle" };
  }
}

/**
 * What a Run gets from the picker: a local model, the scripted model, or nothing, when the reader cancelled the dialog
 * or chose another model before the Run got its model.
 */
export type Prepared =
  | { readonly kind: "local"; readonly model: RunModel }
  | { readonly kind: "scripted" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "superseded" };

const SUPERSEDED: Prepared = { kind: "superseded" };

/** What the reader decided in the setup dialog. */
type Decision = "download" | "scripted" | "cancel";

/** The page's model choice: the picker's state, every view of it, the local models' sessions and the dialog. */
export class ModelController {
  readonly #storage: KeyValueStore | undefined;
  readonly #downloads: Readonly<Record<string, ModelDownload>>;
  readonly #sessions = new Map<string, LocalModelSession>();
  readonly #views = new Set<{ readonly node: HTMLElement; readonly render: () => void }>();
  // The models the reader agreed to download on this page. A confirmation lasts until that model's download succeeds,
  // so a failed or interrupted download goes on at the next Run without asking; then the key moves to #downloaded.
  readonly #confirmed = new Set<string>();
  // The models this page downloaded. A later Run loads one without the dialog only when the worker's cache check finds
  // all its files; when they are gone, the key leaves this set and the dialog asks first.
  readonly #downloaded = new Set<string>();
  #choice: ModelKey;
  /** Whether this device is a phone, which runs the scripted model only. */
  readonly #phone: boolean;
  #gpu: Promise<string | undefined> | undefined;
  #gpuProblem: string | undefined;
  #dialog: SetupDialog | undefined;
  #host: HTMLElement;
  #pickers = 0;

  constructor(options: {
    readonly manifest: PanelManifest;
    readonly storage: KeyValueStore | undefined;
    readonly search: string;
    /** Where the setup dialog goes: inside the panel, which stays out of the inert part of the page. */
    readonly host: HTMLElement;
    /** Where another tab's `storage` events arrive: the page's window. */
    readonly events?: EventTarget | undefined;
    /** Whether the device is a phone: its models read "On a computer", and no download can start. */
    readonly phone?: boolean | undefined;
  }) {
    this.#phone = options.phone === true;
    this.#storage = options.storage;
    this.#host = options.host;
    const local = options.manifest.localModel;
    this.#downloads = local?.models ?? {};
    for (const spec of LOCAL_MODELS) {
      if (local !== undefined && this.#downloads[spec.key] !== undefined) {
        this.#sessions.set(spec.key, new LocalModelSession(spec, local.worker.url, () => this.#render()));
      }
    }
    const wanted = initialChoice({ search: options.search, storage: options.storage });
    // A phone never takes a stored local choice, which a computer made; the stored value stays for the computer.
    this.#choice = this.#sessions.has(wanted) && !this.#phone ? wanted : SCRIPTED;
    // Another tab of the book may choose a model or download or remove one; this page follows its choice and redraws.
    // Consent stays as it was: a removal elsewhere shows at the next Run, whose cache check finds the files gone.
    options.events?.addEventListener("storage", (event) => {
      const { key } = event as StorageEvent;
      if (key === CHOICE_KEY || key === null) {
        const stored = storedChoice(this.#storage);
        if (stored !== undefined && (stored === SCRIPTED || this.#sessions.has(stored))) this.#select(stored);
      }
      if (key === CHOICE_KEY || key === READY_KEY || key === null) this.#render();
    });
  }

  /** Records that the model loaded, so its confirmation ends with the download it was given for. */
  #finished(spec: LocalModelSpec): void {
    rememberReady(this.#storage, spec, true);
    this.#confirmed.delete(spec.key);
    this.#downloaded.add(spec.key);
    this.#render();
  }

  /** Whether the build ships the local models, so the picker has anything to offer beyond the scripted model. */
  get offersLocal(): boolean {
    return this.#sessions.size > 0;
  }

  /** The model the next Run uses: the reader's choice, or the scripted model where this browser cannot run it. */
  get choice(): ModelKey {
    return this.#gpuProblem === undefined ? this.#choice : SCRIPTED;
  }

  /** Checks for WebGPU once per page; a problem turns the local models off in every picker. */
  #checkGpu(): Promise<string | undefined> {
    // A phone never loads a model, so it never asks the browser for a GPU.
    if (this.#phone) return Promise.resolve(undefined);
    this.#gpu ??= webgpuProblem().then((problem) => {
      this.#gpuProblem = problem;
      this.#render();
      return problem;
    });
    return this.#gpu;
  }

  #render(): void {
    for (const view of this.#views) {
      if (view.node.isConnected) view.render();
      else this.#views.delete(view);
    }
  }

  #watch(node: HTMLElement, render: () => void): void {
    this.#views.add({ node, render });
    render();
  }

  /** Whether this device may choose `key`: a phone chooses the scripted model only. */
  #allows(key: ModelKey): boolean {
    return !this.#phone || key === SCRIPTED;
  }

  /** Makes `key` the reader's choice and stores it. */
  choose(key: ModelKey): void {
    if (key === this.#choice || !this.#allows(key)) return;
    storeChoice(this.#storage, key);
    this.#select(key);
  }

  /**
   * Makes `key` the choice on this page. It frees only the workers of other models that are idle: an arrow key passes
   * through the models, so a load, a check or a removal goes on, and so does a loaded model, until a Run starts on
   * another one (#freeOthers).
   */
  #select(key: ModelKey): void {
    if (key === this.#choice || !this.#allows(key)) return;
    this.#choice = key;
    for (const [other, session] of this.#sessions) {
      if (other !== key && !session.busy && !session.loaded) session.dispose();
    }
    this.#render();
  }

  /** Ends every other model's worker, whatever it is doing, so the model a Run starts on has the GPU. */
  #freeOthers(key: ModelKey): void {
    for (const [other, session] of this.#sessions) if (other !== key) session.dispose();
    this.#render();
  }

  /** Whether the reader's browser remembers the model as downloaded. */
  #ready(spec: LocalModelSpec): boolean {
    return this.#sessions.get(spec.key)?.loaded === true || rememberedReady(this.#storage, spec);
  }

  /** The picker's words for a model's state. */
  #stateOf(key: ModelKey): string {
    if (key === SCRIPTED) return "No download";
    const session = this.#sessions.get(key);
    if (session === undefined) return "";
    if (this.#phone) return PHONE_STATE;
    if (this.#gpuProblem !== undefined) return "Needs WebGPU";
    const state = session.state;
    if (state.kind === "loading") return `Downloading ${Math.round(state.progress * 100)}%`;
    if (state.kind === "removing") return "Removing…";
    return this.#ready(session.spec) ? "Ready" : "Download needed";
  }

  /** A status line for one SDK tab, kept up to date with the chosen model's state. */
  statusLine(): HTMLElement {
    const line = element("p", "playground__model");
    line.setAttribute("role", "status");
    this.#watch(line, () => this.#renderLine(line));
    return line;
  }

  #renderLine(line: HTMLElement): void {
    if (this.#phone) {
      line.textContent = PHONE_LINE;
      line.dataset.state = "phone";
      return;
    }
    const session = this.#sessions.get(this.#choice);
    if (session === undefined) {
      line.textContent = "Model: the scripted model. It replays recorded turns and downloads nothing.";
      line.dataset.state = "scripted-choice";
      return;
    }
    const { label } = session.spec;
    if (this.#gpuProblem !== undefined) {
      line.textContent = failureMessage({ kind: "no-webgpu", detail: this.#gpuProblem }, label);
      line.dataset.state = "scripted";
      return;
    }
    const state = session.state;
    const size = downloadSize(this.#downloads[session.spec.key]?.bytes ?? 0);
    const idle = this.#ready(session.spec)
      ? `Model: ${label}, downloaded to this browser. Run loads it here.`
      : `Model: ${label}. Run asks before it downloads ${size}.`;
    const text: Record<State["kind"], string> = {
      idle,
      checking: `Model: ${label}. Checking for WebGPU…`,
      loading: `Model: ${label}. Loading: ${Math.round((state.kind === "loading" ? state.progress : 0) * 100)}%`,
      ready: `Model: ${label}, loaded on this device.`,
      removing: `Removing ${label} from this browser…`,
      removed: `${label} was removed. Run asks before it downloads ${size} again.`,
      scripted: state.kind === "scripted" ? state.why : "",
      failed: state.kind === "failed" ? failureMessage(state.failure, label) : "",
    };
    line.textContent = text[state.kind];
    line.dataset.state = state.kind === "failed" ? `failed-${state.failure.kind}` : state.kind;
  }

  /**
   * The model picker in the panel's row, made once per panel: a button that shows the chosen model and its state, and
   * opens a radio group of the models, grouped by provider. Arrow keys move between the models and choose one, as
   * radio buttons do, and Escape closes the list and returns to its button. Each call adds a document listener, so
   * a panel calls it once.
   */
  picker(): HTMLElement {
    this.#pickers += 1;
    const id = `playground-models-${this.#pickers}`;
    const root = element("div", "playground-models");
    const toggle = element("button", "control playground-models__toggle");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", id);
    const toggleBadge = element("span", "playground-models__badge");
    toggleBadge.setAttribute("aria-hidden", "true");
    // The row's heading says "Model to run", so the button shows the name; the prefix is hidden from the eye and stays in the button's name.
    const toggleName = element("span", "playground-models__current");
    const toggleLabel = element("span", "playground-models__label");
    toggleName.append(element("span", "playground-models__prefix", "Model: "), toggleLabel);
    const toggleState = element("span", "playground-models__state");
    toggle.append(toggleBadge, toggleName, toggleState);
    const list = element("div", "playground-models__list");
    list.id = id;
    list.hidden = true;
    const radios: HTMLInputElement[] = [];
    for (const group of PICKER_GROUPS) {
      const set = element("fieldset", "playground-models__group");
      const legend = element("legend", "playground-models__provider");
      const badge = element("span", "playground-models__badge", group.monogram);
      badge.setAttribute("aria-hidden", "true");
      badge.dataset.provider = group.provider;
      legend.append(badge, element("span", undefined, group.provider));
      set.append(legend);
      for (const key of group.models) {
        if (key !== SCRIPTED && !this.#sessions.has(key)) continue;
        const option = element("label", "playground-models__option");
        const radio = element("input", "playground-models__radio");
        radio.type = "radio";
        radio.name = id;
        radio.value = key;
        radio.addEventListener("change", () => {
          if (radio.checked) this.choose(key);
        });
        radios.push(radio);
        const spec = localModelOf(key);
        const name = element("span", "playground-models__name", spec?.label ?? "Scripted model");
        const mark = element(
          "span",
          "playground-models__mark",
          spec === undefined ? "S" : spec.label.replace(/^Qwen3 /, ""),
        );
        mark.setAttribute("aria-hidden", "true");
        const detail = element("span", "playground-models__detail");
        option.append(radio, mark, name);
        if (spec?.key === DEFAULT_LOCAL_MODEL) option.append(element("span", "playground-models__tag", "Recommended"));
        option.append(detail);
        option.dataset.model = key;
        set.append(option);
        const render = () => {
          radio.checked = this.choice === key;
          radio.disabled = !this.#allows(key) || (key !== SCRIPTED && this.#gpuProblem !== undefined);
          const size =
            spec === undefined ? "Replays the recorded turns" : downloadSize(this.#downloads[key]?.bytes ?? 0);
          detail.textContent = `${size} · ${this.#stateOf(key)}`;
          option.dataset.state = this.#stateOf(key);
        };
        this.#watch(option, render);
      }
      list.append(set);
    }
    const about = element("button", "control playground-models__about");
    about.type = "button";
    about.addEventListener("click", () => {
      const spec = localModelOf(this.#choice);
      // The dialog takes focus out of the picker. That closes the list and hides this button, so focus returns to the
      // list's toggle, which stays visible.
      if (spec !== undefined) void this.#manage(spec, toggle);
    });
    list.append(about);
    this.#watch(root, () => {
      const spec = localModelOf(this.choice);
      const group = PICKER_GROUPS.find((each) => each.models.includes(this.choice));
      toggleBadge.textContent = group?.monogram ?? "";
      toggleBadge.dataset.provider = group?.provider ?? "";
      toggleLabel.textContent = spec?.label ?? "Scripted model";
      toggleState.textContent = this.#stateOf(this.choice);
      about.hidden = spec === undefined;
      about.textContent =
        spec !== undefined && this.#ready(spec)
          ? `Manage the ${spec.label} download`
          : `About the ${spec?.label ?? ""} download`;
    });
    const setOpen = (open: boolean, focus: boolean) => {
      list.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      if (!focus) return;
      if (open) (radios.find((radio) => radio.checked) ?? radios[0])?.focus();
      else toggle.focus();
    };
    // The list opens over the panel, so a press outside the picker or a Tab out of it closes it.
    closeWhenLeft(
      root,
      () => !list.hidden,
      () => setOpen(false, false),
    );
    toggle.addEventListener("click", () => {
      void this.#checkGpu();
      setOpen(toggle.getAttribute("aria-expanded") !== "true", true);
    });
    // On the root, so Escape closes the list wherever focus is in the picker, the button included; the panel's own
    // Escape closes the panel only when the list is closed.
    root.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || list.hidden) return;
      event.stopPropagation();
      setOpen(false, true);
    });
    root.append(toggle, list);
    void this.#checkGpu();
    return root;
  }

  /** The setup dialog, made once, inside the panel. */
  #dialogFor(): SetupDialog {
    this.#dialog ??= new SetupDialog(this.#host);
    return this.#dialog;
  }

  /**
   * The dialog opened from the picker: details and Download for a model not downloaded, Remove for one that is. The
   * browser's mark can be gone while the files stay, as when the reader clears the site's storage but not its cache,
   * so when the mark is missing the worker's cache check, which fetches nothing, decides.
   */
  async #manage(spec: LocalModelSpec, opener: HTMLElement): Promise<void> {
    const session = this.#sessions.get(spec.key);
    const download = this.#downloads[spec.key];
    if (session === undefined || download === undefined) return;
    let present = this.#ready(spec);
    if (!present && !session.busy) {
      present = await session.cached().catch(() => false);
      // The reader chose another model meanwhile; the dialog would be about a model no longer chosen.
      if (this.#choice !== spec.key) return;
      if (present) {
        rememberReady(this.#storage, spec, true);
        this.#render();
      }
    }
    if (present) {
      await this.#dialogFor().manage(spec, download, opener, async () => {
        await session.remove();
        session.dispose();
        rememberReady(this.#storage, spec, false);
        this.#confirmed.delete(spec.key);
        this.#downloaded.delete(spec.key);
        this.#render();
      });
      return;
    }
    const decision = await this.#dialogFor().setup(spec, download, opener, false);
    // The choice may have changed while the dialog was open; the download was confirmed for this model only.
    if (decision !== "download" || this.#choice !== spec.key) return;
    if ((await this.#checkGpu()) !== undefined) return;
    // The WebGPU check waits too, and the reader may choose another model meanwhile.
    if (this.#choice !== spec.key) return;
    this.#confirmed.add(spec.key);
    this.#freeOthers(spec.key);
    try {
      await session.load();
      this.#finished(spec);
    } catch {
      // The status line already says why, in words.
    }
  }

  /**
   * The model a Run uses, asking first when it would download: undefined for a scripted run, or the local model,
   * loaded. A browser without WebGPU runs scripted, with the status line saying why. Rejects with a LocalModelError
   * when the load fails.
   */
  async prepare(opener: HTMLElement): Promise<Prepared> {
    const session = this.#sessions.get(this.#choice);
    if (session === undefined) return { kind: "scripted" };
    const { spec } = session;
    if (session.loaded) {
      this.#freeOthers(spec.key);
      return { kind: "local", model: await session.load() };
    }
    session.set({ kind: "checking" });
    const problem = await this.#checkGpu();
    // The reader chose another model meanwhile, by an arrow key or from another tab: this Run is no longer theirs.
    if (this.#choice !== spec.key) return this.#supersede(session);
    if (problem !== undefined) {
      session.set({ kind: "scripted", why: failureMessage({ kind: "no-webgpu", detail: problem }, spec.label) });
      return { kind: "scripted" };
    }
    // A live confirmation resumes its download without asking. A model downloaded once loads without the dialog only
    // while all its files are still in the cache, whatever the browser's mark or another tab's events say.
    let asked = this.#confirmed.has(spec.key);
    if (!asked && (this.#downloaded.has(spec.key) || rememberedReady(this.#storage, spec))) {
      // The browser may have deleted the files since; the worker's cache check reads no weight.
      const cached = await session.cached().catch(() => undefined);
      if (this.#choice !== spec.key) return this.#supersede(session);
      // Only a real "not there" clears the mark; a check that failed leaves it, and the dialog asks this time.
      if (cached === false) {
        rememberReady(this.#storage, spec, false);
        this.#downloaded.delete(spec.key);
      }
      asked = cached === true;
    }
    session.set({ kind: "idle" });
    if (!asked) {
      const download = this.#downloads[spec.key];
      if (download === undefined) return { kind: "scripted" };
      const decision = await this.#dialogFor().setup(spec, download, opener, true);
      if (decision === "cancel") return { kind: "cancelled" };
      if (decision === "scripted") {
        this.choose(SCRIPTED);
        return { kind: "scripted" };
      }
      // The choice changed while the dialog was open: the consent was for a model no longer chosen.
      if (this.#choice !== spec.key) return SUPERSEDED;
      this.#confirmed.add(spec.key);
    }
    this.#freeOthers(spec.key);
    const model = await session.load();
    this.#finished(spec);
    return { kind: "local", model };
  }

  /** Ends a Run whose model is no longer chosen: its worker goes, so it holds no memory for a model nobody runs. */
  #supersede(session: LocalModelSession): Prepared {
    session.dispose();
    this.#render();
    return SUPERSEDED;
  }
}

/**
 * The setup dialog: a modal <dialog>, so the browser keeps focus inside it and Escape cancels it. It opens with focus
 * on its least committal button, Cancel or Close, so a stray Enter downloads nothing, and gives focus back to the
 * button that opened it.
 */
class SetupDialog {
  readonly #dialog = element("dialog", "playground-setup");
  readonly #title = element("h2", "playground-setup__title");
  readonly #facts = element("dl", "playground-setup__facts");
  readonly #notice = element("p", "playground-setup__notice");
  readonly #status = element("p", "playground-setup__status");
  readonly #actions = element("div", "playground-setup__actions");
  #settle: ((decision: Decision) => void) | undefined;

  constructor(host: HTMLElement) {
    this.#title.id = "playground-setup-title";
    this.#notice.id = "playground-setup-notice";
    this.#status.setAttribute("role", "status");
    this.#dialog.setAttribute("aria-labelledby", this.#title.id);
    this.#dialog.append(this.#title, this.#facts, this.#notice, this.#status, this.#actions);
    // Escape fires `cancel`; every way out ends as `close`, which settles the open question as cancelled.
    this.#dialog.addEventListener("close", () => this.#done("cancel"));
    // Escape closes the dialog only, not the panel around it, whose own Escape closes the panel.
    this.#dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape") event.stopPropagation();
    });
    host.append(this.#dialog);
  }

  #done(decision: Decision): void {
    const settle = this.#settle;
    this.#settle = undefined;
    if (this.#dialog.open) this.#dialog.close();
    settle?.(decision);
  }

  #button(text: string, className: string, onClick: () => void): HTMLButtonElement {
    const button = element("button", `control ${className}`, text);
    button.type = "button";
    button.addEventListener("click", onClick);
    return button;
  }

  /** The facts every state of the dialog shows: the size, the source, what the browser keeps, and the licence. */
  #fill(spec: LocalModelSpec, download: ModelDownload): void {
    const weightsHost = new URL(MODEL_HOSTING.weights).host;
    const librariesHost = new URL(MODEL_HOSTING.libraries).host;
    const fact = (term: string, ...detail: (string | Node)[]) => {
      const dd = element("dd");
      dd.append(...detail);
      this.#facts.append(element("dt", undefined, term), dd);
    };
    this.#facts.replaceChildren();
    fact("Size", `${downloadSize(download.bytes)} in ${download.files} files, measured ${download.measured}.`);
    fact(
      "Downloaded from",
      `${weightsHost}, repository ${download.repository}, revision ${download.revision.slice(0, 7)}. The compiled library comes from ${librariesHost}, mlc-ai/binary-mlc-llm-libs, commit ${LIBRARY_COMMIT.slice(0, 7)}.`,
    );
    fact(
      "Kept",
      "In this site's cache in your browser, so later Runs skip the download. Removing it deletes every file.",
    );
    const card = element("a", undefined, `model card of ${new URL(spec.card).pathname.slice(1)}`);
    card.href = spec.card;
    card.target = "_blank";
    card.rel = "noopener noreferrer";
    fact("Licence", `${spec.licence}, as the `, card, " states (opens in a new tab).");
    this.#notice.textContent = "Your browser may delete the download. If it does, Run asks again before it downloads.";
    this.#status.textContent = "";
  }

  #open(opener: HTMLElement, focus: HTMLElement): Promise<Decision> {
    this.#settle?.("cancel");
    const decided = new Promise<Decision>((resolve) => {
      this.#settle = resolve;
    });
    const restore = () => {
      if (opener.isConnected) opener.focus();
    };
    this.#dialog.addEventListener("close", restore, { once: true });
    this.#dialog.showModal();
    focus.focus();
    return decided;
  }

  /**
   * Asks before a model downloads. From a Run, the reader can download and run, run on the scripted model instead,
   * or cancel; from the picker, download or cancel.
   */
  setup(spec: LocalModelSpec, download: ModelDownload, opener: HTMLElement, fromRun: boolean): Promise<Decision> {
    this.#fill(spec, download);
    this.#title.textContent = `Download ${spec.label} to this browser?`;
    this.#dialog.dataset.mode = "setup";
    const go = this.#button(
      fromRun ? `Download ${downloadSize(download.bytes)} and run` : `Download ${downloadSize(download.bytes)}`,
      "playground-setup__download",
      () => this.#done("download"),
    );
    const cancel = this.#button("Cancel", "playground-setup__cancel", () => this.#done("cancel"));
    const buttons: HTMLElement[] = [go];
    if (fromRun) {
      buttons.push(
        this.#button("Run on the scripted model", "playground-setup__scripted", () => this.#done("scripted")),
      );
    }
    this.#actions.replaceChildren(...buttons, cancel);
    return this.#open(opener, cancel);
  }

  /** Shows a downloaded model's facts with a button that removes it; resolves when the dialog closes. */
  async manage(
    spec: LocalModelSpec,
    download: ModelDownload,
    opener: HTMLElement,
    remove: () => Promise<void>,
  ): Promise<void> {
    this.#fill(spec, download);
    this.#title.textContent = `${spec.label} is downloaded to this browser`;
    this.#dialog.dataset.mode = "manage";
    const removeButton = this.#button(`Remove ${spec.label}'s download`, "playground-setup__remove", async () => {
      removeButton.disabled = true;
      this.#status.textContent = `Removing ${spec.label}…`;
      try {
        await remove();
        this.#done("cancel");
      } catch (error) {
        removeButton.disabled = false;
        this.#status.textContent = `${spec.label} could not be removed: ${failureOf(error).detail}`;
      }
    });
    const close = this.#button("Close", "playground-setup__cancel", () => this.#done("cancel"));
    this.#actions.replaceChildren(removeButton, close);
    await this.#open(opener, close);
  }
}

/** The page's model choice, when the build ships a manifest; one per page, shared by every tab. */
export function controllerFor(
  manifest: PanelManifest,
  options: {
    readonly storage: KeyValueStore | undefined;
    readonly search: string;
    readonly host: HTMLElement;
    readonly events?: EventTarget | undefined;
    readonly phone?: boolean | undefined;
  },
): ModelController {
  return new ModelController({ manifest, ...options });
}

/**
 * Runs `program` as runInFrame() does, on the chosen model when the listing's harness uses it: the local model,
 * after the dialog when it would download, or the scripted model. A run that never started, because the reader
 * cancelled the dialog or chose another model meanwhile, comes back as the words its results show. A model that fails
 * to load ends the run as an error that says why, without starting the frame.
 */
export async function runListing(
  program: string | PlaygroundProgram,
  options: RunOptions & {
    readonly harness: string;
    readonly models?: ModelController | undefined;
    readonly opener?: HTMLElement | undefined;
  },
): Promise<PlaygroundRun | string> {
  const { harness, models, opener, ...rest } = options;
  if (models === undefined || opener === undefined || !LOCAL_HARNESSES.has(harness)) return runInFrame(program, rest);
  let prepared: Prepared;
  try {
    prepared = await models.prepare(opener);
  } catch (error) {
    const spec = localModelOf(models.choice);
    const message =
      error instanceof LocalModelError ? failureMessage(error.failure, spec?.label ?? "The model") : String(error);
    return { status: "error", checks: [], logs: [], error: message };
  }
  if (prepared.kind === "cancelled") return CANCELLED;
  if (prepared.kind === "superseded") return SUPERSEDED_RUN;
  if (prepared.kind === "scripted") return runInFrame(program, rest);
  return runInFrame(program, { timeoutMs: LOCAL_TIMEOUT_MS, ...rest, model: prepared.model, harness });
}

/** What the picker says of a local model on a phone, where it cannot be chosen. */
const PHONE_STATE = "On a computer";

/** The status line on a phone: which model runs, and why the local models are not offered. */
const PHONE_LINE =
  "Model: the scripted model. It replays recorded turns and downloads nothing. The local models are too large for a phone, so they run on a computer.";

/** The words a Run's results show when the reader cancelled the download. */
const CANCELLED = "Not run: you cancelled the download. Choose the scripted model, or press Run again.";

/** The words a Run's results show when the reader chose another model before the Run got its model. */
const SUPERSEDED_RUN = "Not run: you chose another model.";
