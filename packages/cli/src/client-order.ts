/**
 * Keeps one client's messages in the order it sent them, for `owner-unlock.ts`: while an unlock is on its way, the
 * messages behind it wait here, before the client's connection can see them. The connection's limits still hold for
 * what waits, so a client gets the same errors as on a plain connection.
 */
import type { Connection, Deliver } from "@buildanagent/harness/server";
import { type ClientMessage, ErrorCodes, type Id, type ServerMessage } from "@buildanagent/protocol";
import { QUEUE_SIZE } from "./host.js";

/** What `inClientsOrder()` works on. */
interface ClientSide {
  readonly client: Connection;
  /** The server's requests that the client has not answered yet, by id. */
  readonly asked: Set<Id>;
  readonly places: ReturnType<typeof commandPlaces>;
  readonly output: ReturnType<typeof clientOutput>;
  /** For an unlock the owner sends: a function that sends it and gives the message to hand on in its place. */
  unlockOf(message: ClientMessage): (() => Promise<ClientMessage>) | undefined;
}

/** The connection's `receive()`, which holds what the client sends behind an unlock until that unlock is handed on. */
export function inClientsOrder({ client, asked, places, output, unlockOf }: ClientSide): Connection["receive"] {
  /** While an unlock is on its way: settles once the connection has it and every message held behind it. */
  let handedOn: Promise<void> | undefined;
  let heldNotifications = 0;

  /** Hands the message on after everything already held, an unlock once it has its answer. */
  function hold(message: ClientMessage): Promise<void> {
    let received: Promise<void> | undefined;
    const handing = (handedOn ?? Promise.resolve()).then(async () => {
      const unlock = unlockOf(message);
      const next = unlock === undefined ? message : await unlock();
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
    return handedOn !== undefined || unlockOf(command) !== undefined ? hold(command) : client.receive(command);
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
    const awaited = answer.id !== null && asked.delete(answer.id);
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

/**
 * Counts the client's commands as its connection does, with those held behind an unlock, which the connection can't see
 * yet. The count is never below the connection's own, so every refusal is made here. A command keeps its place until
 * its response has gone out. A refused one takes none, but its refusal counts until the client has taken it.
 */
export function commandPlaces() {
  let commands = 0;
  let refusals = 0;
  return {
    /** Takes a place for one more command, or says that it is refused, or that it is one refusal too many. */
    take(): "taken" | "refused" | "too many refusals" {
      if (commands < QUEUE_SIZE) {
        commands += 1;
        return "taken";
      }
      if (refusals >= QUEUE_SIZE) return "too many refusals";
      refusals += 1;
      return "refused";
    },
    /** Gives a command's place back, once its response has gone out. */
    releaseCommand(): void {
      commands -= 1;
    },
    /** Forgets a refusal, once the client has taken it. */
    releaseRefusal(): void {
      refusals -= 1;
    },
  };
}

/**
 * The client's output, which takes one message at a time. Its connection already waits for each message, but a refusal
 * for a full queue is written beside the connection, so it takes its turn here.
 *
 * The next message goes out in the same step in which the last one is taken. After the input has ended, the transport
 * closes the connection as soon as it finds nothing being written, so any wait in between could lose what still waits.
 */
export function clientOutput(send: Deliver) {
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
    /** Sends the message, and calls `onTaken` once the client has taken it. The promise says when it has. */
    write(message: ServerMessage, onTaken?: () => void): Promise<void> | undefined {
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
    /** Sends nothing more. What waits counts as taken. */
    close(): void {
      open = false;
    },
  };
}
