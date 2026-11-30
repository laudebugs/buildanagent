// The stroke icons the book's controls draw, as SVG path data on a 24-unit grid, so the replay's buttons, the header's
// Playground button and the playground panel draw the same shapes. Each control also shows its text label, and every
// icon is hidden from screen readers.
export const ICON_PATHS = {
  play: "M7 4l12 8-12 8z",
  pause: "M7 5v14M17 5v14",
  restart: "M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4",
  back: "M15 6l-6 6 6 6",
  next: "M9 6l6 6-6 6",
  close: "M6 6l12 12M18 6L6 18",
  /** Two chevrons pointing left: the panel grows toward the chapter, or comes back from its rail. */
  widen: "M15 6l-6 6 6 6M9 6l-6 6 6 6",
  /** Two chevrons pointing right: the panel folds away to its rail. */
  fold: "M9 6l6 6-6 6M15 6l6 6-6 6",
  /** A line that runs on, turns at the right edge and comes back under itself: long lines wrap. */
  wrap: "M4 6h16M4 12h13a3 3 0 0 1 0 6h-4M15 16l-2 2 2 2M4 18h5",
  /** A terminal window with a prompt: the example runs on the reader's own machine. */
  terminal: "M4 5h16v14H4zM7 9l3 3-3 3M12 15h5",
  /** Ragged lines straightened against one margin: the code is formatted. */
  format: "M4 6h16M8 10h12M8 14h12M4 18h16M4 10l2 2-2 2",
} as const;
