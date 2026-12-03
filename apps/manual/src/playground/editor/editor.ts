// The playground's editor (book plan BK25): CodeMirror 6 over one example file. The listing's own lines are
// editable and keep the book's line numbers; the rest of the file sits above and below, folded and read-only, so the
// edit still runs inside the whole program (the owner's decision of 2026-11-29). A TypeScript worker
// (ts-worker.ts) checks the file as the reader types: errors show as squiggles and as rows of a strip under the
// editor, a completion list opens on a known name, and a hint shows a symbol's type on hover or an error's message
// when the cursor sits on it. Colours come from the book's own token classes, so both themes use tested pairs.
//
// The page script imports this module only when the reader opens the playground, so a reader who never does downloads
// none of it. Tab is left to the browser, so focus can always leave the editor; the editor indents with Mod-].
import { closeBrackets, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore } from "@codemirror/commands";
import { codeFolding, foldEffect, syntaxHighlighting } from "@codemirror/language";
import { type Diagnostic, forEachDiagnostic, lintKeymap } from "@codemirror/lint";
import { Compartment, EditorState, type Extension, RangeSetBuilder, StateField } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  GutterMarker,
  gutterLineClass,
  highlightActiveLine,
  keymap,
  lineNumbers,
  showTooltip,
  type Tooltip,
} from "@codemirror/view";
import { connect, type WorkerClient } from "@laudebugs/codemirror-ts";
import { typescript } from "@laudebugs/codemirror-ts/codemirror";
import { VIRTUAL_ROOT } from "../pack-types.js";
import { capitalsAsConstants } from "./capitals.js";
import { editableSpan } from "./editable.js";
import editorCss from "./editor.css?inline";
import { editorTypescript, kindHighlighter } from "./kinds.js";
import { describeEditable, type LineRange, regionOf, type Span } from "./region.js";
import { panelTheme } from "./theme.js";

const workers = new Map<string, Promise<WorkerClient>>();

/** The TypeScript worker for a types pack, started once per pack and shared by every editor on the page. */
export function typescriptWorker(typesUrl: string): Promise<WorkerClient> {
  const known = workers.get(typesUrl);
  if (known !== undefined) return known;
  // The worker reads its pack's address from its name, so it can start loading before the first message.
  const thread = new Worker(new URL("./ts-worker.ts", import.meta.url), { type: "module", name: typesUrl });
  // The wait includes downloading the types pack, so it is longer than the package's two minutes.
  const client = connect(thread, { readyTimeoutMs: 600_000 });
  const worker = client.ready.then(() => client);
  workers.set(typesUrl, worker);
  // A pack that failed to load leaves no worker behind, and the next editor tries again.
  worker.catch(() => {
    workers.delete(typesUrl);
    client.dispose();
    thread.terminate();
  });
  return worker;
}

/** A gutter class on each line the reader may edit, which never scrolls sideways out of view. */
const editableMark = new (class extends GutterMarker {
  override elementClass = "cm-playground-editable-gutter";
})();

function editableGutter(field: StateField<Span>): Extension {
  return gutterLineClass.compute([field], (state) => {
    const span = state.field(field);
    const builder = new RangeSetBuilder<GutterMarker>();
    for (let pos = span.from; pos <= span.to; ) {
      const line = state.doc.lineAt(pos);
      builder.add(line.from, line.from, editableMark);
      pos = line.to + 1;
    }
    return builder.finish();
  });
}

/**
 * Marks each line by whether the reader may edit it: a bar in the gutter beside the listing's lines (design D, the
 * owner's choice of 2026-11-29), and the rest dimmed. The marks follow the span, so they move as the reader adds or
 * removes lines.
 */
function readOnlyLines(field: StateField<Span>): Extension {
  const dim = Decoration.line({ class: "cm-playground-readonly" });
  const build = (state: EditorState): DecorationSet => {
    const span = state.field(field);
    const builder = new RangeSetBuilder<Decoration>();
    for (let pos = 0; pos <= state.doc.length; ) {
      const line = state.doc.lineAt(pos);
      if (line.to < span.from || line.from > span.to) builder.add(line.from, line.from, dim);
      pos = line.to + 1;
    }
    return builder.finish();
  };
  return [
    editableGutter(field),
    StateField.define<DecorationSet>({
      create: build,
      update: (set, transaction) => (transaction.docChanged ? build(transaction.state) : set),
      provide: (f) => EditorView.decorations.from(f),
    }),
  ];
}

/** The error under the cursor as a hint, so a keyboard reader gets what a pointer gets on hover. */
const cursorHint = StateField.define<readonly Tooltip[]>({
  create: () => [],
  update(_tips, transaction) {
    const pos = transaction.state.selection.main.head;
    let found: Diagnostic | undefined;
    forEachDiagnostic(transaction.state, (diagnostic, from, to) => {
      if (found === undefined && pos >= from && pos <= to) found = diagnostic;
    });
    if (found === undefined) return [];
    const message = found.message;
    return [
      {
        pos,
        above: true,
        create: () => {
          const dom = document.createElement("div");
          dom.className = "cm-playground-hint";
          dom.textContent = message;
          return { dom };
        },
      },
    ];
  },
  provide: (f) => showTooltip.computeN([f], (state) => state.field(f)),
});

/** A compile error as the compiler reports it: its message, and the virtual file and line it points at, if any. */
export interface CompileProblem {
  readonly message: string;
  readonly file?: string;
  readonly line?: number;
}

/** The id of the editor's description, unique within its shadow root, which each editor has to itself. */
const EDITABLE_ID = "playground-editable-lines";

/** One row of the diagnostics strip: the line, then the message, as the owner's chosen design shows them. */
export interface StripRow {
  /** Where the problem is: "Line 12" in the editor, or another file's path and line for a compile error there. */
  readonly place: string;
  readonly message: string;
  readonly severity: "error" | "warning" | "info" | "hint";
  /** Moves the cursor to the problem and focuses the editor; undefined for a problem in another file. */
  readonly go?: () => void;
}

/** What the panel gets back from an editor. */
export interface PlaygroundEditor {
  readonly view: EditorView;
  /** The whole file as it stands, with the reader's edit. */
  text(): string;
  /** Whether the reader has changed the listing. */
  edited(): boolean;
  /** Puts the listing's original lines back. */
  reset(): void;
  /** Wraps long lines, or unwraps them; returns whether lines now wrap. */
  toggleWrap(): boolean;
  /** Formats the listing with Prettier, which loads on the first call; returns what happened, for the status line. */
  format(): Promise<string>;
  /** Shows compile errors as rows of the strip, beside TypeScript's, until the next edit. */
  showCompileErrors(errors: readonly CompileProblem[]): void;
  destroy(): void;
}

export interface EditorOptions {
  readonly parent: HTMLElement;
  /** The example's path from the repository root. */
  readonly file: string;
  /** The example's text as the book ships it. */
  readonly text: string;
  readonly lines: LineRange;
  /** The harness's types pack; the editor works without it, with no squiggles or completions, until it loads. */
  readonly typesUrl: string;
  /** Called whenever the strip's rows change. */
  readonly onDiagnostics: (rows: readonly StripRow[]) => void;
  /** Called whenever the reader edits, with whether the listing now differs from the book's. */
  readonly onEdit: (edited: boolean) => void;
  /** The listing's label, which names the editor for assistive technology. */
  readonly label: string;
}

/** Builds the editor in `parent`. The TypeScript features arrive when the worker has loaded the types pack. */
export async function createEditor(options: EditorOptions): Promise<PlaygroundEditor> {
  const region = regionOf(options.text, options.lines);
  const span = editableSpan(region.editable);
  const editable = span.field;
  const original = options.text;
  const path = `${VIRTUAL_ROOT}/${options.file}`;
  // Without its types pack the editor still edits, formats and runs; it only lacks TypeScript's help.
  const worker = await typescriptWorker(options.typesUrl).catch(() => undefined);
  // Each editor opens its own document on the worker, named by the example's path in the pack. Editors of one example
  // share its text there (pack-project.ts), so an editor whose tab the panel removed while it loaded opens none: it
  // would put the book's text over a live editor's.
  const client = options.parent.isConnected ? worker?.open({ group: path, name: path }) : undefined;
  // Lines start unwrapped, as in an editor, so indentation shows the code's shape; Wrap lines puts lineWrapping here.
  const wrapping = new Compartment();
  // Compile errors stay out of CodeMirror's lint state, which the TypeScript linter replaces on each pass; they are
  // rows of the strip until the next edit.
  let compileErrors: readonly CompileProblem[] = [];
  const compileRows = (target: EditorView): StripRow[] =>
    compileErrors.map((error) => {
      const message = `Compile error: ${error.message}`;
      // An error in a file the example imports names that file; only one in the edited file moves the cursor.
      if (error.file !== undefined && error.file !== path) {
        const where = error.file.replace(`${VIRTUAL_ROOT}/`, "");
        return { place: error.line === undefined ? where : `${where}:${error.line}`, message, severity: "error" };
      }
      const line = target.state.doc.line(Math.min(Math.max(error.line ?? 1, 1), target.state.doc.lines));
      return {
        place: `Line ${line.number}`,
        message,
        severity: "error",
        go: () => {
          target.dispatch({ selection: { anchor: line.from }, scrollIntoView: true });
          target.focus();
        },
      };
    });
  let format: () => Promise<string> = async () => "";
  const extensions: Extension[] = [
    lineNumbers(),
    history(),
    highlightActiveLine(),
    closeBrackets(),
    codeFolding({
      placeholderDOM: (_view, onclick, prepared) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "cm-playground-fold";
        button.textContent = String(prepared);
        button.addEventListener("click", onclick);
        return button;
      },
      preparePlaceholder: (state, range) => {
        const first = state.doc.lineAt(range.from).number;
        const last = state.doc.lineAt(range.to).number;
        return `Lines ${first}–${last}, read-only: show them`;
      },
    }),
    editorTypescript(),
    panelTheme,
    wrapping.of([]),
    syntaxHighlighting(kindHighlighter),
    capitalsAsConstants,
    span.extension,
    readOnlyLines(editable),
    client === undefined ? [] : typescript(client, { definition: false, details: false, signatureHelp: false }),
    cursorHint,
    keymap.of([
      ...completionKeymap,
      ...lintKeymap,
      { key: "Mod-]", run: indentMore },
      {
        key: "Shift-Alt-f",
        run: () => {
          void format();
          return true;
        },
      },
      { key: "Mod-[", run: indentLess },
      ...historyKeymap,
      ...defaultKeymap,
    ]),
    EditorView.contentAttributes.of({
      "aria-label": `Editor for ${options.label}`,
      // The description sits in the editor's own shadow root: an id reference does not cross the shadow boundary.
      "aria-describedby": EDITABLE_ID,
    }),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        // A compile error belongs to the code that was compiled; the next edit clears it.
        compileErrors = [];
        options.onEdit(update.state.doc.toString() !== original);
      }
      const rows: StripRow[] = compileRows(update.view);
      forEachDiagnostic(update.state, (diagnostic, from) => {
        rows.push({
          place: `Line ${update.state.doc.lineAt(from).number}`,
          message: diagnostic.message,
          severity: diagnostic.severity,
          go: () => {
            update.view.dispatch({ selection: { anchor: from }, scrollIntoView: true });
            update.view.focus();
          },
        });
      });
      options.onDiagnostics(rows);
    }),
  ];
  // CodeMirror adds its styles as a <style> element in a document, which the book's style-src 'self' refuses, and as a
  // constructed sheet in a shadow root, which it allows. So the editor lives in a shadow root of its own.
  const shadow = options.parent.attachShadow({ mode: "open" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(editorCss);
  shadow.adoptedStyleSheets = [sheet];
  const mount = document.createElement("div");
  // What the gutter bar shows, in words, for a reader who cannot see it, naming only the sides that are folded.
  const description = document.createElement("p");
  description.id = EDITABLE_ID;
  description.className = "cm-playground-description";
  description.textContent = describeEditable(region);
  shadow.append(description, mount);
  const view = new EditorView({
    parent: mount,
    root: shadow,
    state: EditorState.create({ doc: original, extensions }),
  });
  // The context opens folded, so the reader sees the listing as the book prints it.
  const folds = [region.before, region.after].filter((span): span is Span => span !== undefined && span.to > span.from);
  // Folded context, the cursor at the listing's first line, and the reader's Wrap lines choice: on opening, and again
  // on Reset, which starts a fresh state.
  let wrapped = false;
  const settle = () => {
    view.dispatch({
      effects: [
        ...folds.map((fold) => foldEffect.of(fold)),
        wrapping.reconfigure(wrapped ? EditorView.lineWrapping : []),
      ],
      selection: { anchor: view.state.field(editable).from },
    });
  };
  settle();

  format = async () => {
    const span = view.state.field(editable);
    const text = view.state.doc.toString();
    const { formatListing } = await import("./format.js");
    const result = await formatListing(text.slice(0, span.from), text.slice(span.from, span.to), text.slice(span.to));
    if ("error" in result) return `Not formatted: ${result.error}.`;
    // The reader may have typed, or pressed Reset, while Prettier loaded; the result would then overwrite that.
    if (view.state.doc.toString() !== text) return "Not formatted: the code changed while formatting; try again.";
    if (!result.changed) return "Already formatted.";
    view.dispatch({ changes: { from: span.from, to: span.to, insert: result.listing }, userEvent: "input.format" });
    return "Formatted.";
  };
  return {
    view,
    toggleWrap() {
      wrapped = !wrapped;
      view.dispatch({ effects: wrapping.reconfigure(wrapped ? EditorView.lineWrapping : []), scrollIntoView: true });
      return wrapped;
    },
    format: () => format(),
    text: () => view.state.doc.toString(),
    edited: () => view.state.doc.toString() !== original,
    reset() {
      // A fresh state, not a change: a change would also move the editable span's edges. The compile errors belonged to
      // the discarded edit.
      compileErrors = [];
      view.setState(EditorState.create({ doc: original, extensions }));
      settle();
      options.onEdit(false);
    },
    showCompileErrors(errors) {
      compileErrors = errors;
      // An empty transaction runs the update listener, which redraws the strip with the errors.
      view.dispatch({});
    },
    destroy: () => {
      view.destroy();
      client?.dispose();
    },
  };
}
