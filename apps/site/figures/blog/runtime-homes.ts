// An inference runtime on a server and in a tab: the same three steps, from prompt through a runtime that loads the
// weights to a GPU, with the runtime written in JavaScript and WebAssembly and reaching the reader's GPU through WebGPU
// when it runs in a tab. It is drawn in two columns so it fits a 390 px phone whole.
import { Figure, type Rect, type Tone } from "@buildanagent/manual/figures/svgkit";
import { FIGURE_WIDTH } from "./registry.js";

const COLUMN_WIDTH = 148;

/** One column: its heading and the labels of its runtime and GPU boxes. The tab's column takes the accent tone. */
interface Column {
  readonly left: number;
  readonly heading: string;
  readonly runtime: readonly string[];
  readonly gpu: readonly string[];
  readonly tone: Tone;
}

const COLUMNS: readonly Column[] = [
  {
    left: 8,
    heading: "On a server",
    runtime: ["vLLM or llama.cpp", "loads the weights"],
    gpu: ["server GPU"],
    tone: "text",
  },
  {
    left: 164,
    heading: "In a tab",
    runtime: ["JavaScript and", "WebAssembly", "load the weights"],
    gpu: ["reader's GPU", "through WebGPU"],
    tone: "accent",
  },
];

const box = (left: number, top: number, height: number): Rect => ({ x: left, y: top, width: COLUMN_WIDTH, height });

export default function draw(): Figure {
  const figure = new Figure({ id: "runtime-homes", width: FIGURE_WIDTH, height: 262 });

  for (const { left, heading, runtime, gpu, tone } of COLUMNS) {
    figure.text({ x: left + COLUMN_WIDTH / 2, y: 18 }, heading, { style: "heading" });
    const promptBox = figure.box(box(left, 30, 36), { label: "prompt" });
    const runtimeBox = figure.box(box(left, 94, 70), { tone, label: runtime });
    const gpuBox = figure.box(box(left, 192, 54), { tone, label: gpu });
    figure.connect(promptBox, runtimeBox);
    figure.connect(runtimeBox, gpuBox);
  }
  return figure;
}
