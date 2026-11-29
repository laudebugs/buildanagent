// The eight syntax kinds the book colours code with (the owner's decision of 2026-11-29, after Lamina PDF's editor):
// keyword, string and comment as before, then function, type, number, constant and property, and punctuation in the
// muted comment colour. A name that is none of these keeps the panel's text colour. This module sorts a listing's
// tokens into kinds from the TextMate scopes Shiki gives them; the playground editor sorts CodeMirror's highlight tags
// into the same kinds (src/playground/editor/kinds.ts), and test/code-kinds.test.ts checks that both agree on every
// runnable example, so "Try it" never changes a colour.

/** A token's syntax kind; plain text has none. */
export type CodeKind =
  | "keyword"
  | "string"
  | "comment"
  | "function"
  | "type"
  | "number"
  | "constant"
  | "property"
  | "punctuation";

/** A name written all in capitals, such as STEP_CAP, which both highlighters colour as a constant. */
export const CAPITALS = /^[A-Z][A-Z0-9_]*[A-Z0-9]$/;

/** Whether a plain name is a constant: one in capitals, or `undefined`, which TypeScript's grammars tag differently. */
export const isConstantName = (name: string): boolean => CAPITALS.test(name) || name === "undefined";

/** What the classifier needs of the code before a token: the last token's text and the innermost open bracket. */
export interface TokenContext {
  /** The previous token's text, whitespace skipped; empty at the start. */
  readonly previous: string;
  /** The innermost bracket still open, `(`, `[` or `{`, or empty at the top level. */
  readonly bracket: string;
}

const NO_CONTEXT: TokenContext = { previous: "", bracket: "" };

/** The context after a token of `kind` with `text`: brackets count only in punctuation, not in strings or comments. */
export function nextContext(
  context: TokenContext,
  text: string,
  kind: CodeKind | undefined,
  stack: string[],
): TokenContext {
  if (kind === "punctuation") {
    for (const char of text) {
      if ("([{".includes(char)) stack.push(char);
      else if (")]}".includes(char)) stack.pop();
    }
  }
  const trimmed = text.trim();
  return { previous: trimmed === "" ? context.previous : trimmed, bracket: stack.at(-1) ?? "" };
}

const startsWith = (scope: string, ...prefixes: string[]) => prefixes.some((prefix) => scope.startsWith(prefix));

/** The innermost of `scopes` that starts with one of `names`, or undefined. */
const nearest = (scopes: readonly string[], names: readonly string[]) =>
  scopes.findLast((scope) => startsWith(scope, ...names));

const KEYWORDS = ["keyword", "storage.type", "storage.modifier", "variable.language.this", "variable.language.super"];
const TYPES = [
  "support.type",
  "support.class",
  "entity.name.type",
  "entity.other.inherited-class",
  "entity.name.class",
];
const PROPERTIES = [
  "variable.other.property",
  "variable.other.object.property",
  "variable.object.property",
  "support.variable.property",
  "meta.object-literal.key",
];

/** A function name's kind: a class after `new`, a key of an object, a variable, or a function. */
function functionKind(own: readonly string[], context: TokenContext): CodeKind | undefined {
  const call = own.some((scope) => scope.startsWith("meta.function-call"));
  // `const textOf = (…) => …` defines a variable, and `run: () => void` in a parameter list names a parameter: both
  // are plain, whatever their type.
  if (own.some((scope) => startsWith(scope, "meta.definition.variable", "meta.parameters")) && !call) return undefined;
  // `proto.stream = function …` assigns a property.
  if (!call && context.previous === ".") return "property";
  // `new Error()` names a class. TypeScript's grammar gives a method called on the new object, as in
  // `new Date(x).getUTCMonth()`, the same scopes, so only the name right after `new` counts.
  if (own.some((scope) => scope.startsWith("new.expr")) && context.previous === "new") return "type";
  // A key of an object literal or an object type is a property, whatever its value: `execute() {}`,
  // `beforeToolCall: async () => {}`, `a: number` in `type T = { a: number }`. A class's method and a call stay functions.
  if (own.some((scope) => scope.startsWith("meta.object-literal.key"))) return "property";
  const owner = nearest(own, ["meta.objectliteral", "meta.object.type", "meta.interface", "meta.class"]);
  return owner !== undefined && !owner.startsWith("meta.class") && !call ? "property" : "function";
}

/**
 * The kind of a token whose scopes, outermost first, are `scopes`, in `context`, the code around it. Inside a template's `${…}`, the scopes outside the expression do not count, so the
 * expression's code is coloured as code, not as the string around it.
 */
export function kindOfScopes(
  text: string,
  scopes: readonly string[],
  context: TokenContext = NO_CONTEXT,
): CodeKind | undefined {
  const expression = scopes.findLastIndex((scope) => scope.startsWith("meta.template.expression"));
  const own = expression >= 0 ? scopes.slice(expression + 1) : scopes;
  if (own.some((scope) => scope.startsWith("comment"))) return "comment";
  // A JSON key, quotes included, is a property, though its grammar also scopes it as a string.
  if (own.some((scope) => scope.startsWith("support.type.property-name"))) return "property";
  if (own.some((scope) => scope.startsWith("string"))) return "string";
  const inner = own.at(-1) ?? "";
  if (expression >= 0 && inner === "") return "punctuation";
  if (startsWith(inner, "punctuation.definition.template-expression")) return "punctuation";
  if (startsWith(inner, "keyword.operator")) return /^[a-z]/.test(text) ? "keyword" : "punctuation";
  if (startsWith(inner, ...KEYWORDS)) return "keyword";
  // A decimal's point is its own scope inside the number.
  if (own.some((scope) => scope.startsWith("constant.numeric"))) return "number";
  if (startsWith(inner, "constant.language")) return "constant";

  if (startsWith(inner, ...TYPES)) {
    // A library class used as a value, `Promise.all(…)`, is a name like any other: a type only where a type goes.
    const typePosition = own.some((scope) => startsWith(scope, "meta.type", "meta.return.type", "new.expr"));
    return inner.startsWith("support.class") && !typePosition ? undefined : "type";
  }
  if (startsWith(inner, "entity.name.function", "support.function")) return functionKind(own, context);
  if (startsWith(inner, "punctuation", "meta.brace")) return "punctuation";
  if (isConstantName(text)) return "constant";
  if (startsWith(inner, ...PROPERTIES)) return "property";
  // A shorthand property, `{ model }`, is a key: a name directly in its object member that follows `{` or `,`. A value,
  // `interceptors: gate`, follows its key's colon. A name destructured from an object, `const { adapter } = …`, is a
  // variable being defined, so it stays plain like any other.
  const opensMember = context.bracket === "{" && (context.previous.endsWith("{") || context.previous.endsWith(","));
  if (inner.startsWith("variable") && (own.at(-2) ?? "").startsWith("meta.object.member") && opensMember) {
    return "property";
  }
  return undefined;
}
