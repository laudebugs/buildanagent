// Draws public/share.png, the share image every page names in og:image, and records the hash of its inputs in
// scripts/share-image.json. It renders in headless Chrome or Chromium on this machine, with no network and an
// allowlisted environment, and the PNG is committed, so the build never needs a browser.
//
//   pnpm --filter @buildanagent/docs share-image          (set CHROME to the browser's path when it is not found)
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SHARE_IMAGE } from "../src/discoverability.js";
import { RECORD, shareImageHtml, shareImageInputsHash } from "./share-image-source.js";

const OUT = fileURLToPath(new URL(`../public${SHARE_IMAGE.path}`, import.meta.url));
const CANDIDATES = [
  process.env.CHROME,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];
const chrome = CANDIDATES.find((path) => path !== undefined && existsSync(path));
if (chrome === undefined) throw new Error("no Chrome or Chromium found: set CHROME to its path");

const work = mkdtempSync(join(tmpdir(), "docs-share-"));
try {
  const page = join(work, "share.html");
  writeFileSync(page, shareImageHtml());
  // Chrome writes the PNG and then, on some machines, hangs in its teardown until a watchdog ends it with status 2. The
  // file is the result, so the old one is removed first and a missing new one is the failure.
  rmSync(OUT, { force: true });
  const env = { PATH: process.env.PATH ?? "", HOME: work, TMPDIR: work, LANG: "C.UTF-8" };
  try {
    execFileSync(
      chrome,
      [
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        `--user-data-dir=${join(work, "profile")}`,
        `--window-size=${SHARE_IMAGE.width},${SHARE_IMAGE.height}`,
        `--screenshot=${OUT}`,
        `file://${page}`,
      ],
      { env, stdio: "ignore", timeout: 60_000 },
    );
  } catch (error) {
    if (!existsSync(OUT)) throw error;
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
const png = readFileSync(OUT);
const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
if (width !== SHARE_IMAGE.width || height !== SHARE_IMAGE.height) throw new Error(`rendered ${width}x${height}`);
writeFileSync(RECORD, `${JSON.stringify({ inputsSha256: shareImageInputsHash() }, null, 2)}\n`);
console.log(`Wrote public${SHARE_IMAGE.path} (${width}x${height}, ${png.length} bytes).`);
