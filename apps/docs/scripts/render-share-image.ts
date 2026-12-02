// Draws public/share.png, the share image every page names in og:image, and records in scripts/share-image.json the
// hash of its inputs and the hash of the PNG. It renders in headless Chrome or Chromium on this machine, with an
// allowlisted environment and no network (the switches in CHROME_FLAGS turn off Chrome's own requests and point its
// proxy at a discard port). The PNG is committed, so the build never needs a browser.
//
//   pnpm --filter @buildanagent/docs share-image          (set CHROME to the browser's path when it is not found)
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SHARE_IMAGE } from "../src/discoverability.js";
import { CHROME_FLAGS, pngHash, RECORD, shareImageHtml, shareImageInputsHash } from "./share-image-source.js";

const OUT = fileURLToPath(new URL(`../public${SHARE_IMAGE.path}`, import.meta.url));
const TIMEOUT_MS = 60_000;
const CANDIDATES = [
  process.env.CHROME,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];
const chrome = CANDIDATES.find((path) => path !== undefined && existsSync(path));
if (chrome === undefined) throw new Error("no Chrome or Chromium found: set CHROME to its path");

/** The last 12 bytes of every whole PNG: an empty IEND chunk and its checksum. */
const IEND = Buffer.from("0000000049454e44ae426082", "hex");

let running: number | undefined;
/** Kills Chrome's whole process group, helpers included; a group that has already gone is no error. */
function killChrome(): void {
  if (running === undefined) return;
  try {
    process.kill(-running, "SIGKILL");
  } catch {}
}

/**
 * Runs Chrome in its own process group and resolves when it exits. Chrome writes the PNG and then, on some machines,
 * hangs in its teardown until its own watchdog ends it with status 2, so the caller judges the file, not the status. On
 * a timeout the whole group is killed, helper processes included.
 */
function run(args: readonly string[], env: Record<string, string>): Promise<void> {
  return new Promise((resolve) => {
    const child = spawn(chrome as string, args, { env, stdio: "ignore", detached: true });
    running = child.pid;
    const timer = setTimeout(killChrome, TIMEOUT_MS);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    child.on("close", done);
    child.on("error", done);
  });
}

const work = mkdtempSync(join(tmpdir(), "docs-share-"));
// The new PNG and record go beside the old ones and replace them only when whole, so a failed run leaves the
// committed files.
const staged = `${OUT}.tmp`;
const stagedRecord = `${RECORD}.tmp`;
const cleanUp = () => {
  killChrome();
  rmSync(staged, { force: true });
  rmSync(stagedRecord, { force: true });
  rmSync(work, { recursive: true, force: true });
};
// A signal does not reach Chrome's own process group and skips `finally`, so the handler does both jobs.
const onSignal = (signal: NodeJS.Signals) => {
  cleanUp();
  process.exit(128 + (signal === "SIGINT" ? 2 : 15));
};
process.on("SIGINT", onSignal);
process.on("SIGTERM", onSignal);
try {
  const page = join(work, "share.html");
  const shot = join(work, "share.png");
  writeFileSync(page, shareImageHtml());
  const env = { PATH: process.env.PATH ?? "", HOME: work, TMPDIR: work, LANG: "C.UTF-8" };
  await run(
    [...CHROME_FLAGS, `--user-data-dir=${join(work, "profile")}`, `--screenshot=${shot}`, `file://${page}`],
    env,
  );
  if (!existsSync(shot) || statSync(shot).size === 0) throw new Error("Chrome wrote no screenshot");
  const png = readFileSync(shot);
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  if (width !== SHARE_IMAGE.width || height !== SHARE_IMAGE.height) throw new Error(`rendered ${width}x${height}`);
  // A kill in the middle of the write leaves a PNG with a valid header and no end, so check the end too.
  if (!png.subarray(-IEND.length).equals(IEND)) throw new Error("the screenshot is cut short: it has no IEND chunk");
  // Both files are written beside their targets first, so the two renames below are all that can fail between them.
  writeFileSync(staged, png);
  writeFileSync(
    stagedRecord,
    `${JSON.stringify({ inputsSha256: shareImageInputsHash(), pngSha256: pngHash(png) }, null, 2)}\n`,
  );
  renameSync(staged, OUT);
  renameSync(stagedRecord, RECORD);
  console.log(`Wrote public${SHARE_IMAGE.path} (${width}x${height}, ${png.length} bytes).`);
} finally {
  process.off("SIGINT", onSignal);
  process.off("SIGTERM", onSignal);
  cleanUp();
}
