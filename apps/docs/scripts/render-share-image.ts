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

/**
 * Runs Chrome in its own process group and resolves when it exits. Chrome writes the PNG and then, on some machines,
 * hangs in its teardown until its own watchdog ends it with status 2, so the caller judges the file, not the status. On
 * a timeout the whole group is killed, helper processes included.
 */
function run(args: readonly string[], env: Record<string, string>): Promise<void> {
  return new Promise((resolve) => {
    const child = spawn(chrome as string, args, { env, stdio: "ignore", detached: true });
    const timer = setTimeout(() => {
      try {
        process.kill(-(child.pid as number), "SIGKILL");
      } catch {}
    }, TIMEOUT_MS);
    child.on("close", () => {
      clearTimeout(timer);
      resolve();
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

const work = mkdtempSync(join(tmpdir(), "docs-share-"));
// The new PNG goes beside the old one and replaces it only when it is whole, so a failed run leaves the committed file.
const staged = `${OUT}.tmp`;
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
  writeFileSync(staged, readFileSync(shot));
  const png = readFileSync(staged);
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  if (width !== SHARE_IMAGE.width || height !== SHARE_IMAGE.height) throw new Error(`rendered ${width}x${height}`);
  renameSync(staged, OUT);
  const record = { inputsSha256: shareImageInputsHash(), pngSha256: pngHash(png) };
  writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`Wrote public${SHARE_IMAGE.path} (${width}x${height}, ${png.length} bytes).`);
} finally {
  rmSync(staged, { force: true });
  rmSync(work, { recursive: true, force: true });
}
