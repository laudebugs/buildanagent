// The rules of docs/guidelines/examples.md that a program can check on one example or helper file, as pure functions so
// examples.test.ts can show that each one reports a violation.
import { join, relative } from "node:path";
import ts from "typescript";

export const MAX_EXAMPLE_LINES = 100;
export const MAX_FUNCTION_LINES = 40;

/** Files that an example reaches outside its folder for, on purpose: the recorder and the live runner. */
export const SHARED_HELPERS: ReadonlySet<string> = new Set(["scripts/transcripts/events.js", "scripts/live/live.ts"]);

/** The lines a file holds, whether or not a newline ends it. */
export const lineCount = (source: string) => source.replace(/\n$/, "").split("\n").length;

/** Every module an import, a re-export, `import()` or `require()` names, and any call whose argument is not a plain string. */
export function specifiersOf(source: string): { specifiers: string[]; dynamic: string[] } {
  const specifiers = [...source.matchAll(/(?:\bfrom\s*|\bimport\s+)["']([^"']+)["']/g)].map((match) => match[1] ?? "");
  const dynamic: string[] = [];
  for (const match of source.matchAll(/\b(?:import|require)\s*\(\s*([^)]*?)\s*\)/g)) {
    const argument = match[1] ?? "";
    const literal = /^["']([^"']+)["']$/.exec(argument) ?? /^`([^`$]+)`$/.exec(argument);
    if (literal) specifiers.push(literal[1] ?? "");
    else dynamic.push(argument);
  }
  return { specifiers, dynamic };
}

/**
 * The imports of `source`, the text of `file` (a path from the repository root), that reach past a public entry point,
 * past the file's own folder (except to `SHARED_HELPERS`), or that no rule can read.
 */
export function importProblems(file: string, source: string, publicEntries: ReadonlySet<string>): string[] {
  const folder = file.replace(/\/(?:lib\/)?[^/]*$/, "/");
  const { specifiers, dynamic } = specifiersOf(source);
  const problems = dynamic.map((argument) => `import or require of ${argument}, which is not a plain string`);
  for (const specifier of specifiers) {
    if (specifier.startsWith("@buildanagent/")) {
      if (!publicEntries.has(specifier)) problems.push(`${specifier} is not an entry point that a package publishes`);
    } else if (specifier.startsWith(".")) {
      const target = relative("/", join("/", file, "..", specifier));
      if (!target.startsWith(folder) && !SHARED_HELPERS.has(target)) {
        problems.push(`${specifier} reaches outside the examples folder`);
      }
    }
  }
  return problems;
}

/** The functions of `source` longer than 40 lines, as `line N: M lines`. */
export function longFunctions(source: string): string[] {
  const file = ts.createSourceFile("example.ts", source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const isFunction =
      ts.isFunctionDeclaration(node) ||
      ts.isArrowFunction(node) ||
      ts.isFunctionExpression(node) ||
      ts.isMethodDeclaration(node);
    if (isFunction && node.body !== undefined) {
      const first = file.getLineAndCharacterOfPosition(node.getStart()).line;
      const last = file.getLineAndCharacterOfPosition(node.getEnd()).line;
      if (last - first + 1 > MAX_FUNCTION_LINES) found.push(`line ${first + 1}: ${last - first + 1} lines`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** The examples that no page shows and no list excuses. */
export function unlisted(examples: readonly string[], shown: ReadonlySet<string>, listed: ReadonlyMap<string, string>) {
  return examples.filter((file) => !shown.has(file) && !listed.has(file));
}
