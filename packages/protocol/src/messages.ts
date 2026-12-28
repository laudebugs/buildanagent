/**
 * The harness protocol's messages: the client's commands, the server's requests and notifications, and the results that
 * answer them. Every message is JSON-RPC 2.0 and carries `"jsonrpc": "2.0"`. These types are the contract, and
 * `schema/protocol.schema.json` is generated from a mirror of them for clients in other languages.
 */
import type { ContentBlock, ModelContent } from "@buildanagent/gateway";
import type { AgentEvent, CanonicalApprovalCard, Resolution, SignedPendingRequest } from "@buildanagent/sdk";
import type { SessionEntry, TurnEndEntry } from "./entries.js";

/** A request id: a number or a string. A response carries the id of the request it answers. */
export type Id = number | string;

/** Who a client says it is, in `initialize`. */
export interface ClientInfo {
  name: string;
  version: string;
}

/** What a client sends. A command with an `id` gets one response, and `$/cancelRequest` has none. */
export type ClientCommand =
  | {
      jsonrpc: "2.0";
      id: Id;
      method: "initialize";
      params: { clientInfo: ClientInfo; capabilities: string[] };
    }
  | { jsonrpc: "2.0"; id: Id; method: "session/create"; params: { session?: string; cwd: string } }
  | {
      jsonrpc: "2.0";
      id: Id;
      method: "session/open";
      params: {
        session?: string;
        cwd: string;
        /**
         * Replays the session's entries from this sequence number on, as `entry_appended` events, before any live event.
         * A client that last saw `seq` N sends N + 1. A value past the log's end is refused with `InvalidParams`.
         */
        fromSeq?: number;
      };
    }
  | { jsonrpc: "2.0"; id: Id; method: "session/list"; params: { cursor?: string } }
  | {
      jsonrpc: "2.0";
      id: Id;
      method: "turn/start";
      params: { session: string; input: ContentBlock[] };
      /** A trace context, `traceparent` style, so the turn's spans join the client's trace. */
      trace?: string;
    }
  | {
      jsonrpc: "2.0";
      id: Id;
      method: "turn/steer" | "turn/followUp";
      params: { session: string; input: ContentBlock[] };
    }
  | { jsonrpc: "2.0"; id: Id; method: "turn/interrupt"; params: { session: string; reason?: string } }
  | { jsonrpc: "2.0"; id: Id; method: "approval/list"; params: { session: string } }
  /**
   * Unlocks a case that a person denied too many times in a row, as a `denial_lockout` event names it. The server takes
   * the owner from what the host said about the connection, so the command has no field for one. A connection that is
   * no owner's gets the error `UnlockRefused`, and an unlock sent while the session runs a turn gets `SessionLocked`.
   */
  | { jsonrpc: "2.0"; id: Id; method: "approval/unlock"; params: { session: string; caseId: string } }
  /** Experimental: a client opts in by listing the method name in its `initialize` capabilities, or the server answers `NotOptedIn`. */
  | {
      jsonrpc: "2.0";
      id: Id;
      method: "session/checkout" | "session/fork";
      params: { session: string; entryId: string };
    }
  /**
   * Withdraws one of the client's own requests by id. A cancelled `turn/start` aborts its turn, which still ends with
   * `turn/settled`; any other request may still be answered as usual.
   */
  | { jsonrpc: "2.0"; method: "$/cancelRequest"; params: { id: Id } };

/** The server's answer to `initialize`. */
export interface InitializeResult {
  serverInfo: { name: string; version: string; sdkVersion: string; specVersion: "v1" };
  /** The SDK's capabilities that a session has too, plus the harness's own. */
  capabilities: string[];
  /** The methods a client must opt into, by listing each method name in the `capabilities` of its `initialize`. */
  experimental: string[];
  /**
   * The requests still waiting for an answer, re-armed for a client that joins. `card` is the one its request signs.
   */
  pending: { session: string; request: SignedPendingRequest; card?: CanonicalApprovalCard }[];
}

/** The answer to a turn command: the server took it, or why it did not. */
export type Disposition = { accepted: true; turn: string } | { accepted: false; reason: "busy" | "locked" | "invalid" };

/** The answer to `session/create` and `session/open`. `head` is the entry the session's HEAD points at, or `null` for a new one. */
export interface SessionOpened {
  session: string;
  head: string | null;
}

/** One session in `session/list`. */
export interface SessionListItem {
  session: string;
  startedAt: string;
  lastEntryAt: string;
  entryCount: number;
}

/** The answer to `session/list`. A `nextCursor` means more sessions follow. */
export interface SessionList {
  sessions: SessionListItem[];
  nextCursor?: string;
}

/** The answer to `turn/interrupt`: whether a turn was running to interrupt. */
export interface InterruptResult {
  interrupted: boolean;
}

/** The answer to `approval/list`. */
export interface ApprovalList {
  pending: SignedPendingRequest[];
  /** The approval card of each request that has one, by request id. Left out when none has. */
  pendingCards?: Record<string, CanonicalApprovalCard>;
}

/** The answer to `approval/unlock`: the case now unlocked. The server then asks again about the requests that wait. */
export interface UnlockResult {
  unlocked: string;
}

/** The answer to `session/checkout` and `session/fork`: the session now in use and its HEAD. */
export interface BranchResult {
  session: string;
  head: string;
}

/** The result of each client method, by method name. */
export interface ClientResultMap {
  initialize: InitializeResult;
  "session/create": SessionOpened;
  "session/open": SessionOpened;
  "session/list": SessionList;
  "turn/start": Disposition;
  "turn/steer": Disposition;
  "turn/followUp": Disposition;
  "turn/interrupt": InterruptResult;
  "approval/list": ApprovalList;
  "approval/unlock": UnlockResult;
  "session/checkout": BranchResult;
  "session/fork": BranchResult;
}

/**
 * What a server request's client answer holds, by method name. An answer to an approval may hold several resolutions,
 * one for each of several identical calls, when the person answered them all at once: the same tool, input, decision,
 * reason and `by`. The server then counts them as one answer. It withdraws its requests about the other calls.
 */
export interface ServerResultMap {
  "approval/request": { resolutions: Resolution[] };
  "clarification/request": { resolutions: Resolution[] };
  /** Exactly one resolution, with the report `finished` or `cancelled` and an optional `by`. */
  "handoff/request": { resolutions: Resolution[] };
  "tool/call": { content: ModelContent[]; isError: boolean };
}

/** A JSON-RPC error object. `code` is one of `ErrorCodes` or a code an extension defines. */
export interface RpcError {
  code: number;
  message: string;
  data?: unknown;
}

/** A response: the result of one request, or an error. An error to a message whose id could not be read has id `null`. */
export type ResponseMessage<Result> =
  | { jsonrpc: "2.0"; id: Id; result: Result }
  | { jsonrpc: "2.0"; id: Id | null; error: RpcError };

/** What the server asks the client for. The client answers with a response carrying the same id. */
export type ServerRequest =
  | {
      jsonrpc: "2.0";
      id: string;
      method: "approval/request";
      /** Show the person `card`, the facts the request signs, when the harness builds one for the call. */
      params: { session: string; request: SignedPendingRequest; card?: CanonicalApprovalCard; group?: string[] };
    }
  | {
      jsonrpc: "2.0";
      id: string;
      method: "clarification/request";
      params: { session: string; request: SignedPendingRequest };
    }
  | {
      jsonrpc: "2.0";
      id: string;
      method: "handoff/request";
      /** `request.handoff` holds the site, what is in the way and, if there is one, the address to open. */
      params: { session: string; request: SignedPendingRequest };
    }
  | {
      jsonrpc: "2.0";
      id: string;
      method: "tool/call";
      params: { session: string; callId: string; tool: string; input: unknown };
    };

/** How a turn ended, in `turn/settled`. */
export interface TurnResultSummary {
  stopReason: TurnEndEntry["stopReason"];
  steps: number;
  /** The turn's cost in US dollars, or `null` when a price is unknown. */
  costUsd: number | null;
  error?: { kind: string; message: string };
}

/** What the harness adds to the SDK's events. */
export type HarnessEvent =
  | { type: "entry_appended"; entry: SessionEntry }
  | { type: "budget_warning"; spentUsd: number; capUsd: number }
  | { type: "context_fill"; tokens: number; budget: number }
  | { type: "completion_check"; entry: SessionEntry }
  /**
   * The server dropped `count` events of this session because the client was not taking them fast enough. The
   * notification's `seq` is the last dropped event's. Live events go on after the marker. A client recovers the dropped
   * entries with `session/open` and a `fromSeq` one past the last `seq` it received before the marker, and drops by
   * `seq` any entry it then gets twice.
   */
  | { type: "events_dropped"; count: number }
  /**
   * The server refused this connection's answer to the signed request `requestId`, and wrote nothing. It goes only to
   * the connection that answered. `error.code` says why: `IdentityMismatch` for an answer whose `by` names a user other
   * than the one the connection is bound to, and `InvalidParams` for a `by` of `policy`, which the harness keeps for
   * its own refusals. The request still waits, and the server asks the connection again.
   */
  | { type: "answer_refused"; requestId: string; error: RpcError }
  /**
   * A tool is locked, because a person denied it too many times in a row, so the server did not apply the answers to
   * `requestIds`. Those requests still wait. An owner unlocks `caseId` with `approval/unlock`.
   */
  | { type: "denial_lockout"; caseId: string; requestIds: string[] };

/**
 * What the server sends without being asked. `event` carries a sequence number, and every turn ends with `turn/settled`.
 * `$/cancelRequest` withdraws a server request the client has not answered: the server ignores any answer that arrives after the withdrawal.
 */
export type ServerNotification =
  | { jsonrpc: "2.0"; method: "event"; params: { session: string; seq: number; event: AgentEvent | HarnessEvent } }
  | { jsonrpc: "2.0"; method: "turn/settled"; params: { session: string; turn: string; result: TurnResultSummary } }
  | { jsonrpc: "2.0"; method: "$/cancelRequest"; params: { id: Id } };

/** Everything a client sends: commands, and answers to the server's requests. */
export type ClientMessage = ClientCommand | ResponseMessage<ServerResultMap[keyof ServerResultMap]>;

/** Everything a server sends: answers to commands, requests and notifications. */
export type ServerMessage =
  | ResponseMessage<ClientResultMap[keyof ClientResultMap]>
  | ServerRequest
  | ServerNotification;

/** Any message of the protocol, in either direction. */
export type ProtocolMessage = ClientMessage | ServerMessage;
