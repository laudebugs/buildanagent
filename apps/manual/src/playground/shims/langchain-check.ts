// The playground's stand-in for verify/langchain/examples/lib/check.ts, which the playground's bundler puts in its
// place. It keeps the three exports the examples import, check(), kind() and text(), and leaves out what only a Node
// run needs: the live mode and the transcript recorder. The examples build their own model with langchain's
// fakeModel(), a chat model object createAgent() accepts, so the scripted model enters through LangChain's own seam.
// kind() and text() are copies of the Node module's, which test/playground.test.ts keeps the same.
import type { BaseMessage } from "@langchain/core/messages";

export { check } from "./frame-check.js";

/** A message's type ("human", "ai", "tool", "system"). */
export const kind = (m?: BaseMessage) => m?.getType();

/** A message's text, whether its content is a string or content blocks. */
export const text = (m?: BaseMessage) =>
  !m ? "" : typeof m.content === "string" ? m.content : m.content.map((b) => ("text" in b ? b.text : "")).join("");
