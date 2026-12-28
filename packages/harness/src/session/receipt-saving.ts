/**
 * What a session's log keeps so that another process can write the receipt too: what the checks saw and said, before
 * the session waits for a person, and an input that the app's code changed, before the tool runs. The known secrets are
 * blanked out first. When they can't be read, nothing of it is written, and this process alone still knows it.
 */
import type { Origin, SessionEntry } from "@buildanagent/protocol";
import { canonicalInputHash } from "@buildanagent/sdk";
import { scrubValue, secretForms } from "../credentials/scrub.js";
import type { Harness } from "../harness.js";
import { jsonCopyOf } from "../permissions/decision-notes.js";
import type { RegisteredTool, ToolWrapper } from "../tools/types.js";
import { callsIn } from "./receipt-calls.js";
import { type AppendData, appendReceiptData } from "./receipt-data.js";
import { ReceiptHost } from "./receipt-host.js";
import { type DecisionMemory, type ReceiptState, receiptStateOf, rememberEntry } from "./receipt-memory.js";
import { scrubbedMemory, turnsOf } from "./receipts.js";
import type { Session } from "./session.js";

/** Writes to the log in one go: no entry of another writer comes between those that `work` appends. */
export type WriteInOneGo = <T>(
  work: (append: (origin: Origin, body: Parameters<AppendData>[0]) => Promise<SessionEntry>) => Promise<T>,
) => Promise<T>;

function scrubbedDecision({ reason, checked }: DecisionMemory, patterns: readonly string[]): DecisionMemory {
  const memory = {
    ...(reason === undefined ? {} : { reason }),
    ...(checked === undefined ? {} : { checked }),
  };
  return scrubbedMemory(memory, patterns) as DecisionMemory;
}

/**
 * Writes what this process alone knows about a session's decisions, so that the receipt shows it after a restart too.
 * It rejects only when the log can't be written.
 */
export async function saveDecisions(state: ReceiptState, host: ReceiptHost, append: AppendData): Promise<void> {
  const unsaved = [...state.notes].flatMap(([entryId, { decision, mustOutlastWait }]) =>
    decision !== undefined && mustOutlastWait === true ? [{ entryId, decision }] : [],
  );
  if (unsaved.length === 0) return;
  let patterns: readonly string[];
  try {
    patterns = secretForms(await host.secrets());
  } catch (error) {
    host.report({ error });
    return;
  }
  for (const { entryId, decision } of unsaved) {
    const json = JSON.stringify(scrubbedDecision(decision, patterns));
    await appendReceiptData(append, { about: "checks", subjectId: entryId, json });
    state.notes.delete(entryId);
  }
}

/** Saves what the receipts of one turn, or of one code call, need. */
export class ReceiptSaver {
  readonly #session: Session;
  readonly #host: ReceiptHost;
  readonly #write: WriteInOneGo;
  /** The hashes of the inputs that the log shows for each call id. A message can use an id twice. */
  readonly #shown = new Map<string, Promise<string | undefined>[]>();

  constructor(session: Session, host: ReceiptHost, write: WriteInOneGo) {
    this.#session = session;
    this.#host = host;
    this.#write = write;
  }

  /** Notes the inputs that the log shows for the calls of a new message, or for one call. */
  noteShown(calls: readonly { readonly callId: string; readonly input: unknown }[]): void {
    for (const { callId } of calls) this.#shown.delete(callId);
    for (const { callId, input } of calls) {
      const hash = canonicalInputHash(input).catch(() => undefined);
      this.#shown.set(callId, [...(this.#shown.get(callId) ?? []), hash]);
    }
  }

  /** Notes the inputs that the log shows for the calls of a turn that goes on. */
  async noteShownIn(path: readonly SessionEntry[]): Promise<void> {
    const open = (await callsIn(turnsOf(path).at(-1)?.entries ?? [], "model")).filter(({ result }) => !result);
    this.noteShown(
      open.map(({ callId, input, changedInput, events }) => {
        const asked = events.findLast((event) => event.type === "approval_requested");
        return { callId, input: changedInput?.json === "" ? undefined : (asked?.input ?? input) };
      }),
    );
  }

  /** Saves the input that a call is about to get, unless the log shows it already. */
  async saveInput(callId: string, input: unknown): Promise<void> {
    const copy = jsonCopyOf(input);
    const hash = await canonicalInputHash(copy);
    const shown = await Promise.all(this.#shown.get(callId) ?? []);
    if (shown.includes(hash)) return;
    const json = await this.#scrubbedJson(copy);
    const entryId = await this.#write((append) =>
      appendReceiptData((body) => append("harness", body), { about: "input", subjectId: callId, json }),
    );
    if (json === "") rememberEntry(this.#session, entryId, { input: copy });
    this.#shown.set(callId, [Promise.resolve(hash)]);
  }

  /** `value` as JSON without the known secrets, or an empty text when they can't be read. */
  async #scrubbedJson(value: unknown): Promise<string> {
    try {
      return JSON.stringify(scrubValue(value, secretForms(await this.#host.secrets())));
    } catch (error) {
      this.#host.report({ error });
      return "";
    }
  }

  /** Saves what the session's checks saw and said. Call it before the session waits for a person. */
  saveDecisions(): Promise<void> {
    return this.#write((append) =>
      saveDecisions(receiptStateOf(this.#session), this.#host, (body) => append("harness", body)),
    );
  }
}

/** The saver of a turn or a code call, or `undefined` for a harness without receipts. */
export function receiptSaverFor<H>(
  session: Session,
  { receipts }: Pick<Harness<H>, "receipts">,
  signal: AbortSignal | undefined,
  write: WriteInOneGo,
): ReceiptSaver | undefined {
  return receipts === undefined ? undefined : new ReceiptSaver(session, new ReceiptHost(receipts, signal), write);
}

/** `wrap` with the input of each call saved right before its tool gets it, whatever `wrap` made of it. */
export function savingInputs<H>(
  wrap: ToolWrapper<H> | undefined,
  saver: ReceiptSaver | undefined,
): ToolWrapper<H> | undefined {
  if (saver === undefined) return wrap;
  const savingFirst = (tool: RegisteredTool): RegisteredTool => ({
    ...tool,
    definition: {
      ...tool.definition,
      async execute(input, ctx) {
        await saver.saveInput(ctx.callId, input);
        return tool.definition.execute(input, ctx);
      },
    },
  });
  return (tool, hostContext) => {
    const saving = savingFirst(tool);
    return wrap === undefined ? saving.definition : wrap(saving, hostContext);
  };
}
