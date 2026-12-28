// Which output files a package's test file writes, read from its syntax tree with the TypeScript API. The rule is
// strict, so that a file counts only when a test that runs writes it every time:
//
// - a `checkExampleOutput(path, …)` call, `await`ed or not, that is a statement of its own directly in the callback of a
//   plain `test()` or `it()` (or `.each`), or that callback's concise body, with no `return` or `throw` before it;
// - its path is a string literal, or `new URL(<string literal>, import.meta.url)`, that names
//   `packages/<this package>/examples/output/<name>.txt`, written from the repository root or relative to the test file;
// - the test sits at the top of the file or directly in the callback of a plain `describe()` (or `.each`);
// - or the file is named in the `outputs` option of a `defineBookExamples()` call at the top of the file.
//
// Anything else counts for nothing: a call under `&&`, `if`, `?:`, a loop, `try`, an inner function or a modifier such
// as `.skip`, `.only` or `.fails`, a call through an alias or a helper, a path in a variable or a template, and a
// stray string. Each of those fails safe: the docs test then reports the output file as unwritten.
import { posix } from "node:path";
import ts from "typescript";

/** The callee chains that start a test or a group that always runs, such as `["test", "each"]` for `test.each(t)`. */
const TESTS = new Set(["test", "it", "test.each", "it.each"]);
const GROUPS = new Set(["describe", "describe.each"]);

/** The names on a callee's chain, such as `test.each` for `test.each(table)`. */
function calleeName(expression: ts.Expression): string {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return `${calleeName(expression.expression)}.${expression.name.text}`;
  if (ts.isCallExpression(expression)) return calleeName(expression.expression);
  return "";
}

/** Whether `node` holds a `return` or `throw` that belongs to its own function, not to a function inside it. */
function exits(node: ts.Node): boolean {
  if (ts.isReturnStatement(node) || ts.isThrowStatement(node)) return true;
  if (ts.isFunctionLike(node)) return false;
  return ts.forEachChild(node, (child) => (exits(child) ? true : undefined)) ?? false;
}

/** Whether `statement` is a statement at the top of the file or directly in a plain `describe()` callback, recursively. */
function atGroupLevel(statement: ts.Statement): boolean {
  if (ts.isSourceFile(statement.parent)) return true;
  const call = callbackCall(statement);
  return call !== undefined && GROUPS.has(calleeName(call.expression)) && groupStatement(call);
}

/** The statement that holds `call` when the call is a whole statement, at a group's level. */
function groupStatement(call: ts.CallExpression): boolean {
  return ts.isExpressionStatement(call.parent) && atGroupLevel(call.parent);
}

/**
 * The call whose callback's block holds `statement` directly, with no `return` or `throw` before it, or `undefined`
 * when the statement sits anywhere else.
 */
function callbackCall(statement: ts.Statement): ts.CallExpression | undefined {
  const block = statement.parent;
  if (!ts.isBlock(block)) return undefined;
  const index = block.statements.indexOf(statement);
  if (block.statements.slice(0, index).some(exits)) return undefined;
  const callback = block.parent;
  if (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) return undefined;
  return ts.isCallExpression(callback.parent) && callback.parent.arguments.includes(callback)
    ? callback.parent
    : undefined;
}

/** Whether `call` runs every time a plain test runs: a statement of its own in the test's callback. */
function inPlainTest(call: ts.CallExpression): boolean {
  const wrapped = ts.isAwaitExpression(call.parent) ? call.parent : call;
  const test = (() => {
    if (ts.isExpressionStatement(wrapped.parent)) return callbackCall(wrapped.parent);
    // A concise body, such as `() => checkExampleOutput(…)`.
    const arrow = wrapped.parent;
    if (!ts.isArrowFunction(arrow) || arrow.body !== wrapped) return undefined;
    return ts.isCallExpression(arrow.parent) && arrow.parent.arguments.includes(arrow) ? arrow.parent : undefined;
  })();
  return test !== undefined && TESTS.has(calleeName(test.expression)) && groupStatement(test);
}

/** The text of `node` when it is a string literal without substitutions. */
function literal(node: ts.Node | undefined): string | undefined {
  return node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text
    : undefined;
}

/** The path a `checkExampleOutput()` call names: a literal, or the literal of `new URL(<literal>, import.meta.url)`. */
function pathOf(argument: ts.Expression): string | undefined {
  const direct = literal(argument);
  if (direct !== undefined) return direct;
  if (!ts.isNewExpression(argument) || calleeName(argument.expression) !== "URL") return undefined;
  const [path, base] = argument.arguments ?? [];
  return base?.getText() === "import.meta.url" ? literal(path) : undefined;
}

/**
 * The names, without `.txt`, of the output files that `source` always writes. `testFile` is the test file's path from
 * the repository root, such as `packages/sdk/test/examples.test.ts`; a path the source names must lead into that
 * package's `examples/output/` folder.
 */
export function writtenOutputs(source: string, testFile: string): Set<string> {
  // Parsing is slow, and most test files hold neither of the calls that can name an output.
  if (!/checkExampleOutput|defineBookExamples/.test(source)) return new Set();
  const pkg = /^packages\/([\w-]+)\//.exec(testFile)?.[1];
  const file = ts.createSourceFile(testFile, source, ts.ScriptTarget.Latest, true);
  const names = new Set<string>();
  const nameIn = (path: string) => {
    const full = path.startsWith(".") ? posix.join(posix.dirname(testFile), path) : path;
    const match = /^packages\/([\w-]+)\/examples\/output\/([\w-]+)\.txt$/.exec(full);
    return match !== null && match[1] === pkg ? match[2] : undefined;
  };
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = calleeName(node.expression);
      const [first] = node.arguments;
      if (callee === "checkExampleOutput" && first !== undefined && inPlainTest(node)) {
        const name = nameIn(pathOf(first) ?? "");
        if (name !== undefined) names.add(name);
      }
      const topLevel = ts.isExpressionStatement(node.parent) && ts.isSourceFile(node.parent.parent);
      if (callee === "defineBookExamples" && first !== undefined && ts.isObjectLiteralExpression(first) && topLevel) {
        for (const property of first.properties) {
          if (!ts.isPropertyAssignment(property) || property.name.getText(file) !== "outputs") continue;
          if (!ts.isArrayLiteralExpression(property.initializer)) continue;
          for (const element of property.initializer.elements) {
            const name = literal(element);
            if (name !== undefined) names.add(name);
          }
        }
      }
    }
    node.forEachChild(visit);
  };
  visit(file);
  return names;
}
