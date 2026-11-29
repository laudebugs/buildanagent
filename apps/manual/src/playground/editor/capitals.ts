// Names written all in capitals, such as STEP_CAP, are constants in the book's colours (src/markdown/code-kinds.ts).
// TypeScript's TextMate grammar cannot tell them from other names either, so both highlighters decide by the name's
// letters; here a mark gives each such variable its constant colour.
import { syntaxTree } from "@codemirror/language";
import { RangeSetBuilder } from "@codemirror/state";
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { isConstantName } from "../../markdown/code-kinds.js";

const constant = Decoration.mark({ class: "tok-constant" });

/** The syntax nodes that hold a name, which the rule may colour as a constant. */
export const NAME_NODES = new Set(["VariableName", "VariableDefinition", "PropertyName", "PropertyDefinition"]);

/** Whether a syntax node named `node` with text `text` is a constant: a name node whose name is a constant's. */
export const isConstantNode = (node: string, text: string): boolean => NAME_NODES.has(node) && isConstantName(text);

function marks(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (node) => {
        if (isConstantNode(node.name, view.state.doc.sliceString(node.from, node.to))) {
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
