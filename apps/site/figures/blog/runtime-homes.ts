// An inference runtime on a server and in a tab: the same three steps, from prompt through a runtime that loads the
// weights to a GPU, with the runtime written in JavaScript and WebAssembly and reaching the reader's GPU through WebGPU
// when it runs in a tab. It is drawn in two columns so it fits a 390 px phone whole.
import { Figure, type Rect, type Tone } from "@buildanagent/manual/figures/svgkit";
import { type IconName, iconBox, iconHeading } from "./icons.js";
import { FIGURE_WIDTH } from "./registry.js";

const COLUMN_WIDTH = 148;

/** One column: its heading and icon, and the labels of its runtime and GPU boxes. The tab's column takes the accent tone. */
interface Column {
  readonly left: number;
  readonly heading: string;
  readonly icon: IconName;
  readonly runtime: readonly string[];
  readonly gpu: readonly string[];
  readonly tone: Tone;
}

const COLUMNS: readonly Column[] = [
  {
    left: 8,
    heading: "On a server",
    icon: "server",
    runtime: ["vLLM or llama.cpp", "loads the weights"],
    gpu: ["server GPU"],
    tone: "text",
  },
  {
    left: 164,
    heading: "In a tab",
    icon: "browser",
    runtime: ["JavaScript and", "WebAssembly", "load the weights"],
    gpu: ["reader's GPU", "through WebGPU"],
    tone: "accent",
  },
];

const box = (left: number, top: number, height: number): Rect => ({ x: left, y: top, width: COLUMN_WIDTH, height });

export default function draw(): Figure {
  const figure = new Figure({ id: "runtime-homes", width: FIGURE_WIDTH, height: 282 });

  for (const { left, heading, icon, runtime, gpu, tone } of COLUMNS) {
    iconHeading(figure, icon, left + COLUMN_WIDTH / 2, 20, heading, tone);
    const promptBox = box(left, 32, 36);
    const runtimeBox = box(left, 96, 84);
    const gpuBox = box(left, 208, 66);
    iconBox(figure, promptBox, "prompt", ["prompt"], { place: "left", size: 20 });
    iconBox(figure, runtimeBox, "code", runtime, { tone, size: 20 });
    iconBox(figure, gpuBox, "gpu", gpu, { tone, size: 20 });
    figure.connect(promptBox, runtimeBox);
    figure.connect(runtimeBox, gpuBox);
  }
  return figure;
}
