// The DOM helpers the playground's page scripts share (book plan BK25): elements built one by one, never from HTML
// strings; the panel's stroke icons; and a run's results as text a screen reader reads in order.
import type { PlaygroundRun } from "../playground/host.js";

/** An element with its class and text, the one way this script builds markup: never from HTML strings. */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const SVG = "http://www.w3.org/2000/svg";

/** A small stroke icon, hidden from screen readers, which read the button's text. */
export function icon(path: string): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "playground-icon");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const shape = document.createElementNS(SVG, "path");
  shape.setAttribute("d", path);
  svg.append(shape);
  return svg;
}

/**
 * What a run reported, as a list a screen reader reads in order: every check says "held" or "failed" in words, then,
 * where `where` finds it, the line it sits on, as the recorded run labels it.
 */
export function renderRun(
  target: HTMLElement,
  run: PlaygroundRun,
  where: (message: string) => string | undefined = () => undefined,
): void {
  target.replaceChildren();
  const held = run.checks.filter((check) => check.ok).length;
  const failed = run.checks.length - held;
  const summary =
    run.status === "done"
      ? `Finished: ${held} ${held === 1 ? "check" : "checks"} held${failed ? `, ${failed} failed and caught` : ""}.`
      : run.status === "timeout"
        ? "Stopped: the example did not finish in time."
        : `Stopped with an error: ${run.error ?? "unknown"}`;
  target.append(element("p", `playground__status playground__status--${run.status}`, summary));
  if (run.checks.length > 0) {
    const list = element("ol", "playground__checks");
    for (const check of run.checks) {
      const item = element("li", check.ok ? "playground__check" : "playground__check playground__check--failed");
      item.append(element("span", "playground__verdict", check.ok ? "Held" : "Failed"), ` ${check.message}`);
      const line = where(check.message);
      if (line !== undefined) item.append(element("span", "playground__where", ` · ${line}`));
      list.append(item);
    }
    target.append(list);
  }
  if (run.logs.length > 0) {
    const details = element("details", "playground__logs");
    details.append(element("summary", undefined, `Console (${run.logs.length} lines)`));
    const pre = element("pre", "playground__log");
    pre.textContent = run.logs.map((log) => (log.level === "log" ? log.text : `${log.level}: ${log.text}`)).join("\n");
    details.append(pre);
    target.append(details);
  }
}
