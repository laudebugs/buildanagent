// The blog's figures: one script per figure in this folder, each writing `<id>.svg` beside itself. The list is explicit,
// as the docs' is (apps/docs/figures/registry.ts), so a figure appears only when someone registers it, and a test
// fails on a script or an SVG here that the list does not name. A post places a figure with
// `::figure[caption]{id="<id>" alt="…"}`, the directive of apps/docs/src/plugins/figure.ts.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The width every blog figure is drawn at, which fits a 390 px phone whole. */
export const FIGURE_WIDTH = 320;

/** Every figure the blog draws, by id. */
export const FIGURE_IDS = [
  "browser-downloads",
  "bridge-round-trip",
  "constrained-decoding",
  "gpu-memory",
  "runtime-homes",
] as const;

/** This folder: the scripts and their SVGs. */
export const FIGURES_DIR = fileURLToPath(new URL(".", import.meta.url));

/** The files in this folder that are the pipeline itself, not figures. */
export const PIPELINE_FILES = ["draw.ts", "icons.ts", "registry.ts"] as const;

export type FigureId = (typeof FIGURE_IDS)[number];

export const scriptOf = (id: FigureId): string => join(FIGURES_DIR, `${id}.ts`);
export const svgOf = (id: string): string => join(FIGURES_DIR, `${id}.svg`);

export const isFigureId = (id: string): id is FigureId => (FIGURE_IDS as readonly string[]).includes(id);

/** The files here that no registered figure accounts for. An empty list means the folder holds only the pipeline and the figures. */
export function strayFiles(): string[] {
  const expected = new Set<string>([...PIPELINE_FILES, ...FIGURE_IDS.flatMap((id) => [`${id}.ts`, `${id}.svg`])]);
  return readdirSync(FIGURES_DIR)
    .filter((name) => !expected.has(name))
    .sort();
}
