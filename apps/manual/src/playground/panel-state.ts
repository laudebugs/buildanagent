// The playground panel's state that needs no page (book plan BK25): its width, what the reader stored, and which
// listings can run. src/scripts/playground.ts uses it, and test/playground-panel.test.ts tests it.
import type { ModelDownload } from "./local-model/model-sizes.js";

/** Where the reader's panel width is kept, in pixels. */
export const WIDTH_KEY = "manual-playground-width";

/** Where the reader's dismissal of the playground note is kept. */
export const NOTE_KEY = "manual-playground-note-dismissed";

/** Where the reader's choice of route in the exercise tray is kept: "clone", "sparse" or "zip". */
export const ROUTE_KEY = "manual-exercise-route";

/** The narrowest panel that still shows a line of code and the Run button. */
export const MIN_PANEL = 320;

/** The narrowest chapter column the panel leaves beside it. */
export const MIN_CHAPTER = 360;

/** The panel's width before the reader moves the divider. */
export const DEFAULT_PANEL = 560;

/** How far one arrow key moves the divider. */
export const KEY_STEP = 32;

/**
 * The panel width to use: `wanted`, or the default when none is stored, kept between MIN_PANEL and the width that
 * leaves the chapter MIN_CHAPTER. A viewport too narrow for both gives the panel all of it, as an overlay.
 */
export function clampWidth(wanted: number | undefined, viewport: number): number {
  const widest = viewport - MIN_CHAPTER;
  if (widest < MIN_PANEL) return viewport;
  const width = typeof wanted === "number" && Number.isFinite(wanted) ? wanted : DEFAULT_PANEL;
  return Math.round(Math.min(widest, Math.max(MIN_PANEL, width)));
}

/**
 * The divider's range as percentages of the window, for its aria-valuemin and aria-valuemax: the narrowest panel and
 * the widest that leaves the chapter its minimum. A window too narrow for both has no range, and the panel covers it.
 */
export function dividerRange(viewport: number): { readonly min: number; readonly max: number } {
  if (!docks(viewport)) return { min: 100, max: 100 };
  const percent = (width: number) => Math.round((width / viewport) * 100);
  return { min: percent(MIN_PANEL), max: percent(viewport - MIN_CHAPTER) };
}

/** Whether the viewport has room for the chapter beside the panel; if not, the panel covers the page. */
export function docks(viewport: number): boolean {
  return viewport - MIN_CHAPTER >= MIN_PANEL;
}

/** The widest window that shows the playground as a sheet rising from the bottom edge, in pixels. */
export const SHEET_MAX = 640;

/** The longest a screen's shorter edge may be, in pixels, for the device to count as a phone. */
export const PHONE_SIDE = 600;

/** Whether the playground is a bottom sheet, not a panel at the side: a window as narrow as a phone's. */
export function sheets(viewport: number): boolean {
  return viewport <= SHEET_MAX;
}

/**
 * Whether the device is a phone: a touch screen whose shorter edge is `PHONE_SIDE` pixels or less. The screen decides,
 * so a phone held sideways still counts, and a tablet or a narrow desktop window does not.
 */
export function isPhone(screen: { readonly width: number; readonly height: number }, coarsePointer: boolean): boolean {
  return coarsePointer && Math.min(screen.width, screen.height) <= PHONE_SIDE;
}

/** How far down the handle must be dragged, in pixels, for the sheet to close when let go. */
export const SHEET_CLOSE_DISTANCE = 96;

/** The speed, in pixels per millisecond, at which a flick of at least `SHEET_FLICK_MIN` pixels closes the sheet. */
export const SHEET_CLOSE_SPEED = 0.5;

/** The least distance, in pixels, a flick must cover to count. */
export const SHEET_FLICK_MIN = 32;

/** Whether letting go of the handle closes the sheet, after it moved `distance` pixels down in `elapsed` milliseconds. */
export function closesSheet(distance: number, elapsed: number): boolean {
  if (distance >= SHEET_CLOSE_DISTANCE) return true;
  return distance >= SHEET_FLICK_MIN && elapsed > 0 && distance / elapsed >= SHEET_CLOSE_SPEED;
}

/** How much of the window's height an open sheet covers at rest, as a fraction. */
export const SHEET_REST = 0.75;

/** How much of the window's height a stretched sheet covers, as a fraction. */
export const SHEET_STRETCHED = 0.95;

/**
 * Where the handle's drag puts the sheet: its height, and how far it sits below its resting place. A drag up from the
 * rest grows the sheet to `SHEET_STRETCHED`, and a drag down shrinks a stretched sheet back to `SHEET_REST`. Only the
 * part of a drag down that goes below the resting height moves the sheet off the bottom edge, and only that part can
 * close it. `down` is how far the finger moved down, negative for up, and `window` the window's height in pixels.
 */
export function sheetDrag(stretched: boolean, down: number, window: number): { height: number; drag: number } {
  const rest = window * SHEET_REST;
  const top = window * SHEET_STRETCHED;
  const wanted = (stretched ? top : rest) - down;
  return { height: Math.min(top, Math.max(rest, wanted)), drag: Math.max(0, rest - wanted) };
}

/** Whether a sheet let go at `height` pixels stays stretched: it passed halfway from its resting height. */
export function staysStretched(height: number, window: number): boolean {
  return height > window * ((SHEET_REST + SHEET_STRETCHED) / 2);
}

/** The part of storage the panel uses, so a test can pass a fake one. */
export type KeyValueStore = Pick<Storage, "getItem" | "setItem">;

/** A stored value, or null when there is none or the browser refuses storage (a private window, a quota, a policy). */
export function readStored(storage: KeyValueStore | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** Stores a value; returns false when the browser refuses, and the panel then keeps the value for this page only. */
export function writeStored(storage: KeyValueStore | undefined, key: string, value: string): boolean {
  try {
    storage?.setItem(key, value);
    return storage !== undefined;
  } catch {
    return false;
  }
}

/** The stored panel width in pixels, or undefined when none is stored or it is not a number. */
export function storedWidth(storage: KeyValueStore | undefined): number | undefined {
  const value = Number.parseInt(readStored(storage, WIDTH_KEY) ?? "", 10);
  return Number.isFinite(value) ? value : undefined;
}

/** A file the editor downloads, with its URL and its sizes in bytes (playground/sizes.ts). */
export interface PanelDownload {
  readonly url: string;
  readonly bytes: number;
  readonly brotli: number;
}

/** The parts of dist/playground/manifest.json the panel reads. */
export interface PanelManifest {
  readonly frame: string;
  readonly examples: Readonly<
    Record<string, { readonly bundle: string; readonly pin: string; readonly source?: string }>
  >;
  /** Each harness's source packs, which the editor needs; without them a runnable tab shows its code read-only. */
  readonly harnesses?: Readonly<Record<string, { readonly types: PanelDownload; readonly runtime: PanelDownload }>>;
  /** esbuild's binary, which compiles an edit. */
  readonly compiler?: PanelDownload;
  /**
   * The local model's engine worker, which loads only when the reader runs an example on a local model, and what each
   * model downloads, by its key, as the build measured it (local-model/model-sizes.ts).
   */
  readonly localModel?: {
    readonly worker: PanelDownload;
    readonly models?: Readonly<Record<string, ModelDownload>>;
  };
}

/** The files a listing's editor needs, or undefined when the manifest cannot give it an editor. */
/** The four files a listing's editor needs: its example's text, its harness's two packs and the compiler. */
export interface EditorFiles {
  readonly source: string;
  readonly types: PanelDownload;
  readonly runtime: PanelDownload;
  readonly compiler: PanelDownload;
}

export function editorFiles(manifest: PanelManifest, file: string, harness: string): EditorFiles | undefined {
  const source = manifest.examples[file]?.source;
  const packs = manifest.harnesses?.[harness];
  if (source === undefined || packs === undefined || manifest.compiler === undefined) return undefined;
  return { source, types: packs.types, runtime: packs.runtime, compiler: manifest.compiler };
}

/** A download's size for the notice beside Run, such as "2.7 MB", from the bytes a browser receives. */
export function megabytes(bytes: number): string {
  return bytes >= 100_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

/** Whether a fetched value is a playground manifest the panel can use; anything else turns the playground off. */
export function isManifest(value: unknown): value is PanelManifest {
  if (typeof value !== "object" || value === null) return false;
  const { frame, examples } = value as Record<string, unknown>;
  if (typeof frame !== "string" || typeof examples !== "object" || examples === null) return false;
  return Object.values(examples).every(
    (entry) =>
      typeof entry === "object" &&
      entry !== null &&
      typeof (entry as Record<string, unknown>).bundle === "string" &&
      typeof (entry as Record<string, unknown>).pin === "string",
  );
}

/**
 * The harnesses whose SDK cannot run in a browser: the Claude Agent SDK and the Copilot SDK start a command-line
 * process, Cloudflare Agents need the Workers runtime, and Pi's coding agent reads files and starts processes (the
 * research report, docs/research/book/browser-playground.md). Any other harness that has no bundle yet is waiting for
 * one.
 */
export const NODE_ONLY = new Set([
  "verify/claude-agent-sdk",
  "verify/copilot-sdk",
  "verify/cloudflare-agents",
  "verify/pi",
]);

/** How the panel offers a listing: run it, wait for its bundle, or run it in Node only. */
export type Availability = "runnable" | "not-yet" | "node-only";

/** Whether the panel can run a listing's example, is waiting for its bundle, or can only point to Node. */
export function availabilityOf(manifest: PanelManifest, file: string, harness: string): Availability {
  if (manifest.examples[file] !== undefined) return "runnable";
  return NODE_ONLY.has(harness) ? "node-only" : "not-yet";
}

/** The command that runs a harness's examples on the reader's machine, from a clone of the repository. */
export function localCommand(harness: string): string {
  return `pnpm --filter ./${harness} test`;
}
