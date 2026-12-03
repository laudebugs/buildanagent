// A runnable tab with the editor (book plan BK25). The tab shows the listing's code until the editor has
// loaded, then the editor: the listing's lines are editable and marked by a bar in the gutter, the rest of the file
// folded and read-only. Under it, in order: the caption that explains the bar, the problems strip, the toolbar (Run
// and Reset at the start, Format and Wrap lines at the end), a line of states (Run's notice or progress, the Edited
// marker and the last format's result), and the results.
//
// The notice under Run follows design 7A, which the owner chose on 2026-11-29. A listing as printed runs from its
// prebuilt bundle and downloads nothing. Once the reader edits, Run reads "Run your edit", and the line under it says
// that the first run downloads esbuild and how much. Pressing Run starts the download, with progress and Cancel, and
// then the run. Offline, the edit is kept, and the reader may try again or run the listing as printed.

import { ICON_PATHS } from "../components/icons.js";
import { checkLine } from "../playground/editor/region.js";
import { VIRTUAL_ROOT } from "../playground/pack-types.js";
import { type EditorFiles, megabytes } from "../playground/panel-state.js";
import { element, icon, renderRun } from "./playground-dom.js";
import { type ModelController, runListing } from "./playground-model.js";

/** What a runnable tab's editor area needs from the panel. */
export interface EditorTab {
  /** The tab's content element, which the run frames go into. */
  readonly content: HTMLElement;
  /** The listing's code, shown until the editor loads and kept if it cannot. */
  readonly code: HTMLElement;
  readonly file: string;
  readonly lines: { readonly first: number; readonly last: number };
  readonly label: string;
  readonly bundle: string;
  readonly frame: string;
  readonly files: EditorFiles;
  /** The listing's harness, which decides whether a chosen local model answers its runs. */
  readonly harness: string;
  /** The page's model choice (playground-model.ts). */
  readonly models?: ModelController | undefined;
  /**
   * True when the playground was opened from an exercise: the whole file is editable, because an exercise may ask for a
   * check or a script that sits outside any listing, and Reset puts the book's file back. The caption then says so.
   */
  readonly wholeFile?: boolean;
}

/** The editors the panel holds, each with the tab content it was built into. */
const live = new Map<HTMLElement, () => void>();

/**
 * Ends the editors of tabs the panel has removed. An editor holds a document in the TypeScript worker, which would
 * otherwise stay open and re-check itself whenever another editor of the same file changes.
 */
export function releaseDetachedEditors(): void {
  for (const [content, destroy] of live) {
    if (content.isConnected) continue;
    live.delete(content);
    destroy();
  }
}

/** Builds the editor area into `tab.content`, after `tab.code`, and starts loading the editor. */
export function addEditorTab(tab: EditorTab): void {
  const box = element("div", "playground__editor");
  // One toolbar under the editor: Run and Reset on the left with the download notice, Format and Wrap lines on the
  // right with what the last format did, the owner's layout of 2026-11-29.
  const iconButton = (className: string, text: string, path: string) => {
    const button = element("button", `control ${className}`);
    button.type = "button";
    button.append(icon(path), element("span", undefined, text));
    return button;
  };
  const editedChip = element("span", "playground__edited", "Edited");
  editedChip.hidden = true;
  const reset = iconButton("playground__reset", "Reset", ICON_PATHS.restart);
  reset.disabled = true;
  const wrap = iconButton("playground__wrap", "Wrap lines", ICON_PATHS.wrap);
  wrap.setAttribute("aria-pressed", "false");
  const format = iconButton("playground__format", "Format", ICON_PATHS.format);
  format.title = "Format the listing (Shift+Alt+F)";
  const toolStatus = element("span", "playground__tool-status");
  toolStatus.setAttribute("role", "status");
  const strip = element("div", "playground__strip");
  strip.setAttribute("role", "region");
  strip.setAttribute("aria-label", "Problems in the code");
  strip.hidden = true;
  const run = element("button", "control playground__run");
  run.type = "button";
  const runLabel = element("span", undefined, "Run");
  run.append(icon(ICON_PATHS.play), runLabel);
  const notice = element("span", "playground__run-notice");
  const progress = element("div", "playground__progress");
  progress.hidden = true;
  const progressText = element("span", "playground__progress-text");
  const bar = element("progress", "playground__bar");
  bar.max = 1;
  bar.value = 0;
  const cancel = iconButton("playground__cancel", "Cancel", ICON_PATHS.close);
  progress.append(progressText, bar, cancel);
  const runRow = element("div", "playground__run-row");
  runRow.append(run, reset);
  const tools = element("div", "playground__editor-tools");
  tools.append(format, wrap);
  const toolbar = element("div", "playground__toolbar");
  toolbar.append(runRow, tools);
  // Under the buttons: what Run will download, or its progress, and what the last format did.
  const states = element("div", "playground__toolbar-states");
  const runState = element("div", "playground__run-state");
  runState.append(notice, progress);
  const editState = element("div", "playground__edit-state");
  editState.append(editedChip, toolStatus);
  states.append(runState, editState);
  // The bar beside the editable lines, explained in one line (design D, the owner's choice of 2026-11-29). It names no
  // line numbers, so it stays true when the reader adds or removes lines.
  const lockedNote = element("p", "playground__locked-note");
  const mark = element("span", "playground__locked-mark");
  mark.setAttribute("aria-hidden", "true");
  // The editor describes the same lines in words for a reader who cannot see the bar (describeEditable in editor.ts).
  lockedNote.append(
    mark,
    tab.wholeFile === true
      ? "Edit any line. Reset puts the book's example back."
      : "Edit the marked lines. The rest is the book's example, locked so its checks still hold.",
  );
  // These show once the editor has loaded; until then the tab shows the book's code, which nobody can edit, and Run
  // runs it as printed.
  for (const editorOnly of [lockedNote, reset, tools]) editorOnly.hidden = true;
  const results = element("div", "playground__results");
  results.setAttribute("aria-live", "polite");
  tab.code.after(box, lockedNote, strip, toolbar, states, results);

  // The download the first run of an edit costs: the compiler and the files it compiles with.
  const download = tab.files.compiler.brotli + tab.files.runtime.brotli;
  let editor: import("../playground/editor/editor.js").PlaygroundEditor | undefined;
  // Whether focus was on Cancel when the download ended, so it returns to Run, not to the page.
  let focusRun = false;
  // The example as the book ships it, which the prebuilt bundle runs.
  let bookText: string | undefined;
  let compiler: typeof import("../playground/editor/compiler.js") | undefined;
  let edited = false;

  const showNotice = () => {
    runLabel.textContent = edited ? "Run your edit" : "Run";
    if (!edited) notice.textContent = "";
    else if (compiler?.compilerReady()) notice.textContent = "esbuild ready";
    else notice.textContent = `Downloads esbuild first · ${megabytes(download)}, once`;
  };

  const renderStrip = (rows: readonly import("../playground/editor/editor.js").StripRow[]) => {
    strip.hidden = rows.length === 0;
    const list = element("ul", "playground__problems");
    for (const row of rows) {
      const item = element("li");
      // A problem in another file has no place in the editor to move to, so it is text, not a button.
      const className = `playground__problem playground__problem--${row.severity}`;
      const button = row.go ? element("button", className) : element("p", className);
      if (button instanceof HTMLButtonElement) button.type = "button";
      button.append(element("span", "playground__problem-line", row.place), ` ${row.message}`);
      if (row.go) button.addEventListener("click", row.go);
      item.append(button);
      list.append(item);
    }
    const heading = element(
      "p",
      "playground__strip-title",
      `${rows.length} ${rows.length === 1 ? "problem" : "problems"}`,
    );
    strip.replaceChildren(heading, list);
  };

  // Each check is labelled with its line in the code that ran, as the recorded run labels it.
  const where = (code: string) => (message: string) => checkLine(code, message, tab.lines);
  // A check the reader wrote has its message as a literal in the edited code and none in the book's file. A message the
  // book builds at run time, such as a template with a count in it, is in neither, so it is the file's own.
  const yours = (message: string, code: string) =>
    bookText !== undefined &&
    checkLine(code, message, tab.lines) !== undefined &&
    checkLine(bookText, message, tab.lines) === undefined;

  const runPrebuilt = async () => {
    results.replaceChildren(element("p", "playground__status", "Running…"));
    // The prebuilt bundle is the book's own code, so its checks sit at the book's lines, whatever the reader edited.
    const outcome = await runListing(tab.bundle, {
      frameUrl: tab.frame,
      container: tab.content,
      harness: tab.harness,
      models: tab.models,
      opener: run,
    });
    if (typeof outcome === "string") results.replaceChildren(element("p", "playground__status", outcome));
    else renderRun(results, outcome, bookText === undefined ? undefined : where(bookText));
  };

  /** A download or compile that failed: the edit is kept, and the reader may try again or run the printed listing. */
  const failed = (message: string) => {
    const box = element("div", "playground__offline");
    box.append(element("p", undefined, `${message} Your edit is kept.`));
    const again = iconButton("playground__again", "Try again", ICON_PATHS.restart);
    again.addEventListener("click", () => void runEdit());
    const original = iconButton("playground__original", "Run the original", ICON_PATHS.play);
    original.addEventListener("click", () => void runPrebuilt());
    box.append(again, original);
    results.replaceChildren(box);
  };
  const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

  /** Downloads and starts esbuild, with progress and Cancel; resolves whether it is ready. */
  const startCompiler = async (loaded: typeof import("../playground/editor/compiler.js")) => {
    progress.hidden = false;
    notice.hidden = true;
    // The bar follows the compiler's own binary, which is most of the download.
    const size = tab.files.compiler.brotli;
    const show = (share: number) => {
      bar.value = share;
      progressText.textContent = `Downloading esbuild · ${megabytes(share * size)} of ${megabytes(size)}`;
    };
    show(0);
    const stop = () => loaded.cancelCompiler();
    cancel.addEventListener("click", stop, { once: true });
    try {
      await loaded.startCompiler(tab.files.compiler.url, tab.files.compiler.bytes, show);
      return true;
    } catch (error) {
      if (error instanceof loaded.CompilerCancelled) {
        results.replaceChildren(element("p", "playground__status", "Download cancelled. Your edit is kept."));
      } else {
        failed(`The compiler did not download: ${reason(error)}.`);
      }
      return false;
    } finally {
      cancel.removeEventListener("click", stop);
      // Cancel is about to hide, so focus goes back to Run once Run is enabled again (the click handler does that).
      focusRun = progress.contains(document.activeElement);
      progress.hidden = true;
      notice.hidden = false;
      showNotice();
    }
  };

  const runEdit = async () => {
    if (editor === undefined) return;
    compiler ??= await import("../playground/editor/compiler.js");
    if (!compiler.compilerReady() && !(await startCompiler(compiler))) return;
    const code = editor.text();
    results.replaceChildren(element("p", "playground__status", "Compiling your edit…"));
    let compiled: Awaited<ReturnType<typeof compiler.compileEdit>>;
    try {
      compiled = await compiler.compileEdit(tab.files.runtime.url, `${VIRTUAL_ROOT}/${tab.file}`, code);
    } catch (error) {
      // The compiler is shared by every tab, so Cancel in another tab can end this compile too.
      if (error instanceof compiler.CompilerCancelled) {
        results.replaceChildren(element("p", "playground__status", "Cancelled. Your edit is kept."));
      } else {
        failed(`Your edit did not compile: ${reason(error)}.`);
      }
      return;
    }
    if ("errors" in compiled) {
      editor.showCompileErrors(compiled.errors);
      results.replaceChildren(
        element(
          "p",
          "playground__status playground__status--error",
          "Your edit did not compile: see the problems above.",
        ),
      );
      return;
    }
    results.replaceChildren(element("p", "playground__status", "Running your edit…"));
    const outcome = await runListing(
      { code: compiled.code },
      { frameUrl: tab.frame, container: tab.content, harness: tab.harness, models: tab.models, opener: run },
    );
    if (typeof outcome === "string") results.replaceChildren(element("p", "playground__status", outcome));
    else renderRun(results, outcome, where(code), (message) => yours(message, code));
  };

  // A run marks Run aria-disabled rather than disabled, so it keeps focus: the setup dialog returns focus to it.
  run.addEventListener("click", async () => {
    if (run.getAttribute("aria-disabled") === "true") return;
    run.setAttribute("aria-disabled", "true");
    try {
      if (edited) await runEdit();
      else await runPrebuilt();
    } finally {
      run.removeAttribute("aria-disabled");
      if (focusRun) run.focus();
      focusRun = false;
    }
  });
  wrap.addEventListener("click", () => {
    if (editor === undefined) return;
    wrap.setAttribute("aria-pressed", String(editor.toggleWrap()));
  });
  format.addEventListener("click", async () => {
    if (editor === undefined) return;
    format.disabled = true;
    toolStatus.textContent = "Formatting…";
    try {
      toolStatus.textContent = await editor.format();
    } catch {
      toolStatus.textContent = "Not formatted: the formatter did not load.";
    } finally {
      format.disabled = false;
      editor.view.focus();
    }
  });
  reset.addEventListener("click", () => {
    editor?.reset();
    editor?.view.focus();
  });

  // The editor, and with it the TypeScript worker and its types pack, starts when its tab is first shown, so a listing
  // in several tabs starts only the one the reader is looking at.
  const start = async () => {
    try {
      const [module, response] = await Promise.all([import("../playground/editor/editor.js"), fetch(tab.files.source)]);
      if (!response.ok) throw new Error(`the example did not load: ${response.status}`);
      bookText = await response.text();
      editor = await module.createEditor({
        parent: box,
        file: tab.file,
        text: bookText,
        lines: tab.lines,
        typesUrl: tab.files.types.url,
        label: tab.label,
        onDiagnostics: renderStrip,
        onEdit: (now) => {
          edited = now;
          editedChip.hidden = !now;
          reset.disabled = !now;
          showNotice();
        },
      });
      live.set(tab.content, editor.destroy);
      tab.code.hidden = true;
      for (const editorOnly of [lockedNote, reset, tools]) editorOnly.hidden = false;
      // The panel may have removed the tab while the editor loaded.
      releaseDetachedEditors();
    } catch {
      // Without the editor the tab keeps the listing's code and runs it as printed.
      box.hidden = true;
    }
  };
  const shown = () => tab.content.isConnected && !tab.content.hidden;
  requestAnimationFrame(() => {
    if (shown()) {
      void start();
      return;
    }
    const watch = new MutationObserver(() => {
      if (!shown()) return;
      watch.disconnect();
      void start();
    });
    watch.observe(tab.content, { attributes: true, attributeFilter: ["hidden"] });
  });
}
