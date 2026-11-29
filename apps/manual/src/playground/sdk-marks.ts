// How the playground's SDK tabs name and draw each SDK (book plan BK25, src/scripts/playground.ts): a short name that
// fits beside a logo, and a mark. The marks are plain strokes on a 24-unit grid that the book draws itself, never an
// SDK's own logo, for the reason the model picker gives for its monograms: no vendor's terms clearly allow its mark. A
// harness this table does not know gets the generic mark and its own name.

/** One SDK's tab: the name shown beside the mark, and the mark as SVG path data. */
export interface SdkMark {
  readonly short: string;
  readonly path: string;
}

/** The mark of an SDK this table does not know: a terminal prompt in a frame. */
const GENERIC_MARK = "M3 5h18v14H3zM7.5 10l3 2-3 2M13 14.5h3.5";

const MARKS: Readonly<Record<string, SdkMark>> = {
  "packages/sdk": { short: "Our SDK", path: GENERIC_MARK },
  "verify/vercel-ai-sdk": { short: "AI SDK", path: "M12 4l9 16H3z" },
  "verify/openai-agents-sdk": {
    short: "OpenAI",
    path: "M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9zM12 9.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2z",
  },
  "verify/google-adk": {
    short: "Google ADK",
    path: "M12 3c.6 4.8 4.2 8.4 9 9-4.8.6-8.4 4.2-9 9-.6-4.8-4.2-8.4-9-9 4.8-.6 8.4-4.2 9-9z",
  },
  "verify/langchain": {
    short: "LangChain",
    path: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  },
  "verify/pi": { short: "Pi", path: "M5 7.5h14M9 7.5v10M15 7.5v7.5c0 1.8 1 2.7 3 2.5" },
  "verify/claude-agent-sdk": {
    short: "Claude",
    path: "M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4",
  },
  "verify/cloudflare-agents": {
    short: "Cloudflare",
    path: "M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.4 4.3 4.3 0 0 0 7 18z",
  },
  "verify/copilot-sdk": {
    short: "Copilot",
    path: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8.5 12v1.5M15.5 12v1.5",
  },
};

/** The tab's short name and mark for `harness`, or `fallbackName` and the generic mark when the harness is unknown. */
export function sdkMark(harness: string, fallbackName: string): SdkMark {
  return MARKS[harness] ?? { short: fallbackName, path: GENERIC_MARK };
}

/** The mark of the Node.js runtime on a Node-only tab's strip: a hexagon around an N. It is ours, not Node's logo. */
export const NODE_MARK = "M12 2.5l8.5 4.9v9.2L12 21.5l-8.5-4.9V7.4zM9 15.5v-7l6 7v-7";
