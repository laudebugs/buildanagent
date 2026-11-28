// Chapter 3's analogy illustration for a tool schema: a form at a post office counter. The form's title, instructions
// and typed boxes are all you go on, as a tool's name, description and schema are all the model reads; the clerk's
// back office, like `execute`, stays out of sight. The register's counter-form entry names it.
import { Figure } from "../lib/svgkit.js";

export default function draw(): Figure {
  const figure = new Figure({ id: "counter-form", width: 520, height: 300 });

  figure.text({ x: 260, y: 16 }, "all the reader has to go on", { tone: "muted" });

  figure.group("form", () => {
    figure.text({ x: 130, y: 40 }, "form at the counter", { tone: "muted" });
    figure.box({ x: 20, y: 50, width: 220, height: 134 });
    figure.box({ x: 34, y: 62, width: 192, height: 26 }, { label: "Redelivery request" });
    figure.box({ x: 34, y: 94, width: 192, height: 26 }, { label: "Write one item per box.", tone: "muted" });
    figure.box({ x: 34, y: 126, width: 192, height: 22 }, { label: "tracking no.: a number", tone: "accent" });
    figure.box({ x: 34, y: 154, width: 192, height: 22 }, { label: "redeliver on: a date", tone: "accent" });
  });

  figure.text({ x: 260, y: 122 }, "like", { tone: "muted" });

  figure.group("tool", () => {
    figure.text({ x: 390, y: 40 }, "tool definition", { tone: "muted" });
    figure.box({ x: 280, y: 50, width: 220, height: 134 });
    figure.box({ x: 294, y: 62, width: 192, height: 26 }, { label: "name: get_order_status" });
    figure.box({ x: 294, y: 94, width: 192, height: 26 }, { label: "Look up an order by id.", tone: "muted" });
    figure.box(
      { x: 294, y: 126, width: 192, height: 50 },
      { label: ["input schema:", "orderId: string"], tone: "accent" },
    );
  });

  figure.line(
    [
      { x: 20, y: 204 },
      { x: 500, y: 204 },
    ],
    { tone: "muted", dashed: true },
  );
  figure.text({ x: 260, y: 222 }, "what stays out of sight", { tone: "muted" });

  figure.box(
    { x: 20, y: 234, width: 220, height: 40 },
    { label: ["the clerk's back office:", "never explains the job"], dashed: true },
  );
  figure.box({ x: 280, y: 234, width: 220, height: 40 }, { label: "execute(): your code", dashed: true });

  figure.text({ x: 260, y: 294 }, "the model has only what the definition says", { tone: "accent" });

  return figure;
}
