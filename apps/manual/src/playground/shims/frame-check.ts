// The check() every playground stand-in exports, in place of its harness's lib/check.ts one. It behaves as the Node
// one does: a check that fails throws, and some examples rely on it; packages/sdk's 12-weak-check.ts catches the throw
// to show that a strong check rejects an empty answer. Every check is reported to the frame first, a failed one too,
// so the reader sees a failure that the example caught. A failure that nothing catches ends the run with an error, as
// it ends the Node process. test/playground.test.ts checks that check() is each harness's own, apart from the line
// that reports to the frame. A check marked `{ script: true }` is judged here like any other, because this check() runs
// only against the scripted model; local-frame.ts skips it in a run against a local model.

/** What the playground's frame offers the stand-ins; absent outside the frame, where they only log. */
interface PlaygroundSink {
  /** `skipped` is true for a check marked script-only that a run against a local model did not judge. */
  check(ok: boolean, message: string, skipped?: boolean): void;
}

declare global {
  // The frame script (public/playground/frame.js) defines it before the example's bundle loads.
  var __manualPlayground: PlaygroundSink | undefined;
}

export function check(cond: unknown, msg: string, _mark?: { script: boolean }): asserts cond {
  globalThis.__manualPlayground?.check(Boolean(cond), msg);
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  console.log(`ok - ${msg}`);
}
