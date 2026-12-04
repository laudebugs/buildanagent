// The types and the sample tool that the blog's bridge examples share. The types are the slice of the OpenAI chat API
// that the examples touch, so they run without a model; the tool is the weather tool of the book's tool-loop listing.

/** One function tool, as the OpenAI chat API lists it. */
export interface Tool {
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters: { readonly [key: string]: unknown };
  };
}

/** One message of a chat. */
export interface Message {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

/** What an engine's JSON mode takes: the schema the reply must match, as text. */
export interface ResponseFormat {
  readonly type: "json_object";
  readonly schema: string;
}

/** The request the examples send. */
export interface ChatRequest {
  /** The model's name, which a hosted client needs and a loaded engine does not. */
  readonly model?: string;
  readonly messages: readonly Message[];
  readonly response_format?: ResponseFormat;
}

/** The part of an engine's reply the examples read. */
export interface ChatReply {
  readonly choices: readonly { readonly message: { readonly content: string | null } }[];
}

/** The part of an engine, WebLLM's or a hosted client, that the examples call. */
export interface ChatEngine {
  readonly chat: { readonly completions: { create(request: ChatRequest): Promise<ChatReply> } };
}

export const weatherTool: Tool = {
  type: "function",
  function: {
    name: "weather",
    description: "Get the weather for a city",
    parameters: {
      type: "object",
      properties: { city: { type: "string" }, unit: { type: "string", enum: ["C", "F"] } },
      required: ["city"],
    },
  },
};
