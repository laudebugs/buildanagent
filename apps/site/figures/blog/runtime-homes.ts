// An inference runtime on a server and in a tab: the same three steps, from prompt through a runtime that loads the
// weights to a GPU, with the runtime written in JavaScript and WebAssembly and reaching the reader's GPU through WebGPU
// when it runs in a tab. It is drawn in two columns, 320 wide, so it fits a 390 px phone whole.
import { Figure, type Rect } from "@buildanagent/manual/figures/svgkit";

const SERVER = 8;
const TAB = 164;
const COLUMN = 148;

const box = (x: number, y: number, height: number): Rect => ({ x, y, width: COLUMN, height });

export default function draw(): Figure {
  const figure = new Figure({ id: "runtime-homes", width: 320, height: 262 });

  for (const [x, heading] of [
    [SERVER, "On a server"],
    [TAB, "In a tab"],
  ] as const) {
    figure.text({ x: x + COLUMN / 2, y: 18 }, heading, { style: "heading" });
  }

  const prompts = [SERVER, TAB].map((x) => figure.box(box(x, 30, 36), { label: "prompt" }));
  const runtimes = [
    figure.box(box(SERVER, 94, 70), { label: ["vLLM or llama.cpp", "loads the weights"] }),
    figure.box(box(TAB, 94, 70), {
      tone: "accent",
      label: ["JavaScript and", "WebAssembly", "load the weights"],
    }),
  ];
  const gpus = [
    figure.box(box(SERVER, 192, 54), { label: "server GPU" }),
    figure.box(box(TAB, 192, 54), { tone: "accent", label: ["reader's GPU", "through WebGPU"] }),
  ];

  for (const column of [0, 1] as const) {
    const [prompt, runtime, gpu] = [prompts[column], runtimes[column], gpus[column]];
    if (prompt === undefined || runtime === undefined || gpu === undefined) throw new Error("a column lacks a box");
    figure.connect(prompt, runtime);
    figure.connect(runtime, gpu);
  }
  return figure;
}
