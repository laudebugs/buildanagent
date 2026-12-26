/**
 * Keeps one client's messages in the order it sent them, for `owner-unlock.ts`: while an unlock is on its way, the
 * messages behind it wait here, before the client's connection can see them. Commands keep the connection's limit and
 * get its errors. Notifications, which a plain connection never limits, get a limit here: more than 128 waiting closes
 * the connection.
 */
import type { Connection, Deliver } from "@buildanagent/harness/server";
import {
  type ClientCommand,
  type ClientMessage,
  ErrorCodes,
  type Id,
  type ServerMessage,
} from "@buildanagent/protocol";
import { QUEUE_SIZE } from "./host.js";

/** The command that unlocks a tool. */
export type UnlockCommand = Extract<ClientCommand, { method: "approval/unlock" }>;

/** What `inClientsOrder()` works on. */
interface ClientSide {
  readonly client: Connection;
  readonly asked: AskedRequests;
  readonly places: CommandPlaces;
  readonly output: ClientOutput;
  /** Whether the message is an unlock that the owner sends for the client. */
  isOwnersUnlock(message: ClientMessage): message is UnlockCommand;
  /** Sends the unlock as the owner, and gives the message to hand on in its place. */
  standInFor(unlock: UnlockCommand): Promise<ClientMessage>;
}

/** The connection's `receive()`, which holds what the client sends behind an unlock until that unlock is handed on. */
export function inClientsOrder(side: ClientSide): Connection["receive"] {
  const { client, asked, places, output } = side;
  /** While an unlock is on its way: settles once the connection has it and every message held behind it. */
  let handedOn: Promise<void> | undefined;
  let heldNotifications = 0;

  /** Hands the message on after everything already held, an unlock once it has its answer. */
  function hold(message: ClientMessage): Promise<void> {
    let received: Promise<void> | undefined;
    const handing = (handedOn ?? Promise.resolve()).then(async () => {
      const next = side.isOwnersUnlock(message) ? await side.standInFor(message) : message;
      // Not awaited here: the next message waits until this one is handed on, not until it is answered.
      received = client.receive(next);
    });
    handedOn = handing;
    return handing.then(() => {
      if (handedOn === handing) handedOn = undefined;
      return received;
    });
  }

  async function receiveCommand(command: ClientMessage & { id: Id }): Promise<void> {
    const place = places.take();
    if (place === "too many refusals") return client.close();
    if (place === "refused") {
      output.write(queueFull(command.id), places.releaseRefusal);
      return;
    }
    return handedOn !== undefined || side.isOwnersUnlock(command) ? hold(command) : client.receive(command);
  }

  async function receiveNotification(notification: ClientMessage): Promise<void> {
    if (handedOn === undefined) return client.receive(notification);
    // A notification can't be refused, so a client that sends too many loses its connection, as for refusals.
    if (heldNotifications >= QUEUE_SIZE) return client.close();
    heldNotifications += 1;
    await hold(notification);
    heldNotifications -= 1;
  }

  async function receiveAnswer(answer: Exclude<ClientMessage, { method: string }>): Promise<void> {
    const awaited = answer.id !== null && asked.take(answer.id);
    if (handedOn === undefined) return client.receive(answer);
    // Each request takes one answer, so the requests bound what waits. The connection ignores any other answer.
    if (awaited) await hold(answer);
  }

  return (message) => {
    if (!("method" in message)) return receiveAnswer(message);
    return "id" in message ? receiveCommand(message) : receiveNotification(message);
  };
}

/** The error a plain connection answers a command with when its queue is full. */
const queueFull = (id: Id): ServerMessage => ({
  jsonrpc: "2.0",
  id,
  error: { code: ErrorCodes.QueueFull, message: `the queue holds ${QUEUE_SIZE} commands; send again later` },
});

/** The server's requests that the client has not answered yet. */
export interface AskedRequests {
  /** Notes a request the server sends, and forgets one it withdraws. */
  note(message: ServerMessage): void;
  /** Whether the server still waits for an answer to this id. It takes one answer, so the id is forgotten. */
  take(id: Id): boolean;
}

/** An empty `AskedRequests`, for one client. */
export function askedRequests(): AskedRequests {
  const ids = new Set<Id>();
  return {
    note(message) {
      if (!("method" in message)) return;
      if ("id" in message) ids.add(message.id);
      else if (message.method === "$/cancelRequest") ids.delete(message.params.id);
    },
    take: (id) => ids.delete(id),
  };
}

/** The places one client's commands take, as `commandPlaces()` counts them. */
export interface CommandPlaces {
  /** Takes a place for one more command, or says that it is refused, or that it is one refusal too many. */
  take(): "taken" | "refused" | "too many refusals";
  /** Gives a command's place back, once its response has gone out. */
  releaseCommand(): void;
  /** Forgets a refusal, once the client has taken it. */
  releaseRefusal(): void;
}

/**
 * Counts the client's commands as its connection does, with those held behind an unlock, which the connection can't see
 * yet. The count is never below the connection's own, so every refusal is made here. A command keeps its place until
 * its response has gone out. A refused one takes none, but its refusal counts until the client has taken it.
 */
export function commandPlaces(): CommandPlaces {
  let commands = 0;
  let refusals = 0;
  return {
    take() {
      if (commands < QUEUE_SIZE) {
        commands += 1;
        return "taken";
      }
      if (refusals >= QUEUE_SIZE) return "too many refusals";
      refusals += 1;
      return "refused";
    },
    releaseCommand() {
      commands -= 1;
    },
    releaseRefusal() {
      refusals -= 1;
    },
  };
}

/** One client's output, as `clientOutput()` makes it. */
export interface ClientOutput {
  /** Sends the message, and calls `onTaken` once the client has taken it. The promise says when it has. */
  write(message: ServerMessage, onTaken?: () => void): Promise<void> | undefined;
  /** Sends nothing more. What waits counts as taken. */
  close(): void;
}

/**
 * The client's output, which takes one message at a time. Its connection already waits for each message, but a refusal
 * for a full queue is written beside the connection, so it takes its turn here.
 *
 * The next message goes out in the same step in which the last one is taken. After the input has ended, the transport
 * closes the connection as soon as it finds nothing being written, so any wait in between could lose what still waits.
 */
export function clientOutput(send: Deliver): ClientOutput {
  const waiting: { readonly message: ServerMessage; readonly onTaken: () => void }[] = [];
  let writing = false;
  let open = true;

  /** Sends one message. A client's own failure to take it is not the server's, so it counts as taken. */
  function sendOne(message: ServerMessage): PromiseLike<void> | undefined {
    if (!open) return undefined;
    try {
      return send(message) ?? undefined;
    } catch {
      return undefined;
    }
  }

  /** Sends what waits, in order. It loops over messages taken at once, so many of them never deepen the stack. */
  function writeWaiting(): void {
    writing = true;
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      const { message, onTaken } = next;
      const sent = sendOne(message);
      if (sent !== undefined) {
        const goOn = () => {
          onTaken();
          writeWaiting();
        };
        void Promise.resolve(sent).then(goOn, goOn);
        return;
      }
      onTaken();
    }
    writing = false;
  }

  return {
    write(message, onTaken) {
      let taken = false;
      let resolve = () => {};
      waiting.push({
        message,
        onTaken: () => {
          taken = true;
          onTaken?.();
          resolve();
        },
      });
      if (!writing) writeWaiting();
      if (taken) return undefined;
      return new Promise<void>((settle) => {
        resolve = settle;
      });
    },
    close() {
      open = false;
    },
  };
}
