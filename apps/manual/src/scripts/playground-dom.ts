// The DOM helpers the playground's page scripts share (book plan BK25): elements built one by one, never from HTML
// strings; the panel's stroke icons; and a run's results as text a screen reader reads in order.
import type { ModelReport, PlaygroundCheck, PlaygroundRun } from "../playground/host.js";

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

/** "1 model call" or "n model calls". */
function modelCalls(count: number): string {
  return `${count} model ${count === 1 ? "call" : "calls"}`;
}

/**
 * The tool calls of a local run, with whether the harness took them as valid when it says: "no tool calls",
 * "1 tool call, valid" or "3 tool calls, 1 not valid".
 */
function toolCallsOf(model: ModelReport): string {
  const count = model.toolCalls;
  if (count === 0) return "no tool calls";
  const calls = `${count} tool ${count === 1 ? "call" : "calls"}`;
  const bad = model.badCalls;
  if (bad === undefined) return calls;
  if (bad === 0) return `${calls}, ${count === 1 ? "valid" : "all valid"}`;
  return `${calls}, ${count === 1 ? "not valid" : `${bad} not valid`}`;
}

/**
 * What the local model did in the loop: its model calls, its tool calls and what its last reply was, such as
 * "3 model calls, 2 tool calls, all valid, ending in an answer" or "5 model calls, 5 tool calls, ending on a tool
 * call". A run with `stopped` set gets no ending, since its last reply need not say how the loop went: the model
 * answered without calling a tool, or a reply was cut off or unreadable, even if a later one recovered. The report box
 * says why instead.
 */
function loopOf(model: ModelReport): string {
  const loop = `${modelCalls(model.calls)}, ${toolCallsOf(model)}`;
  if (model.stopped !== undefined) return loop;
  return `${loop}, ending ${model.answered ? "in an answer" : "on a tool call"}`;
}

/** The sentence for a finished run against a local model: what the model did, then how the checks went. */
function finishedLocally(model: ModelReport, counts: string): string {
  // A run that never asked the model has no loop to describe; renderModel() says why.
  if (model.calls === 0) return `Finished against ${model.label} on this device, in ${modelCalls(0)}: ${counts}.`;
  return `Finished against ${model.label} on this device: ${loopOf(model)}. ${counts}.`;
}

/**
 * What a run reported, as a list a screen reader reads in order: every check says "held", "failed" or "not held" in
 * words, or "script only" when a run against a local model skipped it, then, where `where` finds it, the line it sits
 * on, as the recorded run labels it. The summary says what a local model did in the loop, then counts skipped checks
 * apart from the judged ones. A check that `yours` says the reader wrote carries the words "your check", so a reader who
 * adds one can find it among the file's own.
 */
export function renderRun(
  target: HTMLElement,
  run: PlaygroundRun,
  where: (message: string) => string | undefined = () => undefined,
  yours: (message: string) => boolean = () => false,
): void {
  target.replaceChildren();
  const skipped = run.checks.filter((check) => check.skipped === true).length;
  const held = run.checks.filter((check) => check.ok && check.skipped !== true).length;
  const failed = run.checks.length - held - skipped;
  const model = run.model;
  const checks = `${held} ${held === 1 ? "check" : "checks"} held`;
  const scriptOnly = skipped ? `, ${skipped} script only` : "";
  const localCounts = `${checks}${failed ? `, ${failed} not held` : ""}${scriptOnly}`;
  const summary =
    run.status === "done"
      ? model === undefined
        ? `Finished: ${checks}${failed ? `, ${failed} failed and caught` : ""}.`
        : finishedLocally(model, localCounts)
      : model !== undefined && model.calls > 0 && run.status === "error"
        ? `The example stopped after ${modelCalls(model.calls)} to ${model.label}: ${run.error ?? "unknown"}. Its code expects the scripted model's exact replies, which a real model need not give.`
        : run.status === "timeout"
          ? "Stopped: the example did not finish in time."
          : `Stopped with an error: ${run.error ?? "unknown"}`;
  target.append(element("p", `playground__status playground__status--${run.status}`, summary));
  if (model !== undefined) renderModel(target, model);
  if (run.checks.length > 0) {
    const list = element("ol", "playground__checks");
    for (const check of run.checks) {
      const [verdict, modifier] = verdictOf(check, model !== undefined);
      const item = element("li", modifier ? `playground__check playground__check--${modifier}` : "playground__check");
      item.append(element("span", "playground__verdict", verdict), ` ${check.message}`);
      const line = where(check.message);
      if (line !== undefined) item.append(element("span", "playground__where", ` · ${line}`));
      if (yours(check.message)) item.append(element("span", "playground__yours", " · your check"));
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

/** A check's verdict in words, and the class modifier that colours it: a local run's failure "Not held". */
function verdictOf(check: PlaygroundCheck, local: boolean): readonly [string, string?] {
  if (check.skipped === true) return ["Script only", "skipped"];
  if (check.ok) return ["Held"];
  return [local ? "Not held" : "Failed", "failed"];
}

/**
 * What the local model did: its last answer, where it stopped when it stopped early, and which checks it was judged on.
 * A check written for the scripted model's exact exchange, which a real model is not meant to reproduce, is marked and
 * skipped; the rest are judged.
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
        "Checks written for the scripted model's exact replies are marked Script only and skipped; " +
          "the rest are judged.",
      ),
    );
  }
  target.append(box);
}
