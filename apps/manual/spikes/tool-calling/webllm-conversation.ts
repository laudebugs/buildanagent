// A copy of how WebLLM 0.2.89 turns a chat request into prompt text, for the native bridge's offline test. WebLLM does
// not run a model's Jinja chat template: it wraps each message with the `conv_template` of the build's
// mlc-chat-config.json. The functions that do it are not exported, and the engine that calls them needs a GPU, so this
// file ports the text-only path line for line from node_modules/@mlc-ai/web-llm/lib/index.js (0.2.89):
//
//   getConversationFromChatCompletionRequest   lines 10988-11030: system message, then every message but the last
//   Conversation.appendMessage                 lines 10822-10835: a role the template lacks throws
//   preparePrefillInput                        lines 19266-19272: the last message is appended as user or tool
//   forwardPrefill                             lines 12464-12487: `enable_thinking: false` appends an empty think block
//   Conversation.getSystemPrompt               lines 10507-10514
//   Conversation.getPromptArrayInternal        lines 10517-10633, the branch without images
//
// The prompt is built whole on every request: the spike's engine calls `resetChat()` before each one, so WebLLM never
// takes `getPromptArrayLastRound()`'s path. No build here has an artifact manifest, so it never takes the artifact
// path either. `getInputData()` (lines 13966-14040) then tokenizes each piece of the array on its own and
// concatenates the ids after `system_prefix_token_ids`; scripts/native-tokens-check.mjs checks that step.
//
// WebLLM inserts each text with `String.prototype.replace` and a string replacement, so a `$&` or `$'` in a message is
// expanded as a replacement pattern. The copy keeps that on purpose: the bridge has to escape `$` itself. It also
// keeps the `{function_string}` removal, which deletes that text from a user or assistant message.
//
// The copy drops `message.name`. WebLLM writes a message's `name`, when it has one, as the role header in place of
// the conv_template's role (appendMessage, line 10833). The omission is harmless while EngineMessage has no `name`,
// so no request the bridge builds can carry one.
import type { EngineMessage } from "../../src/playground/local-model/types.js";

/** The fields of an mlc-chat-config.json `conv_template` that the text path reads. */
export interface ConvTemplate {
  readonly system_template: string;
  readonly system_message: string;
  readonly render_empty_system_message?: boolean;
  readonly system_prefix_token_ids?: readonly number[] | null;
  readonly add_role_after_system_message?: boolean;
  readonly roles: Readonly<Record<string, string>>;
  readonly role_templates?: Readonly<Record<string, string>>;
  readonly seps: readonly string[];
  readonly role_content_sep?: string;
  readonly role_empty_sep?: string;
}

type Role = "user" | "assistant" | "tool";

const PLACEHOLDERS: Readonly<Record<Role | "system" | "function", string>> = {
  system: "{system_message}",
  user: "{user_message}",
  assistant: "{assistant_message}",
  tool: "{tool_message}",
  function: "{function_string}",
};

// The block forwardPrefill() writes after the reply header when thinking is off.
const EMPTY_THINKING_BLOCK = "<think>\n\n</think>\n\n";

/** One entry of WebLLM's `Conversation.messages`: the role, its header text and the content (none for a header). */
type Turn = readonly [Role, string, string | undefined];

/** The `separator`, or ": " when the template leaves it out, as WebLLM writes the test. */
const separatorOf = (separator: string | undefined) => (separator || separator === "" ? separator : ": ");

/**
 * The prompt pieces WebLLM 0.2.89 builds for `messages`, in order. Joined, they are the prompt text; WebLLM tokenizes
 * each piece separately. `enableThinking: false` is the request's `extra_body.enable_thinking`.
 */
export function webllmPromptArray(
  template: ConvTemplate,
  messages: readonly EngineMessage[],
  options: { readonly enableThinking?: boolean } = {},
): string[] {
  const last = messages.at(-1);
  if (last === undefined || (last.role !== "user" && last.role !== "tool")) {
    throw new Error("The last message should be from the `user` or `tool`.");
  }
  const turns: Turn[] = [];
  const append = (role: Role, content: string) => {
    if (!(role in template.roles)) throw new Error(`Role is not supported: ${role}`);
    turns.push([role, template.roles[role] as string, content]);
  };
  let overrideSystem: string | undefined;
  messages.slice(0, -1).forEach((message, index) => {
    if (message.role === "system") {
      if (index !== 0) throw new Error("System prompt should always be the first message in `messages`.");
      overrideSystem = message.content;
    } else {
      append(message.role, message.content);
    }
  });
  append(last.role, last.content);
  const emptyThinking = options.enableThinking === false;
  if (!("assistant" in template.roles)) throw new Error("Role is not supported: assistant");
  turns.push(["assistant", template.roles.assistant as string, emptyThinking ? EMPTY_THINKING_BLOCK : undefined]);
  return promptPieces(template, systemPromptOf(template, overrideSystem), turns, emptyThinking);
}

/** `Conversation.getSystemPrompt()`. */
function systemPromptOf(template: ConvTemplate, override: string | undefined): string {
  const message = override ?? template.system_message;
  if (message === "" && template.render_empty_system_message === false) return "";
  return template.system_template.replace(PLACEHOLDERS.system, message);
}

/** `Conversation.getPromptArrayInternal(true, 0)` for text messages. */
function promptPieces(template: ConvTemplate, system: string, turns: readonly Turn[], emptyThinking: boolean) {
  if (template.seps.length === 0) throw new Error("Need seps to work");
  const pieces = system !== "" ? [system] : [];
  turns.forEach(([role, header, content], index) => {
    const isLast = index === turns.length - 1;
    if (content === undefined) {
      if (!isLast) throw new Error("Only the last message may be a reply header.");
      pieces.push(header + separatorOf(template.role_empty_sep));
      return;
    }
    if (emptyThinking && isLast) {
      pieces.push(header + separatorOf(template.role_content_sep) + content);
      return;
    }
    const roleTemplate = template.role_templates?.[role];
    // use_function_calling is false for every request WebLLM builds, so the function placeholder is only removed.
    const filled = roleTemplate?.replace(PLACEHOLDERS[role], content).replace(PLACEHOLDERS.function, "");
    const text = filled ?? content;
    const prefix =
      template.add_role_after_system_message === false && system !== "" && index === 0
        ? ""
        : header + separatorOf(template.role_content_sep);
    pieces.push(prefix + text + (template.seps[index % template.seps.length] as string));
  });
  return pieces;
}
