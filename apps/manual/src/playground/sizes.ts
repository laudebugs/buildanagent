// What a file costs a reader to download, measured at build time so the panel can say it before it downloads anything
// (the notice beside Run, book plan BK25). The host compresses the file in transit, so both common encodings are
// measured; the panel shows the Brotli size, which browsers ask for first.
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

/** A file's size on disk and compressed with each encoding a browser accepts. */
export interface TransferSizes {
  readonly bytes: number;
  readonly gzip: number;
  readonly brotli: number;
}

/** Measures `data` as a host would send it. */
export function transferSizes(data: Buffer): TransferSizes {
  return {
    bytes: data.length,
    gzip: gzipSync(data, { level: 9 }).length,
    brotli: brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
  };
}
