/**
 * Gives every tool call of a run an id of its own. Some providers and local servers give two calls of one message the
 * same id, count from zero again in each message, or send no id. Events, gates, approvals, logs and effect keys all go
 * by the id, so a second call with a known one could be taken for the first. The loop asks here when a call's block
 * ends, before it emits that block. After that, only the warning's `givenCallId` and `raw` events show the id that the
 * model gave.
 */
import type { AssistantMessage, ContentBlock, Message } from "@buildanagent/gateway";
import type { CallIdChangeReason } from "./events.js";

type ToolCallBlock = Extract<ContentBlock, { type: "tool_call" }>;

/** A call whose id was replaced. */
export interface CallIdChange {
  readonly tool: string;
  readonly givenCallId: string;
  readonly callId: string;
  readonly reason: CallIdChangeReason;
}

// Nine letters and digits is the one form every provider accepts: Mistral takes nothing else, and OpenAI's and
// Anthropic's rules allow it.
const ID_LENGTH = 9;
const ID_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;

/** A nine-character id made from `text`: a 64-bit FNV-1a hash over UTF-16 code units, so the same text gives the same id. */
function shortHash(text: string): string {
  let hash = FNV_OFFSET;
  for (let index = 0; index < text.length; index += 1) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(index))) * FNV_PRIME);
  }
  let id = "";
  for (let n = 0; n < ID_LENGTH; n += 1) {
    id += ID_CHARS[Number(hash % 62n)];
    hash /= 62n;
  }
  return id;
}

/** The ids that `messages` use, for a call or for its result, whose call a shortened transcript may have lost. */
function idsIn(messages: readonly Message[]): string[] {
  return messages.flatMap((message) => {
    if (message.role === "tool") return [message.callId];
    return message.content.flatMap((block) => (block.type === "tool_call" ? [block.callId] : []));
  });
}

const isMissing = (id: string): boolean => id.trim() === "";

/** The calls of one response. Each call's id is settled once, when its block ends or when the final message holds it. */
export class ResponseCallIds {
  readonly #before: ReadonlySet<string>;
  /** Every id that a call of this response came with or got. */
  readonly #inMessage = new Set<string>();
  readonly #streamed = new Map<number, { readonly given: string; readonly id: string }>();
  readonly #onChange: (change: CallIdChange) => void;

  /** `before` holds the ids used before this response. `onChange` hears of each call whose id is replaced. */
  constructor(before: ReadonlySet<string>, onChange: (change: CallIdChange) => void) {
    this.#before = before;
    this.#onChange = onChange;
  }

  /** Settles the id of the call in the block that ended at `index` of the stream, and returns the block with it. */
  settleBlock(index: number, block: ContentBlock): ContentBlock {
    if (block.type !== "tool_call") return block;
    const id = this.#settle(block);
    this.#streamed.set(index, { given: block.callId, id });
    return withId(block, id);
  }

  /** Gives each call of the final message the id its block got, settles the others, and returns the message. */
  settleMessage(message: AssistantMessage): AssistantMessage {
    // Blocks with the same given id are claimed in the order of their stream indexes, which is the message's order too.
    // A block's place in the message can differ from its index: a failed reply also holds blocks that never ended.
    const unclaimed = [...this.#streamed].sort(([a], [b]) => a - b).map(([, call]) => call);
    const content = message.content.map((block) => {
      if (block.type !== "tool_call") return block;
      const match = unclaimed.findIndex(({ given }) => given === block.callId);
      const streamed = unclaimed[match];
      if (streamed === undefined) return withId(block, this.#settle(block));
      unclaimed.splice(match, 1);
      return withId(block, streamed.id);
    });
    return content.every((block, index) => block === message.content[index]) ? message : { ...message, content };
  }

  #settle({ callId: given, name: tool }: ToolCallBlock): string {
    const reason = this.#reasonToReplace(given);
    const id = reason === undefined ? given : this.#newId(given);
    this.#inMessage.add(given).add(id);
    if (reason !== undefined) this.#onChange({ tool, givenCallId: given, callId: id, reason });
    return id;
  }

  #reasonToReplace(given: string): CallIdChangeReason | undefined {
    if (isMissing(given)) return "missing";
    if (this.#inMessage.has(given)) return "same_message";
    return this.#before.has(given) ? "earlier_message" : undefined;
  }

  #newId(given: string): string {
    // The first use of an id keeps it, so a replacement counts from the second.
    for (let use = 2; ; use += 1) {
      const id = shortHash(`${given}\n${use}`);
      if (!this.#before.has(id) && !this.#inMessage.has(id)) return id;
    }
  }
}

const withId = (block: ToolCallBlock, callId: string): ToolCallBlock =>
  callId === block.callId ? block : { ...block, callId };

const MAX_QUOTED_LENGTH = 80;

/** What the model wrote, as one short line for a log: quoted, cut, and with every control character escaped. */
function quoted(text: string): string {
  const start = JSON.stringify(text.slice(0, MAX_QUOTED_LENGTH)).replace(
    /[\u007f-\u009f\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  return text.length > MAX_QUOTED_LENGTH ? `${start}…` : start;
}

const WHY: Readonly<Record<CallIdChangeReason, string>> = {
  same_message: "another call of the same message has it",
  earlier_message: "an earlier message used it; further ones like it in this run aren't reported",
  missing: "it is empty; further ones like it in this run aren't reported",
};

/** The call ids of one run, and what the app hears of the ones that were replaced. */
export class CallIds {
  readonly #used: readonly string[];
  readonly #warn: (change: CallIdChange, detail: string) => void;
  readonly #told = new Set<CallIdChangeReason>();

  /** `used` holds the ids that the app knows of and the transcript may lack. */
  constructor(used: readonly string[], warn: (change: CallIdChange, detail: string) => void) {
    this.#used = used;
    this.#warn = warn;
  }

  /** The ids of the response that follows `messages`. */
  after(messages: readonly Message[]): ResponseCallIds {
    return new ResponseCallIds(new Set([...this.#used, ...idsIn(messages)]), (change) => this.#report(change));
  }

  #report(change: CallIdChange): void {
    const { tool, givenCallId, callId, reason } = change;
    // A server that counts from zero in every message would otherwise warn at almost every step.
    if (reason !== "same_message" && this.#told.has(reason)) return;
    this.#told.add(reason);
    const [name, given] = [quoted(tool), quoted(givenCallId)];
    this.#warn(change, `the id ${given} of a call to ${name} was replaced with "${callId}", because ${WHY[reason]}`);
  }
}
