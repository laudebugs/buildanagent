// The DOM helpers the playground's page scripts share (book plan BK25): elements built one by one, never from HTML
// strings; the panel's stroke icons; and a run's results as text a screen reader reads in order.
import type { ModelReport, PlaygroundRun } from "../playground/host.js";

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

/** A small stroke icon, hidden from screen readers, which read the button's text; `extraClass` sizes it apart. */
export function icon(path: string, extraClass?: string): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", extraClass ? `playground-icon ${extraClass}` : "playground-icon");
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
 * Closes a popover list when the reader leaves its picker: a press outside `root`, or focus moving out of it by Tab.
 * Neither takes focus from where the reader went. The playground's listing and model pickers share it.
 */
export function closeWhenLeft(root: HTMLElement, isOpen: () => boolean, close: () => void): void {
  document.addEventListener("pointerdown", (event) => {
    if (isOpen() && event.target instanceof Node && !root.contains(event.target)) close();
  });
  root.addEventListener("focusout", (event) => {
    const next = event.relatedTarget;
    if (isOpen() && next instanceof Node && !root.contains(next)) close();
  });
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
  const model = run.model;
  const checks = `${held} ${held === 1 ? "check" : "checks"} held`;
  const summary =
    run.status === "done"
      ? model === undefined
        ? `Finished: ${checks}${failed ? `, ${failed} failed and caught` : ""}.`
        : `Finished against ${model.label} on this device, in ${model.calls} model ${model.calls === 1 ? "call" : "calls"}: ${checks}${failed ? `, ${failed} not held` : ""}.`
      : model !== undefined && model.calls > 0 && run.status === "error"
        ? `The example stopped after ${model.calls} model ${model.calls === 1 ? "call" : "calls"} to ${model.label}: ${run.error ?? "unknown"}. Its code expects the scripted model's exact replies, which a real model need not give.`
        : run.status === "timeout"
          ? "Stopped: the example did not finish in time."
          : `Stopped with an error: ${run.error ?? "unknown"}`;
  target.append(element("p", `playground__status playground__status--${run.status}`, summary));
  if (model !== undefined) renderModel(target, model);
  if (run.checks.length > 0) {
    const list = element("ol", "playground__checks");
    for (const check of run.checks) {
      const item = element("li", check.ok ? "playground__check" : "playground__check playground__check--failed");
      const verdict = check.ok ? "Held" : model === undefined ? "Failed" : "Not held";
      item.append(element("span", "playground__verdict", verdict), ` ${check.message}`);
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

/**
 * What the local model did: its last answer, where it stopped when it stopped early, and why the checks may not hold.
 * The checks were written for the scripted model's exact exchange, which a real model is not meant to reproduce.
 */
function renderModel(target: HTMLElement, model: ModelReport): void {
  const box = element("div", "playground__model-report");
  if (model.calls === 0) {
    box.append(
      element(
        "p",
        undefined,
        `The example never asked ${model.label}: it builds its own scripted model, which answered instead.`,
      ),
    );
  }
  if (model.lastAnswer !== undefined) {
    const answer = element("p", "playground__answer");
    answer.append(element("span", "playground__label", "The model's last answer: "), model.lastAnswer);
    box.append(answer);
  }
  if (model.stopped !== undefined) {
    box.append(element("p", "playground__status--error", `The model stopped mid-loop: ${model.stopped}.`));
  }
  if (model.error !== undefined) {
    box.append(element("p", "playground__status--error", `A model call failed: ${model.error}`));
  }
  if (model.calls > 0) {
    box.append(
      element(
        "p",
        "playground__note",
        "The checks below were written for the scripted model's exact replies, so a real model may not hold all of them.",
      ),
    );
  }
  target.append(box);
}
