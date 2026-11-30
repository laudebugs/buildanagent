// streamText returns at once; result.textStream yields the text as it arrives, result.stream
// yields typed parts (text-delta parts carry `text`, not `textDelta`), and the promised
// result.text resolves when the stream ends. Docs: ai-sdk-core/generating-text.mdx ("streamText")
import { streamText } from "ai";
import { check, scripted } from "./lib/check.ts";

{
  // #region text-stream
  const { model } = scripted(["Streams arrive in pieces."]);
  const result = streamText({ model, prompt: "Stream something." }); // book:note returns-at-once
  const chunks: string[] = [];
  for await (const chunk of result.textStream) chunks.push(chunk); // book:note deltas
  // #endregion
  // Script only: the local stand-in answers whole, in one chunk; a real provider streams several.
  check(chunks.length > 1, `textStream yields several chunks (${chunks.length})`, { script: true });
  const full = await result.text;
  check(full.length > 0 && chunks.join("") === full, "the chunks join to result.text, which holds an answer");
  check(full === "Streams arrive in pieces.", "result.text is the scripted answer", { script: true });
  check((await result.finishReason) === "stop", "result.finishReason resolves after the stream");
}
{
  const { model } = scripted(["Typed parts."]);
  // #region stream-parts
  const result = streamText({ model, prompt: "Stream something." });
  const types = new Set<string>();
  let text = "";
  for await (const part of result.stream) {
    types.add(part.type);
    if (part.type === "text-delta") text += part.text;
  }
  // #endregion
  check(
    ["start", "start-step", "text-delta", "finish-step", "finish"].every((t) => types.has(t)),
    "result.stream yields lifecycle and text-delta parts",
  );
  check(text.length > 0 && text === (await result.text), "text-delta parts carry the text in `text`");
  check(text === "Typed parts.", "text-delta parts carry the scripted text", { script: true });
}
{
  let ended = false;
  const { model } = scripted(["Done."]);
  const result = streamText({
    model,
    prompt: "x",
    onEnd: () => {
      ended = true;
    },
  });
  await result.consumeStream();
  check(ended, "onEnd fires once the stream is consumed");
}
