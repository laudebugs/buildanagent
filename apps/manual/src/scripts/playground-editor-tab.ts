// A runnable tab with the editor (book plan BK25, T80b). The tab shows the listing's code until the editor has
// loaded, then the editor: the listing's lines are editable, the rest of the file folded and read-only. Under it sit
// the problems strip, Run and the results.
//
// The notice beside Run follows design 7A, which the owner chose on 2026-11-29. A listing as printed runs from its
// prebuilt bundle and downloads nothing. Once the reader edits, Run reads "Run your edit", and a line beside it says
// that the first run downloads esbuild and how much. Pressing Run starts the download, with progress and Cancel, and
// then the run. Offline, the edit is kept, and the reader may try again or run the listing as printed.

import { ICON_PATHS } from "../components/icons.js";
import { runInFrame } from "../playground/host.js";
import { megabytes, type PanelDownload } from "../playground/panel-state.js";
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
  readonly files: {
    readonly source: string;
    readonly types: PanelDownload;
    readonly runtime: PanelDownload;
    readonly compiler: PanelDownload;
  };
}

/** Builds the editor area into `tab.content`, after `tab.code`, and starts loading the editor. */
export function addEditorTab(tab: EditorTab): void {
  const box = element("div", "playground__editor");
  const tools = element("div", "playground__editor-tools");
  const editedChip = element("span", "playground__edited", "Edited");
  editedChip.hidden = true;
  const reset = element("button", "control playground__reset", "Reset");
  reset.type = "button";
  reset.disabled = true;
  const wrap = element("button", "control playground__wrap", "Wrap lines");
  wrap.type = "button";
  wrap.setAttribute("aria-pressed", "false");
  const format = element("button", "control playground__format", "Format");
  format.type = "button";
  format.title = "Format the listing (Shift+Alt+F)";
  const toolStatus = element("span", "playground__tool-status");
  toolStatus.setAttribute("role", "status");
  tools.append(editedChip, toolStatus, wrap, format, reset);
  const strip = element("div", "playground__strip");
  strip.setAttribute("role", "region");
  strip.setAttribute("aria-label", "Problems in the code");
  strip.hidden = true;
  const runRow = element("div", "playground__run-row");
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
  runRow.append(run, notice, progress);
  const results = element("div", "playground__results");
  results.setAttribute("aria-live", "polite");
  tab.code.after(tools, box, strip, runRow, results);

  // The download the first run of an edit costs: the compiler and the files it compiles with.
  const download = tab.files.compiler.brotli + tab.files.runtime.brotli;
  let editor: import("../playground/editor/editor.js").PlaygroundEditor | undefined;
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
      const button = element("button", `playground__problem playground__problem--${row.severity}`);
      button.type = "button";
      button.append(element("span", "playground__problem-line", `Line ${row.line}`), ` ${row.message}`);
      button.addEventListener("click", row.go);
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

  const runPrebuilt = async () => {
    results.replaceChildren(element("p", "playground__status", "Running…"));
    renderRun(results, await runInFrame(tab.bundle, { frameUrl: tab.frame, container: tab.content }));
  };

  const offline = (message: string) => {
    const box = element("div", "playground__offline");
    box.append(element("p", undefined, `The compiler did not download: ${message}. Your edit is kept.`));
    const again = element("button", "control", "Try again");
    again.type = "button";
    again.addEventListener("click", () => void runEdit());
    const original = element("button", "control", "Run the original");
    original.type = "button";
    original.addEventListener("click", () => void runPrebuilt());
    box.append(again, original);
    results.replaceChildren(box);
  };

  const runEdit = async () => {
    if (editor === undefined) return;
    compiler ??= await import("../playground/editor/compiler.js");
    if (!compiler.compilerReady()) {
      progress.hidden = false;
      notice.hidden = true;
      const show = (share: number) => {
        bar.value = share;
        progressText.textContent = `Downloading esbuild · ${megabytes(share * download)} of ${megabytes(download)}`;
      };
      show(0);
      let cancelled = false;
      const stop = () => {
        cancelled = true;
        compiler?.cancelCompiler();
      };
      cancel.addEventListener("click", stop, { once: true });
      try {
        await compiler.startCompiler(tab.files.compiler.url, tab.files.compiler.bytes, show);
      } catch (error) {
        if (!cancelled) offline(error instanceof Error ? error.message : String(error));
        else results.replaceChildren(element("p", "playground__status", "Download cancelled. Your edit is kept."));
        return;
      } finally {
        cancel.removeEventListener("click", stop);
        progress.hidden = true;
        notice.hidden = false;
        showNotice();
      }
    }
    results.replaceChildren(element("p", "playground__status", "Compiling your edit…"));
    const compiled = await compiler.compileEdit(tab.files.runtime.url, `/repo/${tab.file}`, editor.text());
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
    renderRun(results, await runInFrame({ code: compiled.code }, { frameUrl: tab.frame, container: tab.content }));
  };

  run.addEventListener("click", async () => {
    run.disabled = true;
    try {
      if (edited) await runEdit();
      else await runPrebuilt();
    } finally {
      run.disabled = false;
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

  void (async () => {
    try {
      const [module, response] = await Promise.all([import("../playground/editor/editor.js"), fetch(tab.files.source)]);
      if (!response.ok) throw new Error(`the example did not load: ${response.status}`);
      editor = await module.createEditor({
        parent: box,
        file: tab.file,
        text: await response.text(),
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
      tab.code.hidden = true;
    } catch {
      // Without the editor the tab keeps the listing's code and runs it as printed.
      tools.hidden = true;
      box.hidden = true;
    }
  })();
}
