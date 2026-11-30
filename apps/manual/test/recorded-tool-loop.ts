// Qwen3 1.7B's own output on our SDK's weather tool loop, as T81a recorded it
// (docs/research/book/tool-calling-spike-run/results.jsonl): the raw text the model wrote through the manual JSON
// bridge, first a tool call and then the answer. The local-model tests replay it over a stand-in engine.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const RESULTS = fileURLToPath(
  new URL("../../../docs/research/book/tool-calling-spike-run/results.jsonl", import.meta.url),
);
const QWEN_17 = "Qwen3-1.7B-q4f16_1-MLC";

/** Qwen3 1.7B's raw outputs on our SDK's weather tool loop, first run: a tool call, then the answer. */
export function recordedToolLoop(): { call: string; answer: string } {
  for (const line of readFileSync(RESULTS, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    const record = JSON.parse(line) as {
      cell: { bridge: string; model: string };
      listing: string;
      run: number;
      exchanges: { raw?: string }[];
    };
    if (
      record.cell.bridge === "manual" &&
      record.cell.model === QWEN_17 &&
      record.listing === "packages/sdk/examples/03-tool-loop.ts" &&
      record.run === 0
    ) {
      const [call, answer] = record.exchanges.map((exchange) => exchange.raw ?? "");
      if (call !== undefined && answer !== undefined) return { call, answer };
    }
  }
  throw new Error("no recorded run of the weather tool loop on Qwen3 1.7B");
}
