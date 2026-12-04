// The tool-call bridge in both directions. Out: the agent code sends a request with tools, the bridge writes a prompt
// and a schema, and WebLLM's JSON mode limits each token the model writes. Back: the model's text is an envelope, the
// bridge maps it to tool_calls, and the agent code reads message.tool_calls. It is drawn in two columns, 320 wide.
import { Figure, type Rect } from "@buildanagent/manual/figures/svgkit";
import { FIGURE_WIDTH } from "./registry.js";

const OUT = 8;
const BACK = 172;
const WIDTH = 140;
const HEIGHT = 70;
const ROWS = [28, 126, 224] as const;

const box = (x: number, y: number): Rect => ({ x, y, width: WIDTH, height: HEIGHT });

export default function draw(): Figure {
  const figure = new Figure({ id: "bridge-round-trip", width: FIGURE_WIDTH, height: 304 });

  figure.text({ x: OUT + WIDTH / 2, y: 16 }, "out", { style: "heading" });
  figure.text({ x: BACK + WIDTH / 2, y: 16 }, "back", { style: "heading" });

  const request = figure.box(box(OUT, ROWS[0]), { label: ["agent code", "sends a request", "with tools"] });
  const prompt = figure.box(box(OUT, ROWS[1]), {
    tone: "accent",
    label: ["bridge writes", "the prompt and", "a schema"],
  });
  const json = figure.box(box(OUT, ROWS[2]), {
    label: ["WebLLM JSON", "mode: grammar", "limits each", "token"],
  });
  const model = figure.box(box(BACK, ROWS[2]), { label: ["model writes", '{"type":', '"tool_call",', "...}"] });
  const maps = figure.box(box(BACK, ROWS[1]), {
    tone: "accent",
    label: ["bridge maps", "the envelope to", "tool_calls"],
  });
  const reads = figure.box(box(BACK, ROWS[0]), { label: ["agent code", "reads message.", "tool_calls"] });

  figure.connect(request, prompt);
  figure.connect(prompt, json);
  figure.connect(json, model);
  figure.connect(model, maps, { tone: "accent" });
  figure.connect(maps, reads, { tone: "accent" });
  return figure;
}
