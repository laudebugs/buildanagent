// What a file costs a reader to download, measured at build time so the panel can say it before it downloads anything
// (the notice beside Run, book plan BK25). The host compresses the file in transit, so both common encodings are
// measured; the panel shows the Brotli size, which browsers ask for first.
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

/** A file's size on disk and compressed with each encoding a browser accepts. */
export interface TransferSizes {
  readonly bytes: number;
  readonly gzip: number;
  readonly brotli: number;
}

/**
 * Measures `data` as a host would send it. Brotli at quality 11 takes seconds on a pack of several megabytes, so both
 * encodings run on libuv's thread pool, where the packs of different harnesses compress at the same time.
 */
export async function transferSizes(data: Buffer): Promise<TransferSizes> {
  const [gzipped, brotli] = await Promise.all([
    gzipAsync(data, { level: 9 }),
    brotliAsync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }),
  ]);
  return { bytes: data.length, gzip: gzipped.length, brotli: brotli.length };
}
