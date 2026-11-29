// The editor's rule that only the listing's lines change (book plan BK25, the owner's decision of 2026-11-29), as state
// extensions with no view: a field that keeps the editable span in step with the document, and a filter that refuses
// any change reaching outside it. Vitest drives them on a bare EditorState (test/playground-editor.test.ts).
import { EditorState, type Extension, StateField } from "@codemirror/state";
import { changeAllowed, type Span } from "./region.js";

/** The editable span and the extensions that keep it: the field, and the filter that guards the rest of the file. */
export function editableSpan(initial: Span): { field: StateField<Span>; extension: Extension } {
  const field = StateField.define<Span>({
    create: () => initial,
    // An edge moves outward when the reader types at it, so text typed at the last character stays editable.
    // The same span when the document did not change, so what is computed from it (the gutter marks) is not redrawn
    // on every cursor move.
    update: (span, transaction) =>
      transaction.docChanged
        ? { from: transaction.changes.mapPos(span.from, -1), to: transaction.changes.mapPos(span.to, 1) }
        : span,
  });
  const filter = EditorState.changeFilter.of((transaction) => {
    if (!transaction.docChanged) return true;
    const span = transaction.startState.field(field);
    let allowed = true;
    transaction.changes.iterChanges((from, to) => {
      if (!changeAllowed(span, from, to)) allowed = false;
    });
    return allowed;
  });
  return { field, extension: [field, filter] };
}
