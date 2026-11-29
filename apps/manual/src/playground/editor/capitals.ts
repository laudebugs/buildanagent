// Names written all in capitals, such as STEP_CAP, are constants in the book's colours (src/markdown/code-kinds.ts).
// TypeScript's TextMate grammar cannot tell them from other names either, so both highlighters decide by the name's
// letters; here a mark gives each such variable its constant colour.
import { syntaxTree } from "@codemirror/language";
import { RangeSetBuilder } from "@codemirror/state";
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { isConstantName } from "../../markdown/code-kinds.js";

const constant = Decoration.mark({ class: "tok-constant" });
const NAMES = new Set(["VariableName", "VariableDefinition", "PropertyName", "PropertyDefinition"]);

function marks(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (node) => {
        if (NAMES.has(node.name) && isConstantName(view.state.doc.sliceString(node.from, node.to))) {
          builder.add(node.from, node.to, constant);
        }
      },
    });
  }
  return builder.finish();
}

export const capitalsAsConstants = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = marks(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = marks(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);
