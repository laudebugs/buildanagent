/**
 * What a session's log keeps so that another process can write the receipt too: what this process alone knows about the
 * calls, before the session waits for a person or when a receipt can't be written, and an input that the app's code
 * changed, before the tool runs. The known secrets are blanked out first. When they can't be read, no text is written,
 * and this process alone still knows it.
 */
import { scrubValue } from "@buildanagent/agent-safety/secrets";
import type { Origin, SessionEntry } from "@buildanagent/protocol";
import { canonicalInputHash } from "@buildanagent/sdk";
import type { Harness } from "../harness.js";
import { jsonCopyOf } from "../permissions/decision-notes.js";
import type { RegisteredTool, ToolWrapper } from "../tools/types.js";
import { callsIn } from "./receipt-calls.js";
import { type AppendData, appendReceiptData } from "./receipt-data.js";
import { ReceiptHost } from "./receipt-host.js";
import {
  type DecisionMemory,
  type ReceiptState,
  receiptStateOf,
  rememberEntry,
  type SavedNote,
} from "./receipt-memory.js";
import { scrubbedMemory, turnsOf } from "./receipts.js";
import type { Session } from "./session.js";

/** Writes to the log in one go: no entry of another writer comes between those that `work` appends. */
export type WriteInOneGo = <T>(
  work: (append: (origin: Origin, body: Parameters<AppendData>[0]) => Promise<SessionEntry>) => Promise<T>,
) => Promise<T>;

function scrubbedDecision({ reason, checked }: DecisionMemory, secrets: readonly string[]): DecisionMemory {
  const memory = {
    ...(reason === undefined ? {} : { reason }),
    ...(checked === undefined ? {} : { checked }),
  };
  return scrubbedMemory(memory, secrets) as DecisionMemory;
}

/**
 * Writes what this process alone knows about a session's entries, so that the receipt shows it after a restart too.
 * `readSecrets` reports a failure itself and then gives `undefined`. It rejects only when the log can't be written.
 */
export async function saveNotes(
  state: ReceiptState,
  readSecrets: () => Promise<readonly string[] | undefined>,
  append: AppendData,
): Promise<void> {
  const save = async (entryId: string, note: SavedNote) => {
    await appendReceiptData(append, { about: "checks", subjectId: entryId, json: JSON.stringify(note) });
    state.notes.delete(entryId);
  };
  const unsaved = [...state.notes].filter(([, note]) => note.mustOutlastProcess === true);
  const decisions: [entryId: string, decision: DecisionMemory][] = [];
  for (const [entryId, { decision, ran }] of unsaved) {
    if (decision !== undefined) decisions.push([entryId, decision]);
    // It holds no text of the app, so it needs no secrets.
    else await save(entryId, ran === undefined ? {} : { ran });
  }
  const secrets = decisions.length === 0 ? undefined : await readSecrets();
  if (secrets === undefined) return;
  for (const [entryId, decision] of decisions) await save(entryId, scrubbedDecision(decision, secrets));
}

/**
 * A text that is the same for two inputs only when they are the same: the hash that a receipt uses, or the JSON of an
 * input that it can't be made of, such as one with half a character. JSON never looks like a hash.
 */
const fingerprintOf = (input: unknown): Promise<string> =>
  canonicalInputHash(input).catch(() => JSON.stringify(jsonCopyOf(input)));

/** How far a call has come on its way to its tool. */
interface Start {
  /** Aborted once the tool may no longer start: by a stop, or because the log couldn't be written. */
  readonly signal: AbortSignal;
  wasTried: boolean;
  hasStarted: boolean;
}

/** Saves what the receipts of one turn, or of one code call, need. */
export class ReceiptSaver {
  readonly #session: Session;
  readonly #host: ReceiptHost;
  readonly #write: WriteInOneGo;
  /** The fingerprints of the inputs that the log shows for each call id. A message can use an id twice. */
  readonly #shown = new Map<string, Promise<string>[]>();
  readonly #starts = new Map<string, Start>();

  constructor(session: Session, host: ReceiptHost, write: WriteInOneGo) {
    this.#session = session;
    this.#host = host;
    this.#write = write;
  }

  /** Notes the inputs that the log shows for the calls of a new message, or for one call. */
  noteShown(calls: readonly { readonly callId: string; readonly input: unknown }[]): void {
    for (const { callId } of calls) this.#shown.delete(callId);
    for (const { callId, input } of calls) {
      this.#shown.set(callId, [...(this.#shown.get(callId) ?? []), fingerprintOf(input)]);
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

  /**
   * Saves the input that a call is about to get, unless the log shows it already. Once `signal` is aborted, it writes
   * nothing: the call won't run, and the log may hold the turn's end by then.
   */
  async saveInput(callId: string, input: unknown, signal?: AbortSignal): Promise<void> {
    const copy = jsonCopyOf(input);
    const fingerprint = await fingerprintOf(copy);
    const shown = await Promise.all(this.#shown.get(callId) ?? []);
    if (shown.includes(fingerprint)) return;
    const json = await this.#scrubbedJson(copy);
    const entryId = await this.#write(async (append) => {
      if (signal?.aborted) return undefined;
      return appendReceiptData((body) => append("harness", body), { about: "input", subjectId: callId, json });
    });
    if (entryId === undefined) return;
    if (json === "") rememberEntry(this.#session, entryId, { input: copy });
    this.#shown.set(callId, [Promise.resolve(fingerprint)]);
  }

  /** Keeps the call's tool from starting once `signal` is aborted. A code call does without it. */
  watchStart(callId: string, signal: AbortSignal): void {
    this.#starts.set(callId, { signal, wasTried: false, hasStarted: false });
  }

  /** Whether `wrap` asked for the watched call's tool, and the abort came before the tool started. It never starts then. */
  wasKeptBack(callId: string): boolean {
    const start = this.#starts.get(callId);
    return start?.wasTried === true && !start.hasStarted && start.signal.aborted;
  }

  /** Saves the input that `wrap` made for a call, and then starts the tool. A `wrap` may do so several times. */
  async saveThenStart<T>(callId: string, input: unknown, start: () => Promise<T>): Promise<T> {
    const watched = this.#starts.get(callId);
    if (watched !== undefined) watched.wasTried = true;
    await this.saveInput(callId, input, watched?.signal);
    watched?.signal.throwIfAborted();
    if (watched !== undefined) watched.hasStarted = true;
    return start();
  }

  /** `value` as JSON without the known secrets, or an empty text when they can't be read. */
  async #scrubbedJson(value: unknown): Promise<string> {
    const secrets = await this.#readSecrets();
    return secrets === undefined ? "" : JSON.stringify(scrubValue(value, secrets));
  }

  /** The known secrets, or `undefined` when they can't be read, which the app then hears. */
  async #readSecrets(): Promise<readonly string[] | undefined> {
    try {
      return await this.#host.secrets();
    } catch (error) {
      this.#host.report({ error });
      return undefined;
    }
  }

  /** Saves what this process alone knows about the session's calls. Call it before the session waits for a person. */
  saveNotes(): Promise<void> {
    return this.#write((append) =>
      saveNotes(
        receiptStateOf(this.#session),
        () => this.#readSecrets(),
        (body) => append("harness", body),
      ),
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
      execute: (input, ctx) => saver.saveThenStart(ctx.callId, input, async () => tool.definition.execute(input, ctx)),
    },
  });
  return (tool, hostContext) => {
    const saving = savingFirst(tool);
    return wrap === undefined ? saving.definition : wrap(saving, hostContext);
  };
}
