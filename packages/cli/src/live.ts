/**
 * The setup `run`, `chat` and `resume` share: a host with a model, a session created or opened on its client, and
 * the meter and renderer its events go to. It reports the preamble's size when the session starts, the meter's
 * warnings as they happen, and how each turn settled.
 */
import type { TurnResultSummary } from "@buildanagent/protocol";
import type { SignedPendingRequest } from "@buildanagent/sdk";
import { handoffPlace } from "./ask.js";
import { type Host, openHost } from "./host.js";
import { Meter, readingText, warningText } from "./meter.js";
import { modelFromSpec } from "./model.js";
import { callsNotRun } from "./not-run.js";
import type { CommandContext } from "./options.js";
import { Output } from "./output.js";
import { liveRenderer } from "./render.js";
import { visible } from "./visible.js";
import { type EventListener, openStored, SessionWatch, WAITING_REASONS } from "./watch.js";

/** The version `initialize` reports for this client. */
export const CLI_VERSION = "0.0.0";

/** A session ready for turns. */
export interface Live {
  readonly host: Host;
  readonly watch: SessionWatch;
  readonly meter: Meter;
  readonly out: Output;
  /** The requests that waited when a stored session was opened. */
  readonly pending: readonly string[];
}

function listenerFor(context: CommandContext, meter: Meter, out: Output, session: () => string): EventListener {
  const render = liveRenderer(context.io);
  return (event, seq, replayed) => {
    const notes = meter.observe(event, replayed);
    if (replayed) return;
    if (out.json) out.line({ type: "event", session: session(), seq, event });
    else render(event);
    for (const note of notes) out.note(warningText(note), { type: "warning", ...note });
  };
}

async function attach(context: CommandContext, host: Host, listener: EventListener, id: string | undefined) {
  const { client } = host;
  await client.request("initialize", { clientInfo: { name: "buildanagent", version: CLI_VERSION }, capabilities: [] });
  if (id === undefined) {
    const { session } = await client.request("session/create", { cwd: context.io.cwd });
    return { watch: new SessionWatch(client, session, listener), pending: [] };
  }
  const watch = new SessionWatch(client, id, listener);
  return { watch, pending: await openStored(client, watch, context.io.cwd) };
}

/** Opens a host with a model and a session on it: the stored session `id`, or a new one. */
export async function startLive(context: CommandContext, interactive: boolean, id?: string): Promise<Live> {
  const { flags } = context;
  const model = context.options.model ?? modelFromSpec(flags.model, context.io.env);
  const host = await openHost({ ...context.hostOptions, model, interactive, signing: true });
  const meter = new Meter(flags.budgetUsd);
  const out = new Output(context.io, flags.json);
  let session = id ?? "";
  try {
    const attached = await attach(
      context,
      host,
      listenerFor(context, meter, out, () => session),
      id,
    );
    session = attached.watch.session;
    const { registry, system } = host.harness;
    const tools = registry.list().filter((tool) => tool.exposure === "direct").length;
    const preambleTokens = registry.preambleTokens({ system });
    out.note(`session ${session} · preamble ~${preambleTokens} tokens (system prompt and ${tools} tools)`, {
      type: "session",
      session,
      preambleTokens,
      tools,
    });
    return { host, meter, out, ...attached };
  } catch (error) {
    // A close that fails too, such as a collector that can't be reached, must not hide why the session didn't start.
    await host.close().catch(() => undefined);
    throw error;
  }
}

/**
 * Runs `body`, then stops the watch and closes the host, which sends any spans. When `body` throws, a close that
 * fails as well is dropped, so the error that ended the command is the one reported.
 */
export async function withLive<T>(live: Live, body: () => Promise<T>): Promise<T> {
  let result: T;
  try {
    result = await body();
  } catch (error) {
    live.watch.stop();
    await live.host.close().catch(() => undefined);
    throw error;
  }
  live.watch.stop();
  await live.host.close();
  return result;
}

/** What a request waits for, such as `checkout waits for you at https://bank.example: login`. */
function waitingText(request: SignedPendingRequest): string {
  const tool = visible(request.tool);
  if (request.kind === "handoff") return `${tool} waits for you at ${handoffPlace(request)}`;
  return `${tool} waits for your ${request.kind === "approval" ? "approval" : "answer"}`;
}

/**
 * Says on standard error which sites wait for the person, for a command that asks nobody. With `--json` the
 * `approval_requested` entry has already gone out as an event.
 */
export function noteWaitingHandoffs({ out, watch }: Live): void {
  if (out.json) return;
  for (const { method, params } of watch.asked.values()) {
    if (method === "handoff/request") out.note(waitingText(params.request), {});
  }
}

const NOT_USED = "Your answer was not used.";

/**
 * Stops the session's turns and says on standard error what still waits for the person, once nobody is asked any more.
 * The stop also ends a resume that is still applying the person's last answers. A step whose answer it cut off may
 * wait again, and an approved call may be cancelled before it runs, so both get a line that says the answer was not
 * used. An approval that is kept for a call behind an open question or handoff is not called unused. The log decides
 * which, so it is read after the stop. With `--json` nothing is said, as in `noteWaitingHandoffs()`.
 */
export async function stopAndNoteWaiting({ host, out, watch }: Live): Promise<void> {
  watch.stop();
  const { path, waiting } = await host.stop(watch.session);
  if (out.json) return;
  const hasAnswered = (requestId: string) => watch.hasAnswered(requestId);
  for (const { tool } of callsNotRun(path, hasAnswered)) out.note(`${visible(tool)} was not run. ${NOT_USED}`, {});
  for (const { request, held } of waiting) {
    if (held === true) {
      out.note(`${visible(request.tool)} is approved. It runs once the question or step before it is done.`, {});
      continue;
    }
    out.note(`${waitingText(request)}${hasAnswered(request.id) ? `. ${NOT_USED}` : ""}`, {});
  }
}

/** Reports how a turn settled, with the meter's totals. */
export function reportSettled(live: Live, result: TurnResultSummary): void {
  const reading = live.meter.reading();
  const why = result.error === undefined ? "" : `: ${visible(result.error.message)}`;
  const waiting = WAITING_REASONS.has(result.stopReason)
    ? ` · answer with: buildanagent resume ${live.watch.session}`
    : "";
  live.out.note(`[${result.stopReason}${why}] ${readingText(reading)}${waiting}`, {
    type: "settled",
    session: live.watch.session,
    result,
    meter: reading,
  });
}

/** The exit status for how a turn settled: 0 for `done`, 3 while it waits for a person, and 1 otherwise. */
export function exitStatus(result: TurnResultSummary): number {
  if (result.stopReason === "done") return 0;
  return WAITING_REASONS.has(result.stopReason) ? 3 : 1;
}
