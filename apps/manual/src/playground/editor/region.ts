// Which part of an example the reader may edit (book plan BK25, the owner's decision of 2026-11-29): the listing's
// own lines, from the first the book shows to the last. The rest of the file stays as the book's check ran it, so the
// edit still runs inside the whole program. These functions are pure, so Vitest checks them without an editor.

/** A listing's first and last line in its file, both counted from 1 and both included. */
export interface LineRange {
  readonly first: number;
  readonly last: number;
}

/** Reads the figure's `data-playground-lines`, such as "25-39"; undefined for anything else. */
export function parseLines(value: string | undefined): LineRange | undefined {
  const match = /^(\d+)-(\d+)$/.exec(value ?? "");
  if (match === null) return undefined;
  const first = Number(match[1]);
  const last = Number(match[2]);
  return first >= 1 && last >= first ? { first, last } : undefined;
}

/** A span of a document, as offsets: `from` included, `to` excluded. */
export interface Span {
  readonly from: number;
  readonly to: number;
}

/**
 * The editable span of `text` for `lines`, from the start of its first line to the end of its last, and the
 * read-only spans before and after it. A range past the file's end is cut to the file.
 */
export function regionOf(text: string, lines: LineRange): { editable: Span; before?: Span; after?: Span } {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text[i] === "\n") starts.push(i + 1);
  const lineCount = starts.length;
  const first = Math.min(lines.first, lineCount);
  const last = Math.min(lines.last, lineCount);
  const from = starts[first - 1] ?? 0;
  const nextStart = starts[last];
  const to = nextStart === undefined ? text.length : nextStart - 1;
  return {
    editable: { from, to },
    // The line break before the first editable line and the one after the last stay read-only with their neighbours.
    ...(from > 0 ? { before: { from: 0, to: from - 1 } } : {}),
    ...(to < text.length ? { after: { from: to + 1, to: text.length } } : {}),
  };
}

/** Whether a change replacing `from`..`to` stays inside `editable`; touching its edges counts as inside. */
export function changeAllowed(editable: Span, from: number, to: number): boolean {
  return from >= editable.from && to <= editable.to;
}

/**
 * Where a check's message sits in `text`, as the recorded run labels it: "line 39", or "line 41, outside this listing"
 * for a check after the listing's lines. The message is found as a string literal in quotes of either kind; a message
 * the code builds at run time has no line, and returns undefined.
 */
export function checkLine(text: string, message: string, lines: LineRange): string | undefined {
  const lineAt = (offset: number) => text.slice(0, offset).split("\n").length;
  // Every place the message is written as a literal, in any of the three quote styles, in the order they appear.
  const found: number[] = [];
  const escaped = message.replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll("\t", "\\t");
  const forms = [
    JSON.stringify(message),
    `'${escaped.replaceAll("'", "\\'")}'`,
    `\`${escaped.replaceAll("`", "\\`").replaceAll("${", "\\${")}\``,
  ];
  for (const quoted of forms) {
    for (let at = text.indexOf(quoted); at >= 0; at = text.indexOf(quoted, at + 1)) found.push(at);
  }
  if (found.length === 0) return undefined;
  const sorted = found.map(lineAt).sort((a, b) => a - b);
  // A message written twice is most likely the listing's own check, so a line inside the listing wins.
  const [first = 0] = sorted;
  const line = sorted.find((at) => at >= lines.first && at <= lines.last) ?? first;
  return line >= lines.first && line <= lines.last ? `line ${line}` : `line ${line}, outside this listing`;
}

/** Which lines the reader may edit and which are locked, in words, for the editor's description. */
export function describeEditable(region: Pick<ReturnType<typeof regionOf>, "before" | "after">): string {
  const sides = [region.before && "above", region.after && "below"].filter(Boolean).join(" and ");
  return sides === ""
    ? "You can edit every line: the whole file is the listing."
    : `You can edit the listing's lines, marked in the gutter. The lines ${sides} it are the book's example, locked so its checks still hold.`;
}
