/**
 * The names of the functions that a "Functions" section of the TypeScript reference documents, each once.
 * The reference gives most functions a heading (### `query()`) and lists the rest in tables whose first column is
 * headed "Function". Its other tables list parameters and fields, so they don't count.
 */
export function documentedFunctions(sectionMarkdown) {
  const markdown = sectionMarkdown.replaceAll("\r\n", "\n");
  const inHeadings = [...markdown.matchAll(/^### `(\w+)\(\)`/gm)].map((match) => match[1]);
  // A header row "| Function | … |" and every row directly below it.
  const functionTables = [...markdown.matchAll(/^\| *Function *\|.*\n(?:\|.*(?:\n|$))*/gm)].map((match) => match[0]);
  // A first cell such as `query()`, or the same name as a link: [`query()`](#query).
  const inTables = functionTables.flatMap((table) =>
    [...table.matchAll(/^\| *\[?`(\w+)\(\)`(?:\]\([^)]*\))? *\|/gm)].map((match) => match[1]),
  );
  return [...new Set([...inHeadings, ...inTables])];
}
