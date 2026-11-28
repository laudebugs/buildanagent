// Fails `pnpm typecheck` when the real Workers types stop fitting the shapes the Cloudflare backend takes: a Durable
// Object's `ctx.container` and `ctx.storage`, `new Files(ctx.container)` from @cloudflare/sandbox and a `ctx.exports` binding. It is
// checked against @cloudflare/workers-types, never run.
import type { Files } from "@cloudflare/sandbox";
import type {
  CloudflareContainerLike,
  CloudflareFetcherLike,
  CloudflareFilesLike,
  CloudflareStorageLike,
} from "../../../src/sandbox/cloudflare/container.js";

export const containerFits = (container: Container): CloudflareContainerLike => container;
export const filesFit = (files: Files): CloudflareFilesLike => files;
export const storageFits = (storage: DurableObjectStorage): CloudflareStorageLike => storage;
export const fetcherFits = (fetcher: Fetcher): CloudflareFetcherLike => fetcher;
