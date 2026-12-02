// Which output files a package's test file writes, read from its syntax tree with the TypeScript API. A file counts
// only when a test that always runs writes it: a `checkExampleOutput()` call inside a `test()` or `it()` callback, or
// the `outputs` option of a top-level `defineBookExamples()` call. A call under `.skip`, `.todo`, `.skipIf`, `.runIf`
// or `describe.skip`, or under an `if` or a `?:`, may never run, and a string that merely holds a file's name writes
// nothing, so neither counts.
import ts from "typescript";

/** The modifiers after `test.`, `it.` or `describe.` that can keep a test from running. */
const MAY_NOT_RUN = new Set(["skip", "todo", "skipIf", "runIf"]);
const TESTS = new Set(["test", "it"]);

/** The names on a callee's chain, such as `["test", "skipIf"]` for `test.skipIf(x)`. */
function calleeNames(expression: ts.Expression): string[] {
  if (ts.isIdentifier(expression)) return [expression.text];
  if (ts.isPropertyAccessExpression(expression)) return [...calleeNames(expression.expression), expression.name.text];
  if (ts.isCallExpression(expression)) return calleeNames(expression.expression);
  return [];
}

/**
 * Whether `node` always runs when its file's tests run: no ancestor is a conditional or a skipped or conditional test,
 * and, when `inTest` is true, some ancestor is a `test()` or `it()` call.
 */
function alwaysRuns(node: ts.Node, inTest: boolean): boolean {
  let insideTest = false;
  for (let parent = node.parent; parent !== undefined; parent = parent.parent) {
    if (ts.isIfStatement(parent) || ts.isConditionalExpression(parent)) return false;
    if (ts.isCallExpression(parent)) {
      const names = calleeNames(parent.expression);
      if (names.some((name) => MAY_NOT_RUN.has(name))) return false;
      if (TESTS.has(names[0] ?? "")) insideTest = true;
    }
  }
  return insideTest || !inTest;
}

/** The text of every string literal under `node`. */
function stringsUnder(node: ts.Node): string[] {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  const found: string[] = [];
  node.forEachChild((child) => {
    found.push(...stringsUnder(child));
  });
  return found;
}

/** The names, without `.txt`, of the output files that `source`, a test file's text, always writes. */
export function writtenOutputs(source: string): Set<string> {
  const file = ts.createSourceFile("test.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const [callee] = calleeNames(node.expression);
      const [first] = node.arguments;
      if (callee === "checkExampleOutput" && first !== undefined && alwaysRuns(node, true)) {
        for (const text of stringsUnder(first)) {
          const name = /(?:^|\/)examples\/output\/([\w-]+)\.txt$/.exec(text)?.[1];
          if (name !== undefined) names.add(name);
        }
      }
      if (callee === "defineBookExamples" && first !== undefined && alwaysRuns(node, false)) {
        const options = ts.isObjectLiteralExpression(first) ? first.properties : [];
        for (const property of options) {
          if (!ts.isPropertyAssignment(property) || property.name.getText(file) !== "outputs") continue;
          for (const text of stringsUnder(property.initializer)) names.add(text);
        }
      }
    }
    node.forEachChild(visit);
  };
  visit(file);
  return names;
}
