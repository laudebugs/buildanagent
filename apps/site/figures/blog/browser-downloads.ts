// Where the tab's model comes from: the book from Cloudflare, the weights and chat config from Hugging Face and the
// compiled library from GitHub, each into a cache of its own; one Web Worker reads all three. WebLLM checks a SHA-384 hash
// of the chat config, the tokenizer and the library; the page text says so, and the figure's note repeats it.
import { Figure, type Rect } from "@buildanagent/manual/figures/svgkit";
import { FIGURE_WIDTH } from "./registry.js";

const SOURCE = 8;
const TARGET = 184;
const WIDTH = 128;
const ROW_HEIGHT = 56;
const ROWS = [10, 86, 162] as const;

const box = (x: number, y: number): Rect => ({ x, y, width: WIDTH, height: ROW_HEIGHT });

export default function draw(): Figure {
  const figure = new Figure({ id: "browser-downloads", width: FIGURE_WIDTH, height: 326 });

  const [cloudflare, huggingFace, github] = [
    figure.box(box(SOURCE, ROWS[0]), { label: ["Cloudflare", "book and code", "25 MiB cap"] }),
    figure.box(box(SOURCE, ROWS[1]), { label: ["Hugging Face", "weights, ~1 GB", "and chat config"] }),
    figure.box(box(SOURCE, ROWS[2]), { label: ["GitHub", "compiled .wasm", "pinned commit"] }),
  ];
  const [page, models, wasm] = [
    figure.box(box(TARGET, ROWS[0]), { label: ["book page", "starts the", "worker on Run"] }),
    figure.box(box(TARGET, ROWS[1]), { tone: "accent", label: ["cache", "webllm/model", "webllm/config"] }),
    figure.box(box(TARGET, ROWS[2]), { tone: "accent", label: ["cache", "webllm/wasm"] }),
  ];
  figure.connect(cloudflare, page);
  figure.connect(huggingFace, models);
  figure.connect(github, wasm);

  // One Web Worker reads all three caches. Only the nearest edge is drawn, so the lines do not cross the boxes between;
  // the worker's label says it reads all three.
  const worker = figure.box(
    { x: 8, y: 244, width: 304, height: 46 },
    { label: ["Web Worker reads all three caches", "and runs the model"] },
  );
  figure.connect(wasm, worker);
  figure.text({ x: 160, y: 312 }, "SHA-384 checks: config, tokenizer, library");
  return figure;
}
