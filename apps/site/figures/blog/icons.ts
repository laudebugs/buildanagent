// Small line icons for the blog's figures. Each is drawn on a 24 by 24 grid out of the kit's own marks (lines, curves
// and dots), so the sanitiser sees nothing new and every colour is a tone. An icon only decorates: the label next to it
// and the page's text carry the fact. No icon copies a brand's logo.
import type { Figure, Point, Tone } from "@buildanagent/manual/figures/svgkit";

type Pt = readonly [number, number];
type Stroke =
  | { readonly line: readonly Pt[] }
  | { readonly curve: readonly [Pt, Pt, Pt] }
  | { readonly dot: Pt; readonly r: number };

const GRID = 24;

const polyline = (...line: Pt[]): Stroke => ({ line });
const polygon = (...line: Pt[]): Stroke => ({ line: [...line, line[0] as Pt] });
const rect = (x: number, y: number, w: number, h: number): Stroke =>
  polygon([x, y], [x + w, y], [x + w, y + h], [x, y + h]);
const curve = (from: Pt, control: Pt, to: Pt): Stroke => ({ curve: [from, control, to] });
const dot = (x: number, y: number, r = 1.4): Stroke => ({ dot: [x, y], r });

/** An ellipse as eight quadratic pieces, each spanning 45 degrees. */
function ellipse(cx: number, cy: number, rx: number, ry: number): Stroke[] {
  const reach = 1 / Math.cos(Math.PI / 8);
  const at = (turn: number, scale = 1): Pt => [
    cx + rx * scale * Math.cos(turn * (Math.PI / 4)),
    cy + ry * scale * Math.sin(turn * (Math.PI / 4)),
  ];
  return Array.from({ length: 8 }, (_, i) => curve(at(i), at(i + 0.5, reach), at(i + 1)));
}

/** A gear: eight teeth around a hub. */
function gear(): Stroke[] {
  const outline = Array.from({ length: 8 }, (_, tooth) =>
    (
      [
        [-11, 8],
        [-6, 10.5],
        [6, 10.5],
        [11, 8],
      ] as const
    ).map(([degrees, radius]): Pt => {
      const angle = (tooth * 45 + degrees) * (Math.PI / 180);
      return [12 + radius * Math.cos(angle), 12 + radius * Math.sin(angle)];
    }),
  ).flat();
  return [polygon(...outline), ...ellipse(12, 12, 3, 3)];
}

const cylinderTop = (): Stroke[] => [
  ...ellipse(12, 6, 8, 3),
  polyline([4, 6], [4, 18]),
  polyline([20, 6], [20, 18]),
  curve([4, 18], [12, 24], [20, 18]),
];

const chip = (): Stroke[] => [
  rect(6, 6, 12, 12),
  rect(10, 10, 4, 4),
  ...[9.5, 14.5].flatMap((p): Stroke[] => [
    polyline([p, 2], [p, 6]),
    polyline([p, 18], [p, 22]),
    polyline([2, p], [6, p]),
    polyline([18, p], [22, p]),
  ]),
];

/** The icons by name. Each is a list of strokes on the 24 grid. */
export const ICONS = {
  /** A rack of two servers. */
  server: [
    rect(3, 3, 18, 7),
    rect(3, 14, 18, 7),
    dot(7, 6.5),
    dot(7, 17.5),
    polyline([11, 6.5], [17, 6.5]),
    polyline([11, 17.5], [17, 17.5]),
  ],
  /** A browser window with a title bar. */
  browser: [rect(2, 4, 20, 16), polyline([2, 9], [22, 9]), dot(5.5, 6.5, 1), dot(9, 6.5, 1)],
  /** A GPU chip with pins on four sides. */
  gpu: chip(),
  /** A memory store: one cylinder. */
  memory: cylinderTop(),
  /** A cache: a stack of disks. */
  cache: [...cylinderTop(), curve([4, 12], [12, 18], [20, 12])],
  /** A cloud. */
  cloud: [
    curve([6, 19], [2, 19], [2, 14.5]),
    curve([2, 14.5], [2, 10.5], [7, 10]),
    curve([7, 10], [8.5, 4.5], [14, 4.5]),
    curve([14, 4.5], [19, 4.5], [19.5, 10]),
    curve([19.5, 10], [22.5, 10.5], [22.5, 14.5]),
    curve([22.5, 14.5], [22.5, 19], [18.5, 19]),
    polyline([18.5, 19], [6, 19]),
  ],
  /** A box of parts, for a hub of models. */
  hub: [
    polygon([12, 2], [21, 7], [21, 17], [12, 22], [3, 17], [3, 7]),
    polyline([3, 7], [12, 12], [21, 7]),
    polyline([12, 12], [12, 22]),
  ],
  /** A branch, for a code host. */
  branch: [
    ...ellipse(6, 5, 2.5, 2.5),
    ...ellipse(6, 19, 2.5, 2.5),
    ...ellipse(18, 8, 2.5, 2.5),
    polyline([6, 7.5], [6, 16.5]),
    curve([18, 10.5], [18, 15], [6, 15]),
  ],
  /** A gear, for a worker. */
  gear: gear(),
  /** Angle brackets with a slash, for code. */
  code: [polyline([8, 6], [2, 12], [8, 18]), polyline([16, 6], [22, 12], [16, 18]), polyline([14, 4], [10, 20])],
  /** A grid of cells, for shaders that run in parallel. */
  grid: [
    rect(3, 3, 18, 18),
    polyline([9, 3], [9, 21]),
    polyline([15, 3], [15, 21]),
    polyline([3, 9], [21, 9]),
    polyline([3, 15], [21, 15]),
  ],
  /** Curly braces, for JSON. */
  braces: [
    curve([9, 3], [6, 3], [6, 6]),
    polyline([6, 6], [6, 9]),
    curve([6, 9], [6, 12], [3, 12]),
    curve([3, 12], [6, 12], [6, 15]),
    polyline([6, 15], [6, 18]),
    curve([6, 18], [6, 21], [9, 21]),
    curve([15, 3], [18, 3], [18, 6]),
    polyline([18, 6], [18, 9]),
    curve([18, 9], [18, 12], [21, 12]),
    curve([21, 12], [18, 12], [18, 15]),
    polyline([18, 15], [18, 18]),
    curve([18, 18], [18, 21], [15, 21]),
  ],
  /** A check mark, for allowed. */
  check: [polyline([4, 12], [10, 18], [20, 6])],
  /** A cross, for blocked. */
  cross: [polyline([5, 5], [19, 19]), polyline([19, 5], [5, 19])],
  /** Arrows in both directions, for a bridge. */
  bridge: [
    polyline([3, 8], [21, 8]),
    polyline([17, 4], [21, 8], [17, 12]),
    polyline([21, 16], [3, 16]),
    polyline([7, 12], [3, 16], [7, 20]),
  ],
  /** A robot head, for an agent. */
  agent: [
    rect(4, 8, 16, 12),
    polyline([12, 8], [12, 4]),
    dot(12, 3, 1.5),
    dot(9, 13),
    dot(15, 13),
    polyline([9, 17], [15, 17]),
  ],
  /** A prompt: a caret and a cursor. */
  prompt: [polyline([4, 7], [10, 12], [4, 17]), polyline([12, 18], [20, 18])],
} as const satisfies Record<string, readonly Stroke[]>;

export type IconName = keyof typeof ICONS;

const DOT_FILL = { text: "text", accent: "terracotta" } as const;

/**
 * Draws `name` with its top-left corner at `at`, `size` units wide. The dots of a muted icon take the text fill,
 * because the kit has no muted fill, so a muted icon holds no dots.
 */
export function drawIcon(figure: Figure, name: IconName, at: Point, size: number, tone: Tone = "text"): void {
  const scale = size / GRID;
  const place = ([x, y]: Pt): Point => ({ x: at.x + x * scale, y: at.y + y * scale });
  for (const stroke of ICONS[name] as readonly Stroke[]) {
    if ("line" in stroke) figure.line(stroke.line.map(place), { tone });
    else if ("curve" in stroke)
      figure.curve(...(stroke.curve.map(place) as [Point, Point, Point]), { tone, arrow: false });
    else if (tone !== "muted") figure.dot(place(stroke.dot), stroke.r * scale, DOT_FILL[tone]);
  }
}

/** The room a label line takes: the label font is 12 px, set at this multiple. */
const LINE_STEP = 16;
const GAP = 6;
const PAD = 8;

interface IconBoxOptions {
  readonly tone?: Tone;
  readonly dashed?: boolean;
  readonly labelTone?: Tone;
  /** `top` puts the icon above the label, centred; `left` puts it left of the label, centred vertically. */
  readonly place?: "top" | "left";
  readonly size?: number;
}

/**
 * A box with an icon and a label. The icon sits above or left of the label and never under it, so the label stays
 * readable and the kit's overlap checks still apply.
 */
export function iconBox(
  figure: Figure,
  rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  icon: IconName,
  lines: readonly string[],
  { tone = "text", dashed = false, labelTone = "text", place = "top", size = 24 }: IconBoxOptions = {},
): void {
  figure.box(rect, { tone, dashed });
  const textHeight = (lines.length - 1) * LINE_STEP + 12;
  const left = place === "left";
  const block = left ? Math.max(size, textHeight) : size + GAP + textHeight;
  const top = rect.y + (rect.height - block) / 2;
  if (block > rect.height - PAD) throw new Error(`iconBox "${lines[0]}" needs ${block} of height, has ${rect.height}`);
  const textLeft = left ? rect.x + PAD + size + GAP : rect.x + PAD;
  const textRight = rect.x + rect.width - PAD;
  for (const line of lines) {
    if (figure.measure(line) > textRight - textLeft) throw new Error(`iconBox label "${line}" is too wide`);
  }
  const centre = (textLeft + textRight) / 2;
  const first = left ? rect.y + (rect.height - textHeight) / 2 : top + size + GAP;
  const iconAt = left
    ? { x: rect.x + PAD, y: rect.y + (rect.height - size) / 2 }
    : { x: rect.x + (rect.width - size) / 2, y: top };
  drawIcon(figure, icon, iconAt, size, labelTone === "muted" ? "muted" : tone);
  lines.forEach((line, index) => {
    figure.text({ x: centre, y: first + index * LINE_STEP + 10.2 }, line, { tone: labelTone });
  });
}

/** A heading with an icon to its left, the pair centred on `centreX`. */
export function iconHeading(
  figure: Figure,
  icon: IconName,
  centreX: number,
  baseline: number,
  text: string,
  tone: Tone = "text",
): void {
  const size = 20;
  const width = size + GAP + figure.measure(text, "heading");
  const left = centreX - width / 2;
  drawIcon(figure, icon, { x: left, y: baseline - 15 }, size, tone);
  figure.text({ x: left + size + GAP, y: baseline }, text, { anchor: "start", style: "heading" });
}
