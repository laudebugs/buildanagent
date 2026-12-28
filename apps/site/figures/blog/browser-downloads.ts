// Where the tab's model comes from: the book from Cloudflare, the weights and chat config from Hugging Face and the
// compiled library from GitHub, each into a cache of its own; one Web Worker reads all three. WebLLM checks a SHA-384 hash
// of the chat config, the tokenizer and the library; the page text says so, and the figure's note repeats it.
import { Figure, type Rect } from "@buildanagent/manual/figures/svgkit";
import { type IconName, iconBox } from "./icons.js";
import { FIGURE_WIDTH } from "./registry.js";

const SOURCE = 8;
const TARGET = 184;
const WIDTH = 128;
const ROW_HEIGHT = 78;
const ROWS = [10, 112, 214] as const;

const box = (x: number, y: number): Rect => ({ x, y, width: WIDTH, height: ROW_HEIGHT });

/** Draws a box with a 20-unit icon over its label and returns its rectangle. */
function drawn(figure: Figure, rect: Rect, icon: IconName, lines: readonly string[], accent = false): Rect {
  iconBox(figure, rect, icon, lines, { size: 20, tone: accent ? "accent" : "text" });
  return rect;
}

export default function draw(): Figure {
  const figure = new Figure({ id: "browser-downloads", width: FIGURE_WIDTH, height: 392 });

  const cloudflare = drawn(figure, box(SOURCE, ROWS[0]), "cloud", ["Cloudflare", "book and code", "25 MiB cap"]);
  const huggingFace = drawn(figure, box(SOURCE, ROWS[1]), "hub", ["Hugging Face", "weights, ~1 GB", "and chat config"]);
  const github = drawn(figure, box(SOURCE, ROWS[2]), "branch", ["GitHub", "compiled .wasm", "pinned commit"]);
  const page = drawn(figure, box(TARGET, ROWS[0]), "browser", ["book page", "starts the", "worker on Run"]);
  const models = drawn(figure, box(TARGET, ROWS[1]), "cache", ["cache", "webllm/model", "webllm/config"], true);
  const wasm = drawn(figure, box(TARGET, ROWS[2]), "cache", ["cache", "webllm/wasm"], true);
  figure.connect(cloudflare, page);
  figure.connect(huggingFace, models);
  figure.connect(github, wasm);

  // One Web Worker reads all three caches. Only the nearest edge is drawn, so the lines do not cross the boxes between;
  // the worker's label says it reads all three.
  const worker = { x: 8, y: 316, width: 304, height: 46 };
  iconBox(figure, worker, "gear", ["Web Worker reads all three caches", "and runs the model"], { place: "left" });
  figure.connect(wasm, worker);
  figure.text({ x: 160, y: 384 }, "SHA-384 checks: config, tokenizer, library");
  return figure;
}
