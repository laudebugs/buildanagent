// The page that scripts/render-share-image.ts photographs, and the hash of everything it is drawn from. Only existing
// assets go in: the book's colours from docs/design/book-tokens.json, the Instrument Serif and IBM Plex Sans files in
// public/fonts/, and the prompt mark from the shared site chrome. test/discoverability.test.ts compares the recorded
// hash with this one, so a change to any input fails until someone renders the image again.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { logoMark } from "../src/chrome.js";
import { SHARE_FOOTER, SHARE_IMAGE, SHARE_TAGLINE } from "../src/discoverability.js";

const APP = fileURLToPath(new URL("..", import.meta.url));
const TOKENS = fileURLToPath(new URL("../../../docs/design/book-tokens.json", import.meta.url));
const FONTS = {
  display: "public/fonts/instrument-serif/instrument-serif-regular.woff2",
  displayItalic: "public/fonts/instrument-serif/instrument-serif-italic.woff2",
  body: "public/fonts/ibm-plex-sans/IBMPlexSans-Regular-Latin1.woff2",
  bodySemiBold: "public/fonts/ibm-plex-sans/IBMPlexSans-SemiBold-Latin1.woff2",
} as const;

/** The file that records the hash of the image's inputs next to the render script. */
export const RECORD = fileURLToPath(new URL("./share-image.json", import.meta.url));

const read = (path: string) => readFileSync(path);
const font = (key: keyof typeof FONTS) => `data:font/woff2;base64,${read(`${APP}${FONTS[key]}`).toString("base64")}`;

function colours(): { background: string; text: string; textSoft: string; accent: string; rule: string } {
  const tokens = JSON.parse(read(TOKENS).toString("utf8")) as { color: { light: { values: Record<string, string> } } };
  const { background, text, textSoft, accent, rule } = tokens.color.light.values;
  if (!background || !text || !textSoft || !accent || !rule) throw new Error("book-tokens.json lacks a light colour");
  return { background, text, textSoft, accent, rule };
}

/** The image's page, 1200 by 630 pixels, with its fonts inline so rendering reads nothing else. */
export function shareImageHtml(): string {
  const c = colours();
  const mark = logoMark.replace(/currentColor/g, c.text).replace(/var\(--color-accent\)/g, c.accent);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
@font-face { font-family: "Instrument Serif"; src: url(${font("display")}) format("woff2"); font-style: normal; }
@font-face { font-family: "Instrument Serif"; src: url(${font("displayItalic")}) format("woff2"); font-style: italic; }
@font-face { font-family: "IBM Plex Sans"; src: url(${font("body")}) format("woff2"); font-weight: 400; }
@font-face { font-family: "IBM Plex Sans"; src: url(${font("bodySemiBold")}) format("woff2"); font-weight: 600; }
html, body { margin: 0; width: ${SHARE_IMAGE.width}px; height: ${SHARE_IMAGE.height}px; background: ${c.background}; color: ${c.text}; }
main { box-sizing: border-box; width: 100%; height: 100%; padding: 84px 96px; display: flex; flex-direction: column; justify-content: space-between; border-bottom: 14px solid ${c.accent}; }
.mark { width: 120px; height: 120px; }
h1 { margin: 0; font: 400 132px/1 "Instrument Serif", Georgia, serif; letter-spacing: -0.01em; }
h1 em { color: ${c.accent}; }
p { margin: 0; font: 400 40px/1.35 "IBM Plex Sans", sans-serif; color: ${c.textSoft}; max-width: 940px; }
footer { font: 600 28px/1 "IBM Plex Sans", sans-serif; color: ${c.text}; }
</style></head><body><main>
${mark}
<div><h1>Build An Agent <em>docs</em></h1><p>${SHARE_TAGLINE}</p></div>
<footer>${SHARE_FOOTER}</footer>
</main></body></html>`;
}

/**
 * The Chrome switches that shape the picture or keep the render offline. The page is local, so the network switches
 * change no pixel: they hold the render's "no network" promise (the proxy points at the discard port, so a request
 * that slipped through would fail). The render script adds the profile, output and page, which vary by run.
 */
export const CHROME_FLAGS: readonly string[] = [
  "--headless=new",
  "--disable-gpu",
  "--hide-scrollbars",
  "--force-device-scale-factor=1",
  "--disable-background-networking",
  "--disable-component-update",
  "--no-first-run",
  "--proxy-server=127.0.0.1:9",
  `--window-size=${SHARE_IMAGE.width},${SHARE_IMAGE.height}`,
];

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** The SHA-256 of everything that makes the picture: the page above, which holds tokens, fonts, mark and wording, and Chrome's switches. */
export function shareImageInputsHash(): string {
  return sha256(`${shareImageHtml()}\n${JSON.stringify(CHROME_FLAGS)}`);
}

/** The SHA-256 of a PNG's bytes, which the record keeps beside the inputs' hash so a hand edit of the PNG shows. */
export const pngHash = (png: Uint8Array): string => sha256(png);
