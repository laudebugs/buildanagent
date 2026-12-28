/**
 * What a session's log holds that may get a receipt: its turns, the calls of the host's own code and the reruns outside
 * the sandbox, on every branch. Each ends at one entry, and a `receipt_written` entry names that entry, so a unit whose
 * last entry no note names has no receipt yet.
 */
import type { SessionEntry } from "@buildanagent/protocol";
import { ESCALATION_TOOL } from "./escalation-log.js";
import type { OwnLog } from "./own-log.js";

/** A turn, a code call or a rerun, up to the last entry that says something about it. */
export interface ReceiptUnit {
  readonly kind: "turn" | "code_call" | "escalation";
  /** The receipt's `turnId`. */
  readonly turnId: string;
  readonly lastEntryId: string;
  /** Whether a code call or a rerun has its result. A turn's state is read from its entries. */
  readonly hasResult: boolean;
}

/** One turn of the log. After a checkout it can end more than once, on different branches. */
export interface TurnInLog {
  readonly turnId: string;
  /** Whether receipts were on when the turn began. */
  readonly hasReceipts: boolean;
  /** The last entry of the turn on each branch that this session wrote. */
  readonly lastEntryIds: Set<string>;
}

/** The units of a log, and the turn each entry stands in. */
export interface LogUnits {
  /** The units that began while receipts were on, in the order they ended. */
  readonly units: readonly ReceiptUnit[];
  readonly turnOf: (entryId: string) => TurnInLog | undefined;
}

/** Where an entry stands: what the entries before it on its branch say. */
interface Place {
  readonly hasReceipts: boolean;
  readonly turn?: TurnInLog;
  /** The last entry so far that says something about the turn. */
  readonly lastEntryId?: string;
}

interface AsideCall {
  readonly kind: "code_call" | "escalation";
  readonly turnId: string;
  readonly hasReceipts: boolean;
  lastEntryId: string;
  hasResult: boolean;
}

/** The calls that no turn made. Their entries can stand between those of a turn. */
class AsideCalls {
  readonly #calls = new Map<string, AsideCall>();
  readonly #callOfRequest = new Map<string, AsideCall>();

  #begun(entry: SessionEntry, hasReceipts: boolean): AsideCall | undefined {
    const begin = (kind: AsideCall["kind"], turnId: string): AsideCall => {
      const call = this.#calls.get(turnId) ?? { kind, turnId, hasReceipts, lastEntryId: entry.id, hasResult: false };
      this.#calls.set(turnId, call);
      return call;
    };
    if (entry.type === "code_call") return begin("code_call", entry.callId);
    if (entry.type !== "approval_requested") return undefined;
    const { callId, id, tool } = entry.request;
    const call = tool === ESCALATION_TOOL ? begin("escalation", callId) : this.#calls.get(callId);
    if (call !== undefined) this.#callOfRequest.set(id, call);
    return call;
  }

  #known(entry: SessionEntry): AsideCall | undefined {
    if (entry.type === "approval_resolved") return this.#callOfRequest.get(entry.resolution.requestId);
    return "callId" in entry ? this.#calls.get(entry.callId) : undefined;
  }

  /** Takes an entry that belongs to such a call, and says whether it did. */
  take(entry: SessionEntry, hasReceipts: boolean): boolean {
    const call = this.#begun(entry, hasReceipts) ?? this.#known(entry);
    if (call === undefined) return false;
    if (call.hasResult) return true;
    call.lastEntryId = entry.id;
    call.hasResult = entry.type === "tool_result";
    return true;
  }

  all(): AsideCall[] {
    return [...this.#calls.values()];
  }
}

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

/** Whether an entry says something about the turn it stands in. The next turn's input is written before that turn. */
const isAboutTurn = (entry: SessionEntry): boolean =>
  TURN_ENTRIES.has(entry.type) && !(entry.type === "message_block" && entry.delivery === "input");

function placeAfter(before: Place, entry: SessionEntry, isOwn: boolean, asides: AsideCalls): Place {
  if (entry.type === "receipts_switched") return { ...before, hasReceipts: entry.on };
  if (asides.take(entry, before.hasReceipts) || !isAboutTurn(entry)) return before;
  const begins = entry.type === "turn_start" && entry.mode === "run";
  const turn = begins
    ? { turnId: entry.runId, hasReceipts: before.hasReceipts, lastEntryIds: new Set<string>() }
    : before.turn;
  if (turn === undefined) return before;
  if (!begins && before.lastEntryId !== undefined) turn.lastEntryIds.delete(before.lastEntryId);
  if (isOwn) turn.lastEntryIds.add(entry.id);
  return { hasReceipts: before.hasReceipts, turn, lastEntryId: entry.id };
}

/** Finds the units of a session's log. */
export function unitsOf({ own, inherited }: OwnLog): LogUnits {
  const places = new Map<string, Place>();
  const turns = new Set<TurnInLog>();
  const asides = new AsideCalls();
  const read = (entry: SessionEntry, isOwn: boolean) => {
    const before = places.get(entry.parentId ?? "") ?? { hasReceipts: false };
    const place = placeAfter(before, entry, isOwn, asides);
    places.set(entry.id, place);
    if (place.turn !== undefined) turns.add(place.turn);
  };
  for (const entry of inherited) read(entry, false);
  for (const entry of own) read(entry, true);

  const positions = new Map(own.map((entry, index) => [entry.id, index]));
  const turnUnits = [...turns].flatMap(({ turnId, hasReceipts, lastEntryIds }) =>
    hasReceipts
      ? [...lastEntryIds].map((lastEntryId) => ({ kind: "turn" as const, turnId, lastEntryId, hasResult: true }))
      : [],
  );
  const asideUnits = asides.all().filter((call) => call.hasReceipts && positions.has(call.lastEntryId));
  const positionOf = ({ lastEntryId }: ReceiptUnit) => positions.get(lastEntryId) as number;
  return {
    units: [...turnUnits, ...asideUnits].sort((a, b) => positionOf(a) - positionOf(b)),
    turnOf: (entryId) => places.get(entryId)?.turn,
  };
}
