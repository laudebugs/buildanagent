/**
 * `buildanagent chat` and `buildanagent resume <session>`: a conversation, one line of input per turn. When a turn
 * pauses for a person, the requests are asked about at the terminal and the turn goes on once they are answered.
 * Resuming a session first asks about whatever it was left waiting on.
 */
import type { LockedAnswer } from "@buildanagent/harness/session";
import type { TurnResultSummary } from "@buildanagent/protocol";
import { askPerson, askToUnlock } from "../ask.js";
import { CliError } from "../errors.js";
import type { Host } from "../host.js";
import type { CliIo } from "../io.js";
import { type Live, reportSettled, startLive, stopAndNoteWaiting, withLive } from "../live.js";
import type { Unlocker } from "../lockout.js";
import type { CommandContext } from "../options.js";
import { runTurn, type SessionWatch, WAITING_REASONS } from "../watch.js";

const QUIT = new Set(["/exit", "/quit"]);

/**
 * Offers to unlock each tool whose lock refused an answer, once the server has asked about the refused requests again.
 * Resolves `false` as soon as the person leaves a tool locked.
 */
async function offerUnlocks(
  io: CliIo,
  watch: SessionWatch,
  lockout: Unlocker,
  refused: readonly LockedAnswer[],
): Promise<boolean> {
  await watch.whenAsked(refused.map((answer) => answer.requestId));
  for (const caseId of new Set(refused.map((answer) => answer.caseId))) {
    if (!(await askToUnlock(io, caseId))) return false;
    await lockout.unlock(watch.session, caseId);
  }
  return true;
}

/**
 * Asks about each request the turn waits on and follows the resumes until the turn no longer waits. It also stops when
 * input ends, when the person leaves a tool locked, and when no answer of ours is left for a turn to settle, such as
 * one another process settled first.
 */
export async function settle(
  io: CliIo,
  watch: SessionWatch,
  first: TurnResultSummary,
  { lockout, allowsSharedAnswer }: Pick<Host, "lockout" | "allowsSharedAnswer">,
): Promise<TurnResultSummary> {
  let result = first;
  const refused: LockedAnswer[] = [];
  while (WAITING_REASONS.has(result.stopReason)) {
    for (const answer of lockout.takeRefused(watch.session)) {
      watch.forgetAnswer(answer.requestId);
      refused.push(answer);
    }
    // Each answer resumes the session on its own, so the others are settled before anything more is asked: an unlock
    // needs the session's lock, which a resume holds.
    if (await watch.settlePending()) {
      result = (await watch.nextSettled()).result;
      continue;
    }
    if (refused.length > 0 && !(await offerUnlocks(io, watch, lockout, refused.splice(0)))) return result;
    if (watch.asked.size === 0 || !(await askPerson(io, watch, allowsSharedAnswer))) return result;
  }
  return result;
}

/**
 * Settles a turn and reports how it ended. Resolves `false` when it still waits for an answer: the host is then stopped,
 * so no turn can follow.
 */
async function settleAndReport(context: CommandContext, live: Live, first: TurnResultSummary): Promise<boolean> {
  const result = await settle(context.io, live.watch, first, live.host);
  const stillWaits = WAITING_REASONS.has(result.stopReason) && live.watch.asked.size > 0;
  if (stillWaits) await stopAndNoteWaiting(live);
  reportSettled(live, result);
  return !stillWaits;
}

/**
 * The stop reason of a stored session's last turn, worked out from the requests that still wait, because opening a
 * session doesn't return it. A turn that waits for several kinds stops for an approval first, then a handoff, then a
 * question.
 */
function waitingReason({ asked }: SessionWatch): "awaiting_approval" | "awaiting_handoff" | "clarification_requested" {
  const methods = new Set([...asked.values()].map(({ method }) => method));
  if (methods.has("approval/request")) return "awaiting_approval";
  if (methods.has("handoff/request")) return "awaiting_handoff";
  return methods.has("clarification/request") ? "clarification_requested" : "awaiting_approval";
}

async function converse(context: CommandContext, live: Live): Promise<void> {
  if (live.pending.length > 0) {
    await live.watch.whenAsked(live.pending);
    const waiting = { stopReason: waitingReason(live.watch), steps: 0, costUsd: null } as const;
    if (!(await settleAndReport(context, live, waiting))) return;
  }
  for (;;) {
    context.io.error("> ");
    const line = await context.io.readLine();
    if (line === undefined || QUIT.has(line.trim())) return;
    if (line.trim() === "") continue;
    const result = await runTurn(live.host.client, live.watch, line);
    if (!(await settleAndReport(context, live, result))) return;
  }
}

/** Chats in a new session, or in the stored session `id`, until input ends or a line says `/exit`. */
export async function chatCommand(context: CommandContext, id?: string): Promise<number> {
  const live = await startLive(context, true, id);
  return withLive(live, async () => {
    await converse(context, live);
    return 0;
  });
}

/** `resume <session>`: chats in a stored session. */
export function resumeCommand(context: CommandContext, words: readonly string[]): Promise<number> {
  const [id] = words;
  if (id === undefined || words.length > 1) throw new CliError("usage", "resume takes one session id");
  return chatCommand(context, id);
}
