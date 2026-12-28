/**
 * Asks the person at the terminal about the requests a turn paused on. Calls of one tool with the same input are shown
 * as one group and take one answer, and a chained command is shown one command per line, so an approver sees every
 * command an approval would run. Everything the model or the log supplied passes through `visible()` on its way to
 * the terminal, so a control character in it can't rewrite the prompt the approver reads.
 */
import type { SignedPendingRequest } from "@buildanagent/sdk";
import { chainedCommands, commandOf } from "./command-lines.js";
import type { CliIo } from "./io.js";
import { visible } from "./visible.js";
import type { PersonRequest, SessionWatch } from "./watch.js";

/** Several requests that one answer settles. */
interface Group {
  readonly requests: PersonRequest[];
  readonly input: unknown;
}

/**
 * What tells two calls apart: the tool and the input exactly as the call would run it. A key from the laid-out text
 * would let two commands that run differently but read alike share one answer, so only identical calls group.
 */
function groupKey(request: SignedPendingRequest, input: unknown): string {
  return `${request.tool}\u0000${request.cardHash ?? ""}\u0000${JSON.stringify(input) ?? request.inputHash}`;
}

/** Whether one answer may cover several calls of this tool, as the tool's `approvalReuse` says. */
export type AllowsSharedAnswer = (tool: string) => boolean;

/**
 * The approvals grouped by tool, input and approval card, in the order they were asked. Each clarification and
 * each handoff stands alone, and so does each call of a tool that needs an answer of its own for every call.
 */
export function groupRequests(
  requests: readonly PersonRequest[],
  inputs: ReadonlyMap<string, unknown>,
  allowsSharedAnswer: AllowsSharedAnswer = () => true,
): Group[] {
  const groups = new Map<string, Group>();
  for (const request of requests) {
    const signed = request.params.request;
    const input = inputs.get(signed.id);
    const key =
      request.method !== "approval/request" || !inputs.has(signed.id) || !allowsSharedAnswer(signed.tool)
        ? `request\u0000${signed.id}`
        : groupKey(signed, input);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { requests: [request], input });
    else group.requests.push(request);
  }
  return [...groups.values()];
}

/**
 * The lines that describe a group's input: each chained command on its own line, or the input as JSON. The input's
 * other fields follow the command as compact JSON, because they change what it does: `rm -rf build` with `cwd` set to
 * `/` is not the command it reads as alone. A command whose quotes never close gets a warning line, since its split
 * may hide a command inside the last line.
 */
export function inputLines(input: unknown): string[] {
  const command = commandOf(input);
  if (command === undefined) return [visible(JSON.stringify(input) ?? "(no input)")];
  const parts = chainedCommands(command);
  const lines = parts.map((part) => visible(`${part.operator} ${part.command}`.trim()));
  if (parts.at(-1)?.unclosed === true) {
    lines.push("(a quote or parenthesis never closes, so the last line may hold more than one command)");
  }
  const { command: _command, ...rest } = input as Record<string, unknown>;
  if (Object.keys(rest).length > 0) lines.push(`with ${visible(JSON.stringify(rest))}`);
  return lines;
}

/** One line for each warning on the group's approval card, such as `Final Sale`. The group shares one card. */
function warningLines(request: PersonRequest): string[] {
  const card = "card" in request.params ? request.params.card : undefined;
  return (card?.warnings ?? []).map((warning) => `Warning: ${visible(warning)}`);
}

/** What the person reads before the question. The card's warnings come last, so they stand directly above it. */
function describe(group: Group): string {
  const first = group.requests[0] as PersonRequest;
  const signed = first.params.request;
  const count = group.requests.length;
  const who =
    count === 1
      ? `${visible(signed.tool)} needs your approval`
      : `${count} calls of ${visible(signed.tool)} need your approval`;
  const reason = signed.reason === undefined ? "" : `: ${visible(signed.reason)}`;
  const shown = group.input === undefined ? [`(input hash ${signed.inputHash})`] : inputLines(group.input);
  const lines = [...shown, ...warningLines(first)];
  return `${who}${reason}\n${lines.map((line) => `    ${line}\n`).join("")}`;
}

/** Reads one line after a prompt. When input ends instead, it ends the prompt's line, so what follows starts its own. */
async function readAnswer(io: CliIo): Promise<string | undefined> {
  const line = await io.readLine();
  if (line === undefined) io.error("\n");
  return line;
}

/** Asks `question` until the person answers `y` or `n`, or returns `undefined` once input ends. */
async function readYesOrNo(io: CliIo, question: string): Promise<"yes" | "no" | undefined> {
  for (;;) {
    io.error(`${question} [y/n] `);
    const line = await readAnswer(io);
    if (line === undefined) return undefined;
    const word = line.trim().toLowerCase();
    if (word === "y" || word === "yes") return "yes";
    if (word === "n" || word === "no") return "no";
  }
}

/**
 * Tells the person that a tool is locked, because they denied it too many times in a row, and asks whether to unlock
 * it. Input that ends unlocks nothing.
 */
export async function askToUnlock(io: CliIo, caseId: string): Promise<boolean> {
  io.error(
    `${visible(caseId)} is locked: you denied it too many times in a row, so your last answer was not used.\n` +
      "    Its request waits until you unlock it.\n",
  );
  return (await readYesOrNo(io, "Unlock?")) === "yes";
}

/** Where a handoff waits for a person, and what is in the way there, such as `https://bank.example: login`. */
export function handoffPlace({ handoff }: SignedPendingRequest): string {
  return handoff === undefined ? "(no site)" : `${visible(handoff.site)}: ${visible(handoff.obstacle)}`;
}

/** The words that report how a handoff ended. A lone `y` is none, because it could also mean "yes, cancel". */
const REPORTS: Readonly<Record<string, "finished" | "cancelled">> = {
  finished: "finished",
  f: "finished",
  cancelled: "cancelled",
  c: "cancelled",
};

/** Shows a handoff and asks until the person reports how it ended. Resolves `false` when input ends first. */
async function askReport(io: CliIo, watch: SessionWatch, request: PersonRequest): Promise<boolean> {
  const signed = request.params.request;
  io.error(`${visible(signed.tool)} needs you to take over at ${handoffPlace(signed)}\n`);
  const address = signed.handoff?.externalUrl;
  if (address !== undefined) io.error(`    Open: ${visible(address)}\n`);
  for (;;) {
    io.error("Finished or cancelled? [finished/cancelled, or f/c] ");
    const line = await readAnswer(io);
    if (line === undefined) return false;
    const word = line.trim().toLowerCase();
    const report = Object.hasOwn(REPORTS, word) ? REPORTS[word] : undefined;
    if (report === undefined) continue;
    watch.answer([request], { report });
    return true;
  }
}

async function askClarification(io: CliIo, watch: SessionWatch, request: PersonRequest): Promise<boolean> {
  const { question } = request.params.request;
  io.error(`The agent asks: ${question === undefined ? "(no question)" : visible(question)}\n`);
  for (;;) {
    io.error("answer> ");
    const line = await readAnswer(io);
    if (line === undefined) return false;
    if (line.trim() === "") continue;
    watch.answer([request], { answer: line });
    return true;
  }
}

/**
 * Asks about every request waiting on `watch`, group by group, and sends each answer. Resolves `false` when input
 * ends first, leaving the unanswered requests waiting in the log for `resume`.
 */
export async function askPerson(
  io: CliIo,
  watch: SessionWatch,
  allowsSharedAnswer: AllowsSharedAnswer,
): Promise<boolean> {
  for (const group of groupRequests([...watch.asked.values()], watch.inputs, allowsSharedAnswer)) {
    const [first] = group.requests;
    if (first?.method === "clarification/request") {
      if (!(await askClarification(io, watch, first))) return false;
      continue;
    }
    if (first?.method === "handoff/request") {
      if (!(await askReport(io, watch, first))) return false;
      continue;
    }
    io.error(describe(group));
    const answer = await readYesOrNo(io, "Allow?");
    if (answer === undefined) return false;
    watch.answer(group.requests, { decision: answer === "yes" ? "allow" : "deny" });
  }
  return true;
}
