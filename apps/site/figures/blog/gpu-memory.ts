// The model in the reader's GPU memory: the page's code drives the GPU through WebGPU, and the weights must fit in GPU
// memory first. The three parts are stacked top to bottom so the labels stay readable on a 390 px phone; the GPU
// memory box holds the two WebLLM estimates (src/config.ts) as chips, with the rule that decides who can run a model.
import { Figure, type Rect } from "@buildanagent/manual/figures/svgkit";
import { FIGURE_WIDTH } from "./registry.js";

const LEFT = 8;
const WIDTH = 304;
const CHIP_WIDTH = 136;

const row = (y: number, height: number): Rect => ({ x: LEFT, y, width: WIDTH, height });

export default function draw(): Figure {
  const figure = new Figure({ id: "gpu-memory", width: FIGURE_WIDTH, height: 342 });

  const page = figure.box(row(8, 48), { label: ["Page code", "JavaScript + WebAssembly"] });
  const webgpu = figure.box(row(84, 48), { label: ["WebGPU", "compute shaders run the math"] });
  const memory = figure.box(row(160, 174), { tone: "accent" });
  figure.connect(page, webgpu);
  figure.connect(webgpu, memory);

  figure.text({ x: 160, y: 182 }, "Reader's GPU memory", { style: "heading" });
  figure.text({ x: 160, y: 202 }, "holds the weights while the model runs");
  figure.box({ x: LEFT + 12, y: 216, width: CHIP_WIDTH, height: 48 }, { label: ["Qwen3 1.7B:", "about 2 GB"] });
  figure.box(
    { x: LEFT + WIDTH - 12 - CHIP_WIDTH, y: 216, width: CHIP_WIDTH, height: 48 },
    {
      label: ["Qwen3 4B:", "about 3.4 GB"],
    },
  );
  figure.text({ x: 160, y: 292 }, "If the weights do not fit,");
  figure.text({ x: 160, y: 312 }, "the model does not run");
  return figure;
}
