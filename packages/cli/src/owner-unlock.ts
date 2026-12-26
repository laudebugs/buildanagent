/**
 * What `buildanagent rpc --allow-unlock` adds: the client may unlock a tool as the person at the terminal. Only a
 * connection bound to an owner may unlock, but binding the client's own connection would also check and fill in the
 * `by` of its approvals. So each client gets a second connection, bound to the owner, that carries its unlocks and
 * nothing else.
 *
 * The client's messages are still handled in the order it sent them: while an unlock is on its way, everything behind it
 * waits in `client-order.ts`. An unlock never waits for the client. It is refused at once while a turn runs or another process holds
 * the session's lock, and it fails when either connection closes, so what waits always goes on.
 */
import {
  type Connection,
  type Dispatcher,
  type InProcessClient,
  inProcessTransport,
  RpcFailure,
} from "@buildanagent/harness/server";
import {
  type ClientCommand,
  type ClientMessage,
  ErrorCodes,
  type Id,
  type RpcError,
  type ServerMessage,
  type UnlockResult,
} from "@buildanagent/protocol";
import { clientOutput, commandPlaces, inClientsOrder } from "./client-order.js";
import { USER_ID } from "./host.js";

type UnlockCommand = Extract<ClientCommand, { method: "approval/unlock" }>;
type UnlockAnswer = { readonly result: UnlockResult } | { readonly error: RpcError };

/** What the client reads when the owner's connection closed before it answered an unlock. */
const NO_ANSWER: RpcError = {
  code: ErrorCodes.InternalError,
  message: "the unlock got no answer, so the tool may still be locked",
};

/**
 * `dispatcher`, for clients that may unlock a tool in the sessions they created or opened. Any other session's unlock
 * is refused as it is without this wrapper.
 */
export function withOwnerUnlock(dispatcher: Dispatcher): Dispatcher {
  return {
    connect(send, options = {}) {
      /** The sessions the server let the client create, open, check out or fork. */
      const opened = new Set<string>();
      /** The owner's answers on their way to the client, by the id each one's stand-in was sent under. */
      const answers = new Map<Id, { readonly id: Id; readonly answer: UnlockAnswer }>();
      /** The server's requests that the client has not answered yet, by id. */
      const asked = new Set<Id>();
      const places = commandPlaces();
      const output = clientOutput(send);

      const client = dispatcher.connect(
        (message) => {
          if ("method" in message) {
            if ("id" in message) asked.add(message.id);
            else if (message.method === "$/cancelRequest") asked.delete(message.params.id);
            return output.write(message);
          }
          const session = openedSession(message);
          if (session !== undefined) opened.add(session);
          return output.write(ownersAnswer(message), places.releaseCommand);
        },
        {
          ...options,
          onClose() {
            output.close();
            owner.close();
            options.onClose?.();
          },
        },
      );
      const owner = ownerClient(dispatcher);
      const unlockAsOwner = ownerUnlock(owner);

      /** The owner's answer in place of the refusal its stand-in got, or `message` itself. */
      function ownersAnswer(message: Exclude<ServerMessage, { method: string }>): ServerMessage {
        const swap = message.id === null ? undefined : answers.get(message.id);
        if (message.id === null || swap === undefined) return message;
        answers.delete(message.id);
        return { jsonrpc: "2.0", id: swap.id, ...swap.answer };
      }

      const isOwners = (message: ClientMessage): message is UnlockCommand =>
        isUnlock(message) && opened.has(message.params?.session);

      /**
       * Sends the unlock as the owner, and returns the message that goes to the client's own connection in its place.
       * That connection refuses it, and the refusal is swapped for the owner's answer. The answer so goes out in the
       * connection's order and counts against its limits.
       */
      async function standInFor(unlock: UnlockCommand): Promise<ClientMessage> {
        const answer = await unlockAsOwner(unlock.params);
        const id = crypto.randomUUID();
        answers.set(id, { id: unlock.id, answer });
        return { ...unlock, id };
      }

      const receive = inClientsOrder({
        client,
        asked,
        places,
        output,
        unlockOf: (message) => (isOwners(message) ? () => standInFor(message) : undefined),
      });
      return {
        receive,
        // Closing the client's connection closes the owner's too.
        close: () => client.close(),
      } satisfies Connection;
    },
    close: () => dispatcher.close(),
  };
}

function isUnlock(message: ClientMessage): message is UnlockCommand {
  return "method" in message && message.method === "approval/unlock" && "id" in message;
}

/** The session a response gave the client access to. Only an answer that opens a session holds both fields. */
function openedSession(response: Exclude<ServerMessage, { method: string }>): string | undefined {
  if (!("result" in response)) return undefined;
  const result = response.result as { session?: unknown; head?: unknown } | null;
  return typeof result?.session === "string" && "head" in result ? result.session : undefined;
}

/** The owner's connection. When the server closes it, its waiting requests fail, so nothing waits behind them for good. */
function ownerClient(dispatcher: Dispatcher): InProcessClient {
  const owner: InProcessClient = inProcessTransport(
    {
      connect: (send, options) => dispatcher.connect(send, { ...options, onClose: () => owner.close() }),
      close: () => dispatcher.close(),
    },
    { identity: { userId: USER_ID } },
  );
  return owner;
}

/** Sends unlocks over the owner's connection. Each resolves with an answer, an error once `owner` is closed. */
function ownerUnlock(owner: InProcessClient) {
  /** Each session the owner's connection has opened or is opening, which it must do before it unlocks there. */
  const openings = new Map<string, Promise<unknown>>();

  function open(session: string): Promise<unknown> {
    const already = openings.get(session);
    if (already !== undefined) return already;
    // The client has the session open, so the server doesn't read this cwd.
    const opening = owner.request("session/open", { session, cwd: "/" });
    openings.set(session, opening);
    opening.catch(() => openings.delete(session));
    return opening;
  }

  return async (params: UnlockCommand["params"]): Promise<UnlockAnswer> => {
    try {
      await open(params.session);
      return { result: await owner.request("approval/unlock", params) };
    } catch (error) {
      return { error: error instanceof RpcFailure ? error.rpc : NO_ANSWER };
    }
  };
}
