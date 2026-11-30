// A small, reproducible zip writer for the starter zips (scripts/starters-build.ts). Every entry carries the same fixed
// timestamp and plain-file permissions, and entries are written in sorted order, so the same files always give the same
// bytes. It writes deflated plain files only, with no directory entries, no ZIP64 and no extra fields, which every
// unzip tool reads. stage-dist.mjs reads the book's artifact with the same field layout.
import { crc32, deflateRawSync } from "node:zlib";

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
/** 1980-01-01 00:00, the earliest date a zip can hold, as MS-DOS time and date fields. */
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
/** "Made by" Unix (3) with zip spec 2.0, so the high bits of the external attributes are read as a file mode. */
const MADE_BY = (3 << 8) | 20;
const FILE_MODE = 0o100644;
const LIMIT = 0xffffffff;

/**
 * Builds a zip from `files`, a map of archive path (forward slashes, no leading slash) to bytes. Throws on a path a
 * zip should not hold, or on a size that would need ZIP64.
 */
export function zip(files) {
  const names = [...files.keys()].sort();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const name of names) {
    if (
      name.startsWith("/") ||
      name.includes("\\") ||
      name.split("/").some((s) => s === "" || s === "." || s === "..")
    ) {
      throw new Error(`zip: "${name}" is not a relative path`);
    }
    const data = Buffer.from(files.get(name));
    const packed = deflateRawSync(data, { level: 9 });
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data);
    if (data.length >= LIMIT || offset >= LIMIT) throw new Error(`zip: "${name}" would need ZIP64`);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL, 0);
    central.writeUInt16LE(MADE_BY, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE((FILE_MODE << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  if (names.length > 0xffff || offset >= LIMIT) throw new Error("zip: too many files or bytes without ZIP64");
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END, 0);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
