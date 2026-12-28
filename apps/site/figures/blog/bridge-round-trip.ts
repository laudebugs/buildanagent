// The tool-call bridge in both directions. Out: the agent code sends a request with tools, the bridge writes a prompt
// and a schema, and WebLLM's JSON mode limits each token the model writes. Back: the model's text is an envelope, the
// bridge maps it to tool_calls, and the agent code reads message.tool_calls. It is drawn in two columns, 320 wide.
import { Figure, type Rect } from "@buildanagent/manual/figures/svgkit";
import { type IconName, iconBox } from "./icons.js";
import { FIGURE_WIDTH } from "./registry.js";

const OUT = 8;
const BACK = 172;
const WIDTH = 140;
const HEIGHT = 96;
const ROWS = [28, 148, 268] as const;

const box = (x: number, y: number): Rect => ({ x, y, width: WIDTH, height: HEIGHT });

export default function draw(): Figure {
  const figure = new Figure({ id: "bridge-round-trip", width: FIGURE_WIDTH, height: 372 });

  figure.text({ x: OUT + WIDTH / 2, y: 16 }, "out", { style: "heading" });
  figure.text({ x: BACK + WIDTH / 2, y: 16 }, "back", { style: "heading" });

  const drawn = (rect: Rect, icon: IconName, lines: readonly string[], accent = false): Rect => {
    iconBox(figure, rect, icon, lines, { size: 20, tone: accent ? "accent" : "text" });
    return rect;
  };
  const request = drawn(box(OUT, ROWS[0]), "agent", ["agent code", "sends a request", "with tools"]);
  const prompt = drawn(box(OUT, ROWS[1]), "bridge", ["bridge writes", "the prompt and", "a schema"], true);
  const json = drawn(box(OUT, ROWS[2]), "braces", ["WebLLM JSON", "mode: grammar", "limits each", "token"]);
  const model = drawn(box(BACK, ROWS[2]), "gpu", ["model writes", '{"type":', '"tool_call",', "...}"]);
  const maps = drawn(box(BACK, ROWS[1]), "bridge", ["bridge maps", "the envelope to", "tool_calls"], true);
  const reads = drawn(box(BACK, ROWS[0]), "agent", ["agent code", "reads message.", "tool_calls"]);

  figure.connect(request, prompt);
  figure.connect(prompt, json);
  figure.connect(json, model);
  figure.connect(model, maps, { tone: "accent" });
  figure.connect(maps, reads, { tone: "accent" });
  return figure;
}
