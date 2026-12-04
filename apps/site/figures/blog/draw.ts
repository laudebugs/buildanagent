// Draws a registered blog figure with the book's svgkit, as figures:build writes it and the staleness test compares it.
import { drawFigureScript } from "../../../docs/figures/draw.js";
import { type FigureId, scriptOf } from "./registry.js";

/** Runs one registered figure's script and returns the SVG it draws now. */
export const drawBlogFigure = (id: FigureId): Promise<string> => drawFigureScript(scriptOf(id), id, "site");
