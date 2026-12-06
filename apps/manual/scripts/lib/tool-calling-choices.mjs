// The models the native bridge speaks to and the choice each bridge makes by default, shared by the runner
// (tool-calling-spike.mjs) and its summary (tool-calling-summary.mjs), which the runner imports, so neither imports the
// other for them.

/**
 * The models the native bridge speaks to, with their tool-call family: the ones whose official chat templates
 * test/native-formats.test.ts renders and compares with the bridge's prompt, at the revisions in
 * spikes/tool-calling/native-formats/pins.json. The runner runs under plain Node and cannot import native-cases.ts's
 * NATIVE_MODELS, so test/native-formats.test.ts checks that NATIVE_FAMILIES and NATIVE_MODELS agree.
 */
export const NATIVE_FAMILIES = {
  "qwen3.5-2b": "qwen3.5",
  "minicpm5-2b": "minicpm5",
  "smollm3-3b": "smollm3",
  "0.6b": "qwen3",
};

/**
 * The choice each native family's reply is held to when --choice names none, as native-bridge.ts's nativeChoice() gives
 * it; test/native-formats.test.ts checks that the two agree.
 */
export const NATIVE_CHOICES = { "qwen3.5": "lazy", minicpm5: "lazy", qwen3: "forced", smollm3: "forced" };

/** The choice a bridge holds a model's reply to by default: the manual bridge forces it, the native one by family. */
export function defaultChoice(bridge, size) {
  return bridge === "native" ? NATIVE_CHOICES[NATIVE_FAMILIES[size]] : "forced";
}
