import { ICON_PATHS } from "./icons.js";
import { escapeHtml } from "./listing-html.js";
import type { ReplayEvent } from "./types.js";

// The replay of a recorded run as HTML strings, which the Replay and StepControls components and a chapter's
// `::listing{… replay}` all render, so a replay reads the same in the gallery and in a chapter.

// Each control's icon, drawn in the text colour and hidden from screen readers, which read the label beside it (the
// owner asked for icons on the replay's buttons, 2026-11-28). Play holds two icons; components.css shows the pause
// icon while the button is pressed.
const iconSvg = (path: string, className = "control__icon", filled = false) =>
  `<svg class="${className}" width="14" height="14" viewBox="0 0 24 24" fill="${filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
const ICONS = {
  restart: iconSvg(ICON_PATHS.restart),
  back: iconSvg(ICON_PATHS.back),
  play: iconSvg(ICON_PATHS.play, "control__icon control__icon--play", true),
  pause: iconSvg(ICON_PATHS.pause, "control__icon control__icon--pause"),
  next: iconSvg(ICON_PATHS.next),
};

/**
 * Back, next and the step count for a stepper or a replay, plus restart and play for a replay. The controls render
 * hidden and src/scripts/steps.ts shows them, so a page without JavaScript shows no dead buttons.
 */
export function stepControlsHtml(label: string, replay: boolean): string {
  const control = (action: string, text: string, iconHtml: string, extra = "") =>
    `<button type="button" class="control" data-step-action="${action}"${extra}>${iconHtml}<span>${text}</span></button>`;
  return [
    `<div class="controls" role="group" aria-label="${escapeHtml(label)}" data-step-controls hidden>`,
    replay ? control("restart", "Restart", ICONS.restart) : "",
    control("back", "Back", ICONS.back),
    replay ? control("play", "Play", ICONS.play + ICONS.pause, ' aria-pressed="false"') : "",
    control("next", "Next", ICONS.next),
    '<span class="controls__status label" data-step-status aria-live="polite"></span>',
    "</div>",
  ].join("");
}

export interface ReplayOptions {
  readonly id: string;
  readonly title: string;
  /** Where the run comes from, such as the transcript's path. */
  readonly source: string;
  readonly events: readonly ReplayEvent[];
  /** The id of the listing whose lines the replay highlights as it steps, when it has one. */
  readonly listing?: string;
  /** The accessible name of the controls; "Replay of <title>" unless given. */
  readonly controlsLabel?: string;
  /** The file lines the listing shows. With them, each event says where it came from, or that the listing lacks it. */
  readonly listingLines?: ReadonlySet<number>;
}

/**
 * Where an event came from, as the replay says it beside a listing: the listed line it highlights, a line the
 * listing leaves out, or no line at all. Shown with or without JavaScript, so a step that highlights nothing says why.
 */
export function eventWhere(line: number | undefined, listingLines: ReadonlySet<number>): string {
  if (line === undefined) return "no source line";
  return listingLines.has(line) ? `line ${line}` : `line ${line}, outside this listing`;
}

/**
 * A path, escaped, that wraps only after a slash: each name and its slash is one inline block, so the line breaks
 * between names, never at a hyphen inside one, unless a single name is wider than the panel.
 */
function breakAtSlashes(path: string): string {
  return path
    .split(/(?<=\/)/)
    .map((part) => `<span class="replay__segment">${escapeHtml(part)}</span>`)
    .join("");
}

/**
 * What an answer reported about itself: the model id and the token counts, each on a line of its own under the
 * answer's text. They are part of the event, so they show with it, with or without JavaScript.
 */
function answerHtml(event: ReplayEvent): string {
  const modelId =
    event.modelId === undefined ? "" : `<span class="replay__answer">Model id: ${escapeHtml(event.modelId)}</span>`;
  const usage =
    event.usage === undefined ? "" : `<span class="replay__answer">Usage: ${escapeHtml(event.usage)}</span>`;
  return modelId + usage;
}

/**
 * A recorded run as a panel. Without JavaScript every event shows in order, as a numbered list; src/scripts/steps.ts
 * reveals them one by one with back, next, restart and play, and highlights the listing line an event names.
 */
export function replayHtml(options: ReplayOptions): string {
  const { id, title, source, events, listing, controlsLabel, listingLines } = options;
  const items = events
    .map((event, index) => {
      // Only a line the listing shows is one the script can highlight.
      const shown = event.line !== undefined && (listingLines === undefined || listingLines.has(event.line));
      const line = shown ? ` data-line="${event.line}"` : "";
      const where =
        listingLines === undefined
          ? ""
          : `<span class="replay__where">${escapeHtml(eventWhere(event.line, listingLines))}</span>`;
      return (
        `<li class="replay__event" data-kind="${event.kind}" data-step="${index}"${line}>` +
        `<span class="replay__role">${escapeHtml(event.role)}</span>` +
        `<p class="replay__body">${escapeHtml(event.body)}${answerHtml(event)}${where}</p></li>`
      );
    })
    .join("");
  const titleId = `${id}-title`;
  const listingAttribute = listing === undefined ? "" : ` data-listing="${escapeHtml(listing)}"`;
  return (
    `<section class="replay panel" id="${escapeHtml(id)}" aria-labelledby="${escapeHtml(titleId)}" ` +
    `data-steps="cumulative" data-step-unit="Event"${listingAttribute}>` +
    `<header class="replay__header">` +
    `<span class="label panel__label" id="${escapeHtml(titleId)}">${escapeHtml(title)}</span>` +
    `<span class="label panel__label replay__source">${breakAtSlashes(source)}</span></header>` +
    // The events scroll inside the panel once they outgrow it, so the list takes keyboard focus and has a name.
    `<div class="replay__scroll" tabindex="0" role="group" aria-label="${escapeHtml(`Events of ${title}`)}" ` +
    `data-step-scroll><ol class="replay__events">${items}</ol></div>` +
    stepControlsHtml(controlsLabel ?? `Replay of ${title}`, true) +
    "</section>"
  );
}
