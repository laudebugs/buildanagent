// The editor's syntax kinds: CodeMirror's highlight tags sorted into the book's eight kinds (src/markdown/code-kinds.ts),
// each drawn by its .tok-* class, so the editor colours code as the listing it replaces. test/code-kinds.test.ts
// tokenizes every runnable example both ways and fails where a character's kind differs.
import { javascript, typescriptLanguage } from "@codemirror/lang-javascript";
import { LanguageSupport } from "@codemirror/language";
import { styleTags, type Tag, tags as t, tagHighlighter } from "@lezer/highlight";
import type { CodeKind } from "../../markdown/code-kinds.js";

/** Each kind's tags. A tag with modifiers also matches a rule for the same tag with fewer of them. */
export const KIND_TAGS: Readonly<Record<CodeKind, readonly Tag[]>> = {
  keyword: [
    t.keyword,
    t.controlKeyword,
    t.definitionKeyword,
    t.moduleKeyword,
    t.operatorKeyword,
    t.modifier,
    t.self,
    // `=>`, which TypeScript's TextMate grammar scopes as storage.type.function.arrow.
    t.function(t.punctuation),
  ],
  string: [t.string, t.special(t.string), t.regexp, t.escape],
  comment: [t.comment, t.lineComment, t.blockComment, t.docComment],
  function: [
    t.function(t.variableName),
    t.function(t.propertyName),
    t.function(t.definition(t.variableName)),
    t.function(t.definition(t.propertyName)),
  ],
  type: [t.typeName, t.className, t.definition(t.typeName)],
  number: [t.number],
  constant: [t.bool, t.null, t.atom],
  property: [t.propertyName, t.definition(t.propertyName)],
  punctuation: [t.punctuation, t.operator, t.derefOperator, t.separator, t.bracket],
};

/** The highlighter that gives each token its kind's class, tok-<kind>. */
export const kindHighlighter = tagHighlighter(
  Object.entries(KIND_TAGS).map(([kind, tags]) => ({ tag: [...tags], class: `tok-${kind}` })),
);

/**
 * CodeMirror's TypeScript, with the few nodes its grammar tags differently from TypeScript's TextMate grammar retagged
 * to the kind the listings give them: `?.`, a type's angle brackets and the conditional's `?` are punctuation, `void`
 * as a type is a type, and the class in `new Error()` is a type.
 */
export const editorLanguage = typescriptLanguage.configure({
  props: [
    styleTags({
      "?.": t.derefOperator,
      "TypeArgList/< TypeArgList/> TypeParamList/< TypeParamList/>": t.angleBracket,
      "ConditionalExpression/LogicOp": t.operator,
      "VoidType/void": t.typeName,
      "NewExpression/VariableName NewExpression/InstantiationExpression/VariableName": t.className,
      Optional: t.punctuation,
      "CallExpression/InstantiationExpression/VariableName": t.function(t.variableName),
    }),
  ],
});

/** The editor's language support: the retagged TypeScript, with CodeMirror's completions and indentation. */
export function editorTypescript(): LanguageSupport {
  return new LanguageSupport(editorLanguage, javascript({ typescript: true }).support);
}
