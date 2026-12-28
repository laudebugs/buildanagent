/**
 * What a session's log holds that may get a receipt: its turns, the calls of the host's own code and the reruns outside
 * the sandbox, on every branch. Each ends at one entry, and a `receipt_written` entry names that entry, so a unit whose
 * last entry no note names has no receipt yet.
 */
import type { SessionEntry } from "@buildanagent/protocol";
import { ESCALATION_TOOL } from "./escalation-log.js";
import type { OwnLog } from "./own-log.js";

/** A turn, a code call or a rerun, from its first entry to the last one that says something about it. */
export interface ReceiptUnit {
  readonly kind: "turn" | "code_call" | "escalation";
  /** The receipt's `turnId`. */
  readonly turnId: string;
  readonly firstEntryId: string;
  readonly lastEntryId: string;
  /** Whether a code call or a rerun has its result. A turn's state is read from its entries. */
  readonly hasResult: boolean;
  /** Whether a tool was called. A turn without a call never gets a receipt. */
  readonly hasCall: boolean;
}

/** Something that ends at one entry on each branch, because a person can go back and answer once more. */
interface Branching {
  readonly turnId: string;
  readonly firstEntryId: string;
  /** Whether receipts were on when it began. */
  readonly hasReceipts: boolean;
  /** Its last entry on each branch that this session wrote. */
  readonly ends: Map<string, Pick<ReceiptUnit, "hasResult" | "hasCall">>;
}

/** One turn of the log. */
export interface TurnInLog extends Branching {}

interface AsideCall extends Branching {
  readonly kind: "code_call" | "escalation";
}

/** The units of a log, and the turn each entry stands in. */
export interface LogUnits {
  /** The units that began while receipts were on, in the order they ended. */
  readonly units: readonly ReceiptUnit[];
  readonly turnOf: (entryId: string) => TurnInLog | undefined;
  /** Whether no receipt can hold an entry, because what it belongs to began before receipts were on. */
  readonly isLeftOut: (entryId: string) => boolean;
}

/** Something with an end on this branch so far. */
interface Reached<T extends Branching> {
  readonly item: T;
  /** The last entry so far that says something about it. */
  readonly lastEntryId: string;
}

/** Where an entry stands: what the entries before it on its branch say. */
interface Place {
  readonly hasReceipts: boolean;
  readonly turn?: Reached<TurnInLog> & { readonly hasCall: boolean };
  /** The code calls and reruns that have no result here yet, by call id. Their entries can stand between a turn's. */
  readonly openCalls: ReadonlyMap<string, Reached<AsideCall>>;
  /** The first entry of the message that this entry belongs to, when that is the input of a turn. */
  readonly input?: { readonly messageId: string; readonly firstEntryId: string };
  /** Whether what this entry belongs to began before receipts were on. */
  readonly isLeftOut: boolean;
}

const START: Place = { hasReceipts: false, openCalls: new Map(), isLeftOut: false };

const TURN_ENTRIES: ReadonlySet<SessionEntry["type"]> = new Set([
  "turn_start",
  "turn_end",
  "message_block",
  "message_end",
  "permission_decision",
  "approval_requested",
  "approval_resolved",
  "shadow_call",
  "tool_result",
]);

const isInput = (entry: SessionEntry): entry is Extract<SessionEntry, { type: "message_block" }> =>
  entry.type === "message_block" && entry.delivery === "input";

/** Whether an entry holds an input that the app's code gave a call. */
const isChangedInput = (entry: SessionEntry): entry is Extract<SessionEntry, { type: "receipt_data" }> =>
  entry.type === "receipt_data" && entry.about === "input";

/** Whether an entry says something about the turn it stands in. The next turn's input is written before that turn. */
const isAboutTurn = (entry: SessionEntry): boolean =>
  (TURN_ENTRIES.has(entry.type) && !isInput(entry)) || isChangedInput(entry);

const isToolCall = (entry: SessionEntry): boolean =>
  entry.type === "message_block" && entry.role === "assistant" && entry.block.type === "tool_call";

/** Reads a log entry by entry, each after the one it follows on its branch. */
class LogReading {
  readonly places = new Map<string, Place>();
  readonly turns = new Set<TurnInLog>();
  readonly asides = new Set<AsideCall>();
  readonly #callOfRequest = new Map<string, string>();

  read(entry: SessionEntry, isOwn: boolean): void {
    const before = this.places.get(entry.parentId ?? "") ?? START;
    this.places.set(entry.id, this.#placeAfter(before, entry, isOwn));
  }

  #placeAfter({ input, ...before }: Place, entry: SessionEntry, isOwn: boolean): Place {
    if (entry.type === "receipts_switched") return { ...before, hasReceipts: entry.on };
    if (isInput(entry)) {
      const { messageId } = entry;
      const firstEntryId = input?.messageId === messageId ? input.firstEntryId : entry.id;
      return { ...before, isLeftOut: false, input: { messageId, firstEntryId } };
    }
    return (
      this.#afterAsideEntry(before, entry, isOwn) ??
      this.#afterTurnEntry({ ...before, ...(input === undefined ? {} : { input }) }, entry, isOwn)
    );
  }

  /** The place after an entry of a code call or a rerun, or `undefined` for any other entry. */
  #afterAsideEntry(before: Place, entry: SessionEntry, isOwn: boolean): Place | undefined {
    const callId = this.#asideCallId(before, entry);
    if (callId === undefined) return undefined;
    const known = before.openCalls.get(callId);
    const item = known?.item ?? this.#newAside(callId, entry, before.hasReceipts);
    const hasResult = entry.type === "tool_result";
    if (known !== undefined) item.ends.delete(known.lastEntryId);
    if (isOwn) item.ends.set(entry.id, { hasResult, hasCall: true });
    const openCalls = new Map(before.openCalls);
    if (hasResult) openCalls.delete(callId);
    else openCalls.set(callId, { item, lastEntryId: entry.id });
    return { ...before, openCalls, isLeftOut: !item.hasReceipts };
  }

  /** The id of the code call or the rerun that an entry begins or is about. */
  #asideCallId({ openCalls }: Place, entry: SessionEntry): string | undefined {
    if (entry.type === "code_call") return entry.callId;
    let callId: string | undefined;
    if (entry.type === "approval_requested") {
      ({ callId } = entry.request);
      if (entry.request.tool !== ESCALATION_TOOL && !openCalls.has(callId)) return undefined;
      this.#callOfRequest.set(entry.request.id, callId);
      return callId;
    }
    if (entry.type === "approval_resolved") callId = this.#callOfRequest.get(entry.resolution.requestId);
    else if (isChangedInput(entry)) callId = entry.subjectId;
    else if ("callId" in entry) ({ callId } = entry);
    return callId !== undefined && openCalls.has(callId) ? callId : undefined;
  }

  #newAside(callId: string, entry: SessionEntry, hasReceipts: boolean): AsideCall {
    const kind = entry.type === "code_call" ? "code_call" : "escalation";
    const call: AsideCall = { kind, turnId: callId, firstEntryId: entry.id, hasReceipts, ends: new Map() };
    this.asides.add(call);
    return call;
  }

  #afterTurnEntry({ input, ...before }: Place, entry: SessionEntry, isOwn: boolean): Place {
    const { turn } = before;
    if (!isAboutTurn(entry)) return { ...before, isLeftOut: turn?.item.hasReceipts === false };
    if (entry.type === "turn_start" && entry.mode === "run") {
      const { hasReceipts } = before;
      const firstEntryId = input?.firstEntryId ?? entry.id;
      const item: TurnInLog = { turnId: entry.runId, firstEntryId, hasReceipts, ends: new Map() };
      this.turns.add(item);
      if (isOwn) item.ends.set(entry.id, { hasResult: true, hasCall: false });
      return { ...before, turn: { item, lastEntryId: entry.id, hasCall: false }, isLeftOut: !hasReceipts };
    }
    if (turn === undefined) return before;
    const { item } = turn;
    const hasCall = turn.hasCall || isToolCall(entry);
    item.ends.delete(turn.lastEntryId);
    if (isOwn) item.ends.set(entry.id, { hasResult: true, hasCall });
    return { ...before, turn: { item, lastEntryId: entry.id, hasCall }, isLeftOut: !item.hasReceipts };
  }
}

/** Finds the units of a session's log. */
export function unitsOf({ own, inherited }: OwnLog): LogUnits {
  const reading = new LogReading();
  for (const entry of inherited) reading.read(entry, false);
  for (const entry of own) reading.read(entry, true);
  const { places, turns, asides } = reading;
  const positions = new Map(own.map((entry, index) => [entry.id, index]));
  const unitsIn = ({ ends, turnId, firstEntryId, hasReceipts }: Branching, kind: ReceiptUnit["kind"]) =>
    hasReceipts ? [...ends].map(([lastEntryId, end]) => ({ kind, turnId, firstEntryId, lastEntryId, ...end })) : [];
  const units = [
    ...[...turns].flatMap((turn) => unitsIn(turn, "turn")),
    ...[...asides].flatMap((call) => unitsIn(call, call.kind)),
  ];
  const positionOf = ({ lastEntryId }: ReceiptUnit) => positions.get(lastEntryId) as number;
  return {
    units: units.sort((a, b) => positionOf(a) - positionOf(b)),
    turnOf: (entryId) => places.get(entryId)?.turn?.item,
    isLeftOut: (entryId) => places.get(entryId)?.isLeftOut === true,
  };
}
