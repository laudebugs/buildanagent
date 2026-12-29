/**
 * Sticky allowances and grouped approvals: what a person's `allow` may cover beyond the one call. A sticky allowance
 * covers the same call again for a run or a session, matched by the tool and the call's input hash or, for a shell tool,
 * by a command prefix. It never covers a command run through a shell, an interpreter or a wrapper, which would let any
 * script through. It never covers anything that holds a secret, or a tool whose `approvalReuse` says each call needs a
 * person. A prefix covers only a simple command, with no operator that starts a second one. It covers a call only while
 * the call's approval card is the one the person saw. A group is the requests of one step that share a tool, an input
 * and a card, answered once. Questions of a group share their wording too, and a group never holds an approval and a
 * question.
 */

import type { PermissionDecisionEntry, SessionEntry } from "@buildanagent/protocol";
import { canonicalInputHash, type SignedPendingRequest, type ToolFailure } from "@buildanagent/sdk";
import { HarnessError } from "../errors.js";
import type { ApprovalReuse, ToolRegistry } from "../tools/types.js";
import { isPurgedContent } from "./purge.js";
import { isInterruptedResult } from "./resume.js";

/** The command prefixes no sticky allowance may cover: each runs whatever text follows it. */
export const INTERPRETER_PREFIXES: readonly (readonly string[])[] = [
  ["bash", "-c"],
  ["sh", "-c"],
  ["sh", "-lc"],
  ["zsh", "-c"],
  ["node", "-e"],
  ["python", "-c"],
  ["bun", "run"],
  ["npx"],
  ["uvx"],
];

// Programs that run other code, whatever their flags: shells, interpreters, package runners, and wrappers that start a
// program named in their arguments. A sticky allowance never covers a command whose first word is one of them, by any
// path, so `/bin/sh -c`, `env bash -c` and `python3 -c` are refused with the listed prefixes.
const RUNS_OTHER_CODE = new Set([
  "bash",
  "sh",
  "zsh",
  "dash",
  "ksh",
  "fish",
  "csh",
  "tcsh",
  "node",
  "deno",
  "bun",
  "python",
  "python2",
  "python3",
  "perl",
  "ruby",
  "php",
  "lua",
  "osascript",
  "npx",
  "pnpx",
  "bunx",
  "uvx",
  "pipx",
  "npm",
  "pnpm",
  "yarn",
  "env",
  "sudo",
  "doas",
  "xargs",
  "nice",
  "nohup",
  "timeout",
  "command",
  "exec",
  "time",
  "stdbuf",
  "ionice",
  "watch",
  "eval",
  "source",
  ".",
  "find",
  "awk",
  "gawk",
  "make",
  "busybox",
  "setsid",
  "su",
  "ssh",
  "script",
  "unshare",
  "chroot",
]);

const wordsOf = (command: string): string[] =>
  command
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");

/** The program a command starts with, without its folder: `/bin/sh` is `sh`. */
const programOf = (word: string | undefined): string => (word ?? "").split("/").at(-1) ?? "";

// The text that starts a second command or hides one: a list or pipe operator, a redirection, a substitution, a
// subshell, an expansion or a line break. A prefix allowance covers a command with none of them.
const SHELL_SYNTAX = /[;&|<>`$()\n\r"'\\*?[\]{}!#]/;

/** Whether the command is a single simple command, so a prefix says what it runs. */
export const isSimpleCommand = (command: string): boolean => !SHELL_SYNTAX.test(command);

/** A shell command with its spaces normalised outside quotes, so two spellings of one command hash alike. */
export const normalisedCommand = (command: string): string =>
  /["']/.test(command) ? command.trim() : wordsOf(command).join(" ");

const commandOf = (input: unknown): string | undefined =>
  typeof input === "object" && input !== null && typeof (input as { command?: unknown }).command === "string"
    ? (input as { command: string }).command
    : undefined;

const startsWith = (words: readonly string[], prefix: readonly string[]): boolean =>
  prefix.length <= words.length && prefix.every((word, index) => words[index] === word);

/**
 * Returns the listed interpreter prefix that `words` begin with or are the start of, or the first word's program when it
 * runs other code. Returns `undefined` otherwise.
 */
function runsOtherCode(words: readonly string[]): string | undefined {
  if (words.length === 0) return undefined;
  const first = words[0] as string;
  // A leading assignment, quote, escape or glob can hide the program, so it is refused instead of read.
  if (/[="'\\*?[\]{}$`!~]/.test(first)) return first;
  if (programOf(first) === "git" && words.some((word) => word === "-c" || word.startsWith("--config-env")))
    return "git -c";
  const listed = INTERPRETER_PREFIXES.find((prefix) => startsWith(words, prefix) || startsWith(prefix, words));
  if (listed !== undefined) return listed.join(" ");
  const program = programOf(words[0]);
  return RUNS_OTHER_CODE.has(program) ? program : undefined;
}

/** What a sticky or grouped answer on a tool needs the tool to allow. */
export const allows = (reuse: ApprovalReuse, kind: "sticky" | "group"): boolean => reuse === "both" || reuse === kind;

/** Throws `approval_reuse_refused` unless the tool's `approvalReuse` lets one answer cover more than one call. */
export function checkReuse(tool: string, reuse: ApprovalReuse, kind: "sticky" | "group"): void {
  if (!allows(reuse, kind)) {
    throw new HarnessError(
      "approval_reuse_refused",
      `the tool "${tool}" sets approvalReuse "${reuse}", which forbids a ${kind} answer: each call needs a person`,
    );
  }
}

const refused = (why: string) => new HarnessError("sticky_refused", why);

/** Every string inside a value, so a secret is found as it is and not as JSON escapes it. */
function stringsIn(value: unknown, found: string[] = []): string[] {
  if (typeof value === "string") found.push(value);
  else if (Array.isArray(value)) for (const item of value) stringsIn(item, found);
  else if (typeof value === "object" && value !== null) for (const item of Object.values(value)) stringsIn(item, found);
  return found;
}

/** Throws `sticky_refused` unless the command prefix is a non-empty start of a simple command a person approved. */
function checkPrefix(command: string | undefined, commandPrefix: readonly string[]): void {
  if (commandPrefix.length === 0 || commandPrefix.some((word) => word === "")) {
    throw refused("a command prefix needs at least one word");
  }
  if (command === undefined || !isSimpleCommand(command)) {
    throw refused("a command prefix covers only a simple command: no operator, redirection or substitution");
  }
  if (!startsWith(wordsOf(command), commandPrefix)) {
    throw refused("the command prefix is not the start of the command a person approved");
  }
}

/**
 * Throws `sticky_refused` when an allowance on this call would cover code run through a shell, an interpreter or a
 * wrapper, a prefix that is empty or that doesn't start the approved command, a command prefix on a call with no
 * simple command, or a secret. `secrets` are the values the host's credential store knows.
 */
export function checkSticky(
  input: unknown,
  commandPrefix: readonly string[] | undefined,
  secrets: readonly string[],
): void {
  const command = commandOf(input);
  for (const words of [command === undefined ? [] : wordsOf(command), commandPrefix ?? []]) {
    const found = runsOtherCode(words);
    if (found !== undefined) throw refused(`a sticky allowance may not cover "${found}", which runs other code`);
  }
  if (commandPrefix !== undefined) checkPrefix(command, commandPrefix);
  const texts = [...stringsIn(input), ...(commandPrefix ?? []), JSON.stringify(input) ?? ""];
  if (secrets.some((secret) => secret !== "" && texts.some((text) => text.includes(secret)))) {
    throw refused("a sticky allowance may not cover a call that holds a secret the credential store knows");
  }
}

/**
 * The id a request's group shares: the tool, the card and the whole input, with a shell command's spaces normalised. A
 * question's id also covers its text, so it never equals an approval's, and one answer covers only the same question.
 */
export async function groupIdOf(
  tool: string,
  input: unknown,
  { kind, question, inputHash, cardHash }: Pick<SignedPendingRequest, "kind" | "question" | "inputHash" | "cardHash">,
): Promise<string> {
  const command = commandOf(input);
  const key =
    command === undefined
      ? inputHash
      : await canonicalInputHash({ ...(input as object), command: normalisedCommand(command) });
  const card = cardHash === undefined ? {} : { cardHash };
  const asked = kind === "clarification" ? { question: question ?? null } : {};
  return `grp-${(await canonicalInputHash({ tool, key, ...card, ...asked })).slice(0, 16)}`;
}

/**
 * What `findSticky()` needs to know about the call: its tool, input, card and the policy version that asks about it.
 */
export interface StickyCall {
  readonly tool: string;
  readonly input: unknown;
  readonly policyVersion?: string | undefined;
  /**
   * Builds the call's card as it is now and gives its hash, or `undefined` for no card. Asked only when an allowance
   * fits.
   */
  cardHash(): Promise<string | undefined>;
}

/** Whether an allowance matches the call's input: the same hash, or a prefix of a simple command. */
function matchesInput(
  allowance: { inputHash?: string; commandPrefix?: string[] },
  hash: string,
  command: string | undefined,
): boolean {
  if (allowance.inputHash === hash) return true;
  if (allowance.commandPrefix === undefined || command === undefined) return false;
  return isSimpleCommand(command) && startsWith(wordsOf(command), allowance.commandPrefix);
}

/** Whether a sticky entry's allowance covers a call under the policy version that asks about it now. */
function covers(
  entry: SessionEntry,
  name: string,
  hash: string,
  command: string | undefined,
  version?: string,
): boolean {
  if (entry.type !== "approval_resolved" || entry.quorum !== undefined) return false;
  if (entry.allowance === undefined || entry.allowance.tool !== name) return false;
  if (entry.allowance.policyVersion !== undefined && entry.allowance.policyVersion !== version) return false;
  return matchesInput(entry.allowance, hash, command);
}

/** Whether a call that got each kind of failure had run: only a tool that threw did. */
const RAN_BEFORE_FAILURE: Readonly<Record<ToolFailure["kind"], boolean>> = {
  unknown_tool: false,
  invalid_input: false,
  truncated: false,
  not_run: false,
  execution_error: true,
};

/** Whether a result's `details` say that the call failed before its tool ran, such as for an unknown tool. */
export function marksFailedBeforeRun(details: unknown): boolean {
  const { failure } = (details ?? {}) as { failure?: { kind?: ToolFailure["kind"] } | null };
  return failure?.kind !== undefined && RAN_BEFORE_FAILURE[failure.kind] === false;
}

/** Whether a result's `details` are ones the SDK gives a call that it stopped before the tool ran. */
export function marksNotRun(details: unknown): boolean {
  if (typeof details !== "object" || details === null) return false;
  const { decision, hook } = details as { decision?: unknown; hook?: unknown };
  // A gate that denied the call, or asked and got no approval, leaves its decision; one that threw leaves its name.
  if (decision === "deny" || decision === "ask" || hook === "beforeToolCall") return true;
  return marksFailedBeforeRun(details);
}

/**
 * Whether a result shows that its call ran. A code call that never ran has a result of the harness's own. A call that
 * a crash cut off may not have run, and a purged result has lost the `details` that would tell, so neither shows it.
 */
function showsRun(result: Extract<SessionEntry, { type: "tool_result" }>): boolean {
  const purged = isPurgedContent(result.content);
  return result.origin === "tool" && !purged && !isInterruptedResult(result) && !marksNotRun(result.details);
}

/** What an entry written after an approval says: `true` when the approved call ran, `false` when it didn't, or nothing. */
function ranBy(entry: SessionEntry, requestId: string, callId: string): boolean | undefined {
  switch (entry.type) {
    case "approval_resolved":
      // A second answer to the same request means that the first one was refused with the request left waiting.
      return entry.resolution.requestId === requestId ? false : undefined;
    case "message_block":
      // From here on, the id is another call's, and nothing showed that the approved one ran.
      return entry.block.type === "tool_call" && entry.block.callId === callId ? false : undefined;
    case "approval_requested":
      return entry.request.callId === callId ? entry.request.kind !== "approval" : undefined;
    case "permission_decision":
      // Current policy may deny a call that a person approved, or fail to decide it, which denies it too.
      return entry.callId === callId && entry.decision === "deny" ? false : undefined;
    case "shadow_call":
      // Shadow mode records the call in place of running it.
      return entry.callId === callId ? false : undefined;
    case "tool_result":
      return entry.callId === callId ? showsRun(entry) : undefined;
    default:
      return undefined;
  }
}

/**
 * Whether the approval at `path[index]` let its call run. The answer is written before the resume checks it, so an
 * approval that was refused is in the log too, and must not leave an allowance. The call's next entry tells them apart:
 * a refused call asks again, and one that ran has a result that shows it, or a question from its tool.
 */
function letItsCallRun(path: readonly SessionEntry[], index: number): boolean {
  const answered = path[index];
  if (answered?.type !== "approval_resolved") return false;
  const { requestId } = answered.resolution;
  const asked = path.find((entry) => entry.type === "approval_requested" && entry.request.id === requestId);
  if (asked?.type !== "approval_requested") return false;
  const { callId } = asked.request;
  for (const entry of path.slice(index + 1)) {
    const ran = ranBy(entry, requestId, callId);
    if (ran !== undefined) return ran;
  }
  return false;
}

/**
 * The id of the sticky `approval_resolved` entry that covers this call, if one does. An allowance counts once the log
 * shows that its own call ran, and only while the call's card is the one the person saw; when the card can't be built nothing
 * covers the call, so it asks, and asking denies a call whose card fails. A `run` allowance counts from the latest turn
 * that started a run, so its resumes share it; a `session` allowance counts from the start of this session's own file,
 * so a fork never inherits its parent's. An allowance given under another policy version is ignored, because the policy
 * that asked is no longer the one a person approved under.
 */
export async function findSticky(
  path: readonly SessionEntry[],
  call: StickyCall,
  registry: ToolRegistry,
): Promise<string | undefined> {
  const tool = registry.get(call.tool);
  if (tool !== undefined && !allows(tool.approvalReuse, "sticky")) return undefined;
  const fileStart = path.findLastIndex((entry) => entry.type === "session_header");
  const runStart = Math.max(
    fileStart,
    path.findLastIndex((entry) => entry.type === "turn_start" && entry.mode === "run"),
  );
  const hash = await canonicalInputHash(call.input);
  const command = typeof call.input === "object" && call.input !== null ? commandOf(call.input) : undefined;
  const name = tool?.canonicalName ?? call.tool;
  const fitting = path.flatMap((entry, index) =>
    entry.type === "approval_resolved" &&
    entry.sticky !== undefined &&
    index >= (entry.sticky === "run" ? runStart : fileStart) &&
    covers(entry, name, hash, command, call.policyVersion) &&
    letItsCallRun(path, index)
      ? [entry]
      : [],
  );
  if (fitting.length === 0) return undefined;
  let cardHash: string | undefined;
  try {
    cardHash = await call.cardHash();
  } catch {
    return undefined;
  }
  return fitting.findLast((entry) => entry.allowance?.cardHash === cardHash)?.id;
}

/**
 * The `permission_decision` entry that records a sticky allowance letting a call run: an allow by `sticky`, naming the
 * `approval_resolved` entry that covers the call. The pipeline's own entry for the ask stays in the log beside it.
 */
export async function stickyDecision(
  call: { readonly callId: string; readonly tool: string; readonly input: unknown },
  coveredBy: string,
  policyVersion: string | undefined,
): Promise<PermissionDecisionEntry> {
  return {
    type: "permission_decision",
    callId: call.callId,
    tool: call.tool,
    decision: "allow",
    rule: `sticky:${coveredBy}`,
    by: "sticky",
    policyVersion: policyVersion ?? "",
    inputHash: await canonicalInputHash(call.input),
  };
}
