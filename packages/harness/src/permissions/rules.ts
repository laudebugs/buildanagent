/** Rule matching: whether a rule covers a call, for a rule that restricts (deny, ask) and one that permits (allow). */
import {
  commandOf,
  globToRegExp,
  nameMatches,
  type ParsedCommand,
  pathsOf,
  startsWithWords,
  strippedWords,
} from "./match.js";
import type { Rule } from "./types.js";
import { hasWebCondition, type WebCall } from "./web.js";

/** What the rules read from one call. */
export interface Target {
  /** The tool's canonical name and its alias. */
  readonly names: readonly string[];
  readonly paths: readonly string[];
  readonly command: ParsedCommand | undefined;
  /** What the call reaches on the web, or `undefined` for a tool the host declared as never using it. */
  readonly web: WebCall | undefined;
}

export function targetOf(names: readonly string[], input: unknown, web: WebCall | undefined): Target {
  return { names, paths: pathsOf(input), command: commandOf(input), web };
}

export function toolMatches(tool: string | RegExp, names: readonly string[]): boolean {
  if (typeof tool === "string") return names.some((name) => nameMatches(tool, name));
  return names.some((name) => {
    tool.lastIndex = 0;
    return tool.test(name);
  });
}

/** True for a rule that names only a tool, and so covers every call to it. */
export function isUnconditional(rule: Rule): boolean {
  return rule.paths === undefined && rule.commandPrefix === undefined && !hasWebCondition(rule);
}

// A deny or ask rule matches a relative glob below any directory, and an allow rule only from the workspace root.
const pathHits = (rule: Rule, path: string, anywhere: boolean): boolean =>
  (rule.paths ?? []).some((glob) => globToRegExp(glob, anywhere).test(path));

/** A deny or ask rule matches when the tool does and any path, any URL and any command part it names is in the call. */
export function restricts(rule: Rule, target: Target): boolean {
  if (!toolMatches(rule.tool, target.names)) return false;
  if (rule.paths !== undefined && !target.paths.some((path) => pathHits(rule, path, true))) return false;
  if (hasWebCondition(rule) && !target.web?.restricts(rule)) return false;
  const prefix = rule.commandPrefix;
  if (prefix === undefined) return true;
  // A command the parser couldn't read, or that is in no field it knows, may be anything, so a restriction applies.
  if (target.command === undefined || target.command.unreadable) return true;
  return target.command.parts.some(
    (words) => startsWithWords(words, prefix) || startsWithWords(strippedWords(words), prefix),
  );
}

const SAFE_REDIRECT = /^(?:\d*>&\d+|(?:\d*|&)>>?\/dev\/null)$/;
const REDIRECT_OPERATOR = /^(?:\d*|&)>>?$/;

/**
 * Whether a command part redirects input or output to a file. A rule for a command prefix covers the command and not
 * the file it writes or reads, so only a copy of one stream to another and a redirect to /dev/null are let through.
 */
function writesOrReadsFiles(words: readonly string[]): boolean {
  return words.some((word, index) => {
    if (!/[<>]/.test(word) || SAFE_REDIRECT.test(word)) return false;
    return !(REDIRECT_OPERATOR.test(word) && words[index + 1] === "/dev/null");
  });
}

/** Whether `rule` could allow this part of a call: its tool, every path and URL of the call, and its command prefix. */
function permitsPart(rule: Rule, target: Target, words: readonly string[] | undefined): boolean {
  if (!toolMatches(rule.tool, target.names)) return false;
  if (
    rule.paths !== undefined &&
    !(target.paths.length > 0 && target.paths.every((path) => pathHits(rule, path, false)))
  ) {
    return false;
  }
  if (hasWebCondition(rule) && !target.web?.permits(rule)) return false;
  if (rule.commandPrefix === undefined) return true;
  return words !== undefined && startsWithWords(words, rule.commandPrefix) && !writesOrReadsFiles(words);
}

/**
 * The index of the allow rule that allows the whole call, or `undefined`. A rule with no command prefix allows the call
 * when its tool, paths and web conditions match. Otherwise every command part must start with the prefix of some rule,
 * and a command that hides commands in a substitution is never allowed, because its parts can't all be read.
 */
export function permits(rules: readonly Rule[], target: Target): number | undefined {
  const whole = rules.findIndex((rule) => rule.commandPrefix === undefined && permitsPart(rule, target, undefined));
  if (whole >= 0) return whole;
  const command = target.command;
  if (command === undefined || command.opaque || command.parts.length === 0) return undefined;
  const used = command.parts.map((words) => rules.findIndex((rule) => permitsPart(rule, target, words)));
  return used.every((index) => index >= 0) ? used[0] : undefined;
}
