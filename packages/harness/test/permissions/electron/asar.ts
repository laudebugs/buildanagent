/** Packs a folder into an `.asar` archive, the format of a packaged Electron app. */
import { Buffer } from "node:buffer";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A folder or a file in an archive's header. A file's offset is a text, because it may be too large for a number. */
type Entry = { files: Record<string, Entry> } | { size: number; offset: string };

const uint32 = (value: number): Buffer => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
};

/**
 * Writes `folder` as an archive at `archive`. An archive is a header and then the content of every file. The header is
 * JSON, padded to a multiple of 4 bytes, and four numbers come before it.
 */
export function packAsar(folder: string, archive: string): void {
  const contents: Buffer[] = [];
  let offset = 0;
  const entryOf = (path: string): Entry => {
    const files: Record<string, Entry> = {};
    for (const child of readdirSync(path, { withFileTypes: true })) {
      const childPath = join(path, child.name);
      if (child.isDirectory()) {
        files[child.name] = entryOf(childPath);
        continue;
      }
      const content = readFileSync(childPath);
      files[child.name] = { size: content.length, offset: String(offset) };
      contents.push(content);
      offset += content.length;
    }
    return { files };
  };

  const json = Buffer.from(JSON.stringify(entryOf(folder)));
  const padding = Buffer.alloc((4 - (json.length % 4)) % 4);
  const paddedLength = json.length + padding.length;
  // Chromium's `Pickle` format puts the length of its content first. An archive holds two: one for the number that says
  // how long the second is, and the second for the header.
  const headerPickle = [paddedLength + 4, json.length];
  const sizePickle = [4, paddedLength + 8];
  const sizes = [...sizePickle, ...headerPickle].map(uint32);
  writeFileSync(archive, Buffer.concat([...sizes, json, padding, ...contents]));
}
