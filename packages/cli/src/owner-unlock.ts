/**
 * What `buildanagent rpc --allow-unlock` adds: the client may unlock a tool as the person at the terminal. Only a
 * connection bound to an owner may unlock, but binding the client's own connection would also check and fill in the
 * `by` of its approvals. So each client gets a second connection, bound to the owner, that carries its unlocks and
 * nothing else.
 */
import {
  type Connection,
  type Dispatcher,
  type InProcessClient,
  inProcessTransport,
  RpcFailure,
} from "@buildanagent/harness/server";
import type { ClientCommand, ClientMessage, Id, RpcError, ServerMessage, UnlockResult } from "@buildanagent/protocol";
import { USER_ID } from "./host.js";

type UnlockCommand = Extract<ClientCommand, { method: "approval/unlock" }>;
type UnlockAnswer = { readonly result: UnlockResult } | { readonly error: RpcError };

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

      const client = dispatcher.connect(
        (message) => {
          if ("method" in message) return send(message);
          const session = openedSession(message);
          if (session !== undefined) opened.add(session);
          return send(ownersAnswer(message));
        },
        {
          ...options,
          onClose() {
            owner.close();
            options.onClose?.();
          },
        },
      );
      const owner = inProcessTransport(dispatcher, { identity: { userId: USER_ID } });
      const unlockAsOwner = ownerUnlock(owner);

      /** The owner's answer in place of the refusal its stand-in got, or `message` itself. */
      function ownersAnswer(message: Exclude<ServerMessage, { method: string }>): ServerMessage {
        const swap = message.id === null ? undefined : answers.get(message.id);
        if (message.id === null || swap === undefined) return message;
        answers.delete(message.id);
        return { jsonrpc: "2.0", id: swap.id, ...swap.answer };
      }

      return {
        async receive(message) {
          if (!isUnlock(message) || !opened.has(message.params?.session)) return client.receive(message);
          const answer = await unlockAsOwner(message.params);
          if (answer === undefined) return;
          // The client's own connection refuses this stand-in, and the refusal is swapped for the owner's answer. The
          // answer so goes out in the connection's order and counts against its limits.
          const id = crypto.randomUUID();
          answers.set(id, { id: message.id, answer });
          await client.receive({ ...message, id });
        },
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

/** Sends unlocks over the owner's connection. Each resolves with the answer, or `undefined` once `owner` is closed. */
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

  return async (params: UnlockCommand["params"]): Promise<UnlockAnswer | undefined> => {
    try {
      await open(params.session);
      return { result: await owner.request("approval/unlock", params) };
    } catch (error) {
      return error instanceof RpcFailure ? { error: error.rpc } : undefined;
    }
  };
}
