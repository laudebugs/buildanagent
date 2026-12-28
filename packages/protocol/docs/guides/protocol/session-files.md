# Read a session file

Count the entries of a stored session by type and stop safely at a file from a newer format.

You will read a session file, count its entries by type and report the lines that are not entries. You need this to analyse sessions in a script or to build a viewer without running the harness.

## A session file holds one entry per line

The harness stores each session in a session file, a `.jsonl` file with one `SessionEntry` per line. The log is an append-only tree: every entry names the entry it follows, with `parentId` set to `null` on the first. Each entry has six base fields (`id`, `parentId`, `seq`, `timestamp`, `type` and `origin`) and the fields of its type.

## Count the entries

`parseEntry()` reads one line and returns a typed entry. It throws a `ProtocolError` for a line it cannot read. This function counts a session file's entries by type and records the line number of each line that failed:

```ts title="read-session-file.ts"
/**
 * Reads `file`, the text of a session file.
 * Throws a `ProtocolError` with code `unsupported_format_version` for a newer one.
 */
export function summarizeSession(file: string): SessionSummary {
  const summary: SessionSummary = { counts: {}, unreadableLines: [] };
  const lines = file.split("\n");
  lines.forEach((line, index) => {
    if (line.trim() === "") return;
    try {
      const entry = parseEntry(line);
      summary.counts[entry.type] = (summary.counts[entry.type] ?? 0) + 1;
    } catch (error) {
      if (!isProtocolError(error) || error.code === "unsupported_format_version") throw error;
      summary.unreadableLines.push(index + 1);
    }
  });
  return summary;
}
```

`parseEntry()` throws `unsupported_format_version` on a header from a format it does not know, so a reader never misreads a newer file. The function rethrows that error and treats every other failure as an unreadable line.

## Rely on the stable part of an entry

The base fields, the entry type names and `formatVersion` are stable. Every other field may change with a `formatVersion` bump, which ships with a migration that writes a new file. A release may add an entry type or an optional field without a bump. `parseEntry()` checks only the base fields and the header's version. The [session entry schema](https://github.com/laudebugs/buildanagent/blob/main/packages/protocol/schema/session-entry.schema.json), a JSON Schema for one entry, checks each type's own fields.

Next, look up every code in the [protocol error codes](../reference/error-codes/protocol.md).
