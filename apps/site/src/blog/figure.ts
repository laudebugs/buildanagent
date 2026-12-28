// The blog's `::figure` directive: the docs' plugin (apps/docs/src/plugins/figure.ts), pointed at the blog's own
// figures. A post writes `::figure[caption]{id="runtime-homes" alt="…"}` on a line of its own, and the build inlines
// the committed SVG with its alt text and caption, or fails naming the post and the line.
import { figureDirective } from "../../../docs/src/plugins/figure.js";
import { isFigureId, svgOf } from "../../figures/blog/registry.js";

export const blogFigure = () => figureDirective({ isFigureId, svgOf });
