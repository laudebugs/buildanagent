// Long-term memory on Think: a writable block and a full-text search block, kept in the agent's own SQLite.
// A scripted model writes a fact to each block through the set_context tool. Think recorded the system prompt on the
// first turn, so later turns open with the same text, also after the Durable Object is evicted: the written fact is in
// the database and in the conversation, but not in the prompt. Clearing the messages makes Think render the blocks
// again, so the new conversation's prompt holds the fact, and the model finds the note through search_context. A
// second agent name has its own database and sees neither. Without Think, `ContextBlocks` records no prompt: each
// rendering holds the latest write, so the BareBlocks agent keeps its first one. FTS5 ran in local workerd with
// `tokenize='porter unicode61'`, so a query with other word forms still matches. Context is experimental as of
// December 2026.
// Docs: agents/docs/think/context.md ("Declare blocks", "What the model is sent", "What changed").
import type { LanguageModelV4CallOptions } from "@ai-sdk/provider";
import { Think, type TurnConfig } from "@cloudflare/think";
import { Agent, getAgentByName } from "agents";
import { AgentContextProvider, AgentSearchProvider, ContextBlocks, type ContextConfig } from "agents/context";
import { generateText, isStepCount } from "ai";
import { check, type Harness, rpc, scripted, type Turn } from "./lib/check.ts";

type Env = { Notebook: DurableObjectNamespace<Notebook>; BareBlocks: DurableObjectNamespace<BareBlocks> };

/** Text of every system message in a request. */
const systemText = (request: LanguageModelV4CallOptions) =>
  request.prompt.flatMap((message) => (message.role === "system" ? [message.content] : [])).join("\n");

export class Notebook extends Think<Env> {
  private script = scripted([]);
  private turnsOnThisInstance = 0;

  override getModel() {
    return this.script.model;
  }

  // #region context-blocks
  override configureContext(): ContextConfig[] {
    return [
      // No provider: a writable block in the agent's SQLite, which the model changes through set_context.
      { label: "memory", description: "Facts about the user", maxTokens: 500 }, // book:note recorded
      // A searchable block, which the model fills with set_context and queries with search_context.
      { label: "notes", description: "Notes to search later", provider: new AgentSearchProvider(this) },
    ];
  }

  /** Think also offers its workspace tools. This agent needs only the two that its blocks supply. */
  override beforeTurn(): TurnConfig {
    return { activeTools: ["set_context", "search_context"] }; // book:note tools
  }
  // #endregion context-blocks

  /** One turn of the conversation, with a model that plays `turns`. */
  async ask(question: string, turns: Turn[]) {
    this.script = scripted(turns);
    this.turnsOnThisInstance += 1;
    const { status } = await this.runTurn({ input: question });
    const requests = this.script.requests;
    const [firstRequest] = requests;
    // The last request repeats the history, then holds this turn's tool results.
    const lastRequest = requests.at(-1) ?? firstRequest;
    const toolOutputs: string[] = [];
    for (const message of lastRequest.prompt.slice(firstRequest.prompt.length)) {
      if (message.role !== "tool") continue;
      for (const part of message.content) {
        if (part.type === "tool-result" && part.output.type === "text") toolOutputs.push(part.output.value);
      }
    }
    return {
      status,
      system: systemText(firstRequest),
      messagesJson: JSON.stringify(firstRequest.prompt.filter((m) => m.role !== "system")),
      offered: (firstRequest.tools ?? []).map((t) => t.name).sort(),
      toolOutputs,
      turnsOnThisInstance: this.turnsOnThisInstance,
    };
  }

  /** The rows the blocks keep in this agent's own database, read without the blocks. */
  rows() {
    const tables = this.sql<{
      name: string;
      sql: string;
    }>`SELECT name, sql FROM sqlite_master WHERE name LIKE 'cf_agents_%'`;
    const blocks = tables.some((t) => t.name === "cf_agents_context_blocks")
      ? this.sql<{ label: string; content: string }>`SELECT label, content FROM cf_agents_context_blocks`
      : [];
    const notes = tables.some((t) => t.name === "cf_agents_search_fts")
      ? this.sql<{ label: string; key: string }>`SELECT label, key FROM cf_agents_search_fts`
      : [];
    return { blocks, notes, fts5: tables.find((t) => t.name === "cf_agents_search_fts")?.sql ?? "" };
  }
}

/** The same kind of block without Think: nothing records the prompt, so the agent keeps its first rendering itself. */
export class BareBlocks extends Agent<Env> {
  private context = new ContextBlocks([
    { label: "memory", description: "Facts about the user", provider: new AgentContextProvider(this) },
  ]);
  private keptPrompt: string | undefined;

  async systemPrompt() {
    this.keptPrompt ??= await this.context.renderSystemPrompt();
    return this.keptPrompt;
  }

  /** One turn with a model that plays `turns`: the system prompt it was sent, and the blocks rendered afresh after it. */
  async ask(question: string, turns: Turn[]) {
    const { model, requests } = scripted(turns);
    await generateText({
      model,
      instructions: await this.systemPrompt(),
      tools: await this.context.tools(),
      stopWhen: isStepCount(5),
      prompt: question,
    });
    return { system: systemText(requests[0]), freshRendering: await this.context.renderSystemPrompt() };
  }
}

const FACT = "Ada prefers metric units";
const NOTE = "The staging deploy runs on Thursdays after the freeze review";

// #region scripts
/** First turn: write one fact to each block. Nothing is read back yet. */
const teach: Turn[] = [
  {
    tools: [
      { name: "set_context", input: { label: "memory", content: FACT } },
      { name: "set_context", input: { label: "notes", content: NOTE, metadata: { title: "Deploy day" } } },
    ],
  },
  "Saved both.",
];
/** New conversation: search the notes with other word forms than the note holds, then answer. */
const recall: Turn[] = [
  { tools: [{ name: "search_context", input: { label: "notes", query: "deploying thursday" } }] },
  "Done.",
];
// #endregion scripts

const QUESTION = "When does staging deploy, and what does Ada prefer?";

export async function test(env: Env, h: Harness) {
  const notebook = async (name: string) => rpc<Notebook>(await getAgentByName(env.Notebook, name));

  const desk = await notebook("desk");
  const taught = await desk.ask("Remember that Ada prefers metric units, and when staging deploys.", teach);
  check(taught.status === "completed", `the first turn completed (${taught.status})`);
  check(taught.offered.join() === "search_context,set_context", "the model is offered only the two context tools");
  check(
    taught.toolOutputs[0]?.startsWith("Written to memory."),
    `the writable block took the write: ${taught.toolOutputs[0]}`,
  );
  check(
    taught.toolOutputs[1] === 'Indexed "deploy-day" in notes.',
    `the search block indexed the note: ${taught.toolOutputs[1]}`,
  );
  const stored = await desk.rows();
  const memoryRow = stored.blocks.find((block) => block.label === "memory");
  check(memoryRow?.content === FACT, "the fact is a row in cf_agents_context_blocks");
  check(
    /fts5/i.test(stored.fts5) && stored.notes.length === 1,
    "the note is a row of an FTS5 table, which workerd ran",
  );

  const nextTurn = await desk.ask("Did you save it?", ["Yes."]);
  check(
    taught.system.includes("MEMORY (Facts about the user)") && !taught.system.includes(FACT),
    "the first prompt was rendered before the write, so it lacks the fact",
  );
  check(nextTurn.system === taught.system, "the next turn opens with exactly the same prompt");
  check(nextTurn.messagesJson.includes(FACT), "the model still sees the fact, in the conversation's set_context call");

  // #region clear-and-recall
  await h.evict("Notebook", "desk");
  const restartedDesk = await notebook("desk");
  const sameConversation = await restartedDesk.ask("Still there?", ["Yes."]);

  await restartedDesk.clearMessages();
  const newConversation = await restartedDesk.ask(QUESTION, recall);
  // #endregion clear-and-recall
  check(sameConversation.turnsOnThisInstance === 1, "the eviction started a new instance");
  check(sameConversation.system === taught.system, "after eviction the same conversation keeps its recorded prompt");
  check(sameConversation.messagesJson.includes(FACT), "and its messages, with the write in them");

  check(newConversation.system.includes(FACT), "after the messages are cleared, the rebuilt prompt holds the fact");
  check(newConversation.system.includes("1 entries indexed."), "and the search block's count of entries");
  check(!newConversation.messagesJson.includes(FACT), "the new conversation's messages don't hold the fact");
  check(
    newConversation.toolOutputs.join() === `[deploy-day]\n${NOTE}`,
    "the search found the note, though the query used other word forms",
  );

  const other = await notebook("other");
  const asked = await other.ask(QUESTION, recall);
  check(
    asked.system.includes("MEMORY (Facts about the user)") &&
      asked.system.includes("NOTES (Notes to search later)") &&
      !asked.system.includes(FACT) &&
      !asked.system.includes("entries indexed"),
    "a second agent name sees both block headers and neither block's content",
  );
  check(asked.toolOutputs.join() === "No results found.", "and the same query finds nothing there");
  const otherRows = await other.rows();
  check(otherRows.blocks.length === 0 && otherRows.notes.length === 0, "its database holds no block row and no note");

  const bare = rpc<BareBlocks>(await getAgentByName(env.BareBlocks, "desk"));
  const bareTaught = await bare.ask("Remember that Ada prefers metric units.", [
    { tools: [{ name: "set_context", input: { label: "memory", content: FACT } }] },
    "Saved.",
  ]);
  const bareNextTurn = await bare.ask("Did you save it?", ["Yes."]);
  check(
    !bareTaught.system.includes(FACT) && bareTaught.freshRendering.includes(FACT),
    "without Think, a fresh rendering holds the model's write at once",
  );
  check(
    bareTaught.system.includes("MEMORY (Facts about the user)") && bareNextTurn.system === bareTaught.system,
    "so the agent keeps its first rendering, and the next turn opens with the same prompt",
  );
}
