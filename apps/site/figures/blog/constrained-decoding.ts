// One step of constrained decoding: after `{"type": "` the model proposes four candidate tokens, and the grammar of
// the bridge's envelope allows the two that keep the text valid and blocks the other two. It is drawn 320 wide, so it
// fits a 390 px phone whole.
import { Figure, type Rect } from "@buildanagent/manual/figures/svgkit";
import { FIGURE_WIDTH } from "./registry.js";

const CANDIDATE_X = 8;
const VERDICT_X = 168;
const ROW_HEIGHT = 40;
const FIRST_ROW = 80;
const ROW_STEP = 48;

const CANDIDATES = [
  { token: "tool_call", verdict: ["allowed"], allowed: true },
  { token: "answer", verdict: ["allowed"], allowed: true },
  { token: "Sure, I can", verdict: ["blocked,", "not valid JSON"], allowed: false },
  { token: "toolcall", verdict: ["blocked,", "not a known type"], allowed: false },
] as const;

const box = (x: number, y: number, width: number): Rect => ({ x, y, width, height: ROW_HEIGHT });

export default function draw(): Figure {
  const figure = new Figure({ id: "constrained-decoding", width: FIGURE_WIDTH, height: 270 });

  figure.box({ x: 8, y: 8, width: 304, height: 34 }, { label: 'output so far: {"type": "' });
  figure.text({ x: 160, y: 66 }, "four candidates for the next token");

  CANDIDATES.forEach(({ token, verdict, allowed }, row) => {
    const y = FIRST_ROW + row * ROW_STEP;
    const options = allowed
      ? ({ tone: "accent" } as const)
      : ({ tone: "muted", labelTone: "muted", dashed: true } as const);
    const candidate = figure.box(box(CANDIDATE_X, y, 140), { ...options, label: token });
    const outcome = figure.box(box(VERDICT_X, y, 144), { ...options, label: verdict });
    figure.connect(candidate, outcome, allowed ? {} : { tone: "muted", dashed: true });
  });
  return figure;
}
