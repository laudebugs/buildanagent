// Format in the playground editor (book plan BK25), after Lamina PDF's runner: Prettier, loaded on the first press and
// never before (its TypeScript parser is about 300 KB gzipped), with the repository's Biome settings (biome.json: 2
// spaces, 120 columns, double quotes, semicolons, trailing commas). The editor formats the whole file, so the listing's
// code is formatted in its real context, and keeps the result only when the lines outside the listing come back as they
// were: the reader may change the listing, never the rest.

/** Prettier's options, matched to biome.json. */
const OPTIONS = {
  parser: "typescript",
  printWidth: 120,
  tabWidth: 2,
  useTabs: false,
  semi: true,
  singleQuote: false,
  trailingComma: "all",
} as const;

/** The formatted listing, or why it was left as it was. */
export type FormatResult = { readonly listing: string; readonly changed: boolean } | { readonly error: string };

/**
 * Formats the file `before` + `listing` + `after` and returns its new listing text, the part between the two. Fails,
 * with a reason, when the code does not parse or when formatting would change a line outside the listing.
 */
export async function formatListing(before: string, listing: string, after: string): Promise<FormatResult> {
  const [prettier, typescript, estree] = await Promise.all([
    import("prettier/standalone"),
    import("prettier/plugins/typescript"),
    import("prettier/plugins/estree"),
  ]);
  let formatted: string;
  try {
    formatted = await prettier.format(before + listing + after, { ...OPTIONS, plugins: [typescript, estree] });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { error: message.split("\n", 1)[0] ?? message };
  }
  // Prettier ends a file with one line break; the file as the book ships it may differ only there.
  const tail = after.endsWith("\n") ? after : `${after}\n`;
  if (!formatted.startsWith(before) || !formatted.endsWith(tail)) {
    return { error: "formatting would change lines outside the listing, so the listing is left as it is" };
  }
  const result = formatted.slice(before.length, formatted.length - tail.length);
  return { listing: result, changed: result !== listing };
}
