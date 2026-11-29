// A runnable tab with the editor (book plan BK25). The tab shows the listing's code until the editor has
// loaded, then the editor: the listing's lines are editable, the rest of the file folded and read-only. Under it sit
// the problems strip, Run and the results.
//
// The notice beside Run follows design 7A, which the owner chose on 2026-11-29. A listing as printed runs from its
// prebuilt bundle and downloads nothing. Once the reader edits, Run reads "Run your edit", and a line beside it says
// that the first run downloads esbuild and how much. Pressing Run starts the download, with progress and Cancel, and
// then the run. Offline, the edit is kept, and the reader may try again or run the listing as printed.

import { ICON_PATHS } from "../components/icons.js";
import { checkLine } from "../playground/editor/region.js";
import { runInFrame } from "../playground/host.js";
import { VIRTUAL_ROOT } from "../playground/pack-types.js";
import { type EditorFiles, megabytes } from "../playground/panel-state.js";
import { element, icon, renderRun } from "./playground-dom.js";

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
}

/** Builds the editor area into `tab.content`, after `tab.code`, and starts loading the editor. */
export function addEditorTab(tab: EditorTab): void {
  const box = element("div", "playground__editor");
  // One toolbar under the editor: Run and Reset on the left with the download notice, Wrap lines and Format on the
  // right with what the last format did, the owner's layout of 2026-11-29.
  const labelled = (className: string, text: string, path: string) => {
    const button = element("button", `control ${className}`);
    button.type = "button";
    button.append(icon(path), element("span", undefined, text));
    return button;
  };
  const editedChip = element("span", "playground__edited", "Edited");
  editedChip.hidden = true;
  const reset = labelled("playground__reset", "Reset", ICON_PATHS.restart);
  reset.disabled = true;
  const wrap = labelled("playground__wrap", "Wrap lines", ICON_PATHS.wrap);
  wrap.setAttribute("aria-pressed", "false");
  const format = labelled("playground__format", "Format", ICON_PATHS.format);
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
  const cancel = element("button", "control", "Cancel");
  cancel.type = "button";
  progress.append(progressText, bar, cancel);
  const runRow = element("div", "playground__run-row");
  runRow.append(run, reset);
  const tools = element("div", "playground__editor-tools");
  tools.append(wrap, format);
  const toolbar = element("div", "playground__toolbar");
  toolbar.append(runRow, tools);
  // Under the buttons: what Run will download, or its progress, and what the last format did.
  const states = element("div", "playground__toolbar-states");
  const runState = element("div", "playground__run-state");
  runState.append(notice, progress);
  const editState = element("div", "playground__edit-state");
  editState.append(editedChip, toolStatus);
  states.append(runState, editState);
  // Why the rest of the file is locked, the owner's wording request of 2026-11-29.
  const lockedNote = element("p", "playground__locked-note");
  // The listing's lines as they stand, then, once an edit has moved them, the book's numbers too.
  const describeLocked = (now: { first: number; last: number }) => {
    const book = tab.lines;
    const moved = now.first !== book.first || now.last !== book.last;
    const lines = `lines ${now.first}–${now.last}${moved ? ` (the book's ${book.first}–${book.last})` : ""}`;
    lockedNote.textContent = `You can edit ${lines}, the listing. The code around them is the book's own example, kept as the book ran it, so the checks after the listing still test what the chapter teaches. Reset puts your lines back.`;
  };
  describeLocked(tab.lines);
  // It shows once the editor has loaded; until then the tab shows the book's code, which nobody can edit.
  lockedNote.hidden = true;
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

  const runPrebuilt = async () => {
    results.replaceChildren(element("p", "playground__status", "Running…"));
    // The prebuilt bundle is the book's own code, so its checks sit at the book's lines, whatever the reader edited.
    const run = await runInFrame(tab.bundle, { frameUrl: tab.frame, container: tab.content });
    renderRun(results, run, bookText === undefined ? undefined : where(bookText));
  };

  /** A download or compile that failed: the edit is kept, and the reader may try again or run the printed listing. */
  const failed = (message: string) => {
    const box = element("div", "playground__offline");
    box.append(element("p", undefined, `${message} Your edit is kept.`));
    const again = element("button", "control", "Try again");
    again.type = "button";
    again.addEventListener("click", () => void runEdit());
    const original = element("button", "control", "Run the original");
    original.type = "button";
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
    renderRun(
      results,
      await runInFrame({ code: compiled.code }, { frameUrl: tab.frame, container: tab.content }),
      where(code),
    );
  };

  run.addEventListener("click", async () => {
    run.disabled = true;
    try {
      if (edited) await runEdit();
      else await runPrebuilt();
    } finally {
      run.disabled = false;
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
          if (editor !== undefined) describeLocked(editor.listingLines());
          editedChip.hidden = !now;
          reset.disabled = !now;
          showNotice();
        },
      });
      tab.code.hidden = true;
      lockedNote.hidden = false;
    } catch {
      // Without the editor the tab keeps the listing's code and runs it as printed.
      tools.hidden = true;
      reset.hidden = true;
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
