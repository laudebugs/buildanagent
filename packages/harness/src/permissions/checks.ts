/**
 * Checks in the permission pipeline. A hook refuses a call that a check says `NO` to, and asks a person when a check
 * can't decide. The same verdicts answer a lease that requires a check, and each check runs once for a decision.
 *
 * Only `YES` from every check that covers a call leaves it to the other rules. Any other result refuses it or asks.
 */
import { assertSafeCardText } from "@buildanagent/agent-safety";
import type { ToolRegistry } from "../tools/types.js";
import type { CheckResult, CheckRunner } from "./check-runner.js";
import { PermissionConfigError } from "./errors.js";
import type { CheckVerdict, HookDecision, LeaseConfig, PermissionHook, PolicyContext, ToolCall } from "./types.js";

/** One check, with the runner that was made for its file. */
export interface CheckWithRunner {
  readonly id: string;
  /** The tools whose calls it judges, by name or alias. */
  readonly tools: readonly string[];
  readonly runner: CheckRunner;
}

export interface CallChecksOptions {
  readonly checks: readonly CheckWithRunner[];
  /** Gives the facts that the checks judge a call by, once for each decision. All of the call's checks get them. */
  readonly evidence: (call: ToolCall, ctx: PolicyContext) => unknown;
  /** Holds every tool that the checks name. */
  readonly registry: ToolRegistry;
}

/** The two places where one list of checks plugs into the pipeline. */
export interface CallChecks {
  readonly hook: PermissionHook;
  readonly checkVerdicts: NonNullable<LeaseConfig["checkVerdicts"]>;
}

/** What one check said about a call. */
interface Finding {
  readonly id: string;
  readonly result: CheckResult;
}

const verdictOf = ({ result }: Finding): CheckVerdict | undefined =>
  result.status === "verdict" ? result.verdict : undefined;

const ruleOf = ({ id }: Finding): string => `check:${id}`;

/** Whether a check's result neither passes the call nor leaves it to a person. An unknown verdict refuses too. */
const refuses = (finding: Finding): boolean => {
  const verdict = verdictOf(finding);
  return verdict !== "YES" && verdict !== "CANNOT_ASSESS";
};

function refusalOf(finding: Finding): HookDecision {
  const { id, result } = finding;
  const why = result.status === "verdict" ? "refused the call" : "gave no verdict, so the call was refused";
  return { decision: "deny", reason: `The check ${id} ${why}: ${result.reason}`, rule: ruleOf(finding) };
}

const isSafeToShow = (text: string): boolean => {
  try {
    assertSafeCardText(text, "quotation");
    return true;
  } catch {
    return false;
  }
};

/** The quotation of a check, labelled so that nobody takes the page's words for ours. Unsafe text is left out. */
function labelledQuotation({ id, result }: Finding): string[] {
  const span = result.status === "verdict" ? result.span : undefined;
  if (span === undefined || !isSafeToShow(span)) return [];
  // As JSON, so a quotation mark in the page's text can't end the quotation.
  return [`Text from the page, quoted by ${id}: ${JSON.stringify(span)}`];
}

/** The question about a call that one or more checks can't decide. The page's words come after all of ours. */
function questionOf(first: Finding, undecided: readonly Finding[]): HookDecision {
  const reasons = undecided.map(({ id, result }) => `The check ${id} can't decide: ${result.reason}`);
  const reason = [...reasons, ...undecided.flatMap(labelledQuotation)].join(" ");
  return { decision: "ask", reason, rule: ruleOf(first) };
}

/** Refuses a list that would switch a check off without a word. */
function assertUsable(checks: readonly CheckWithRunner[], registry: ToolRegistry): void {
  const ids = new Set<string>();
  for (const { id, tools } of checks) {
    if (id.trim() === "") throw new PermissionConfigError("a check has a blank id");
    if (ids.has(id)) throw new PermissionConfigError(`two checks have the id ${id}`);
    ids.add(id);
    if (tools.length === 0) throw new PermissionConfigError(`the check ${id} names no tool, so it would never run`);
    const unknown = tools.find((tool) => registry.get(tool) === undefined);
    if (unknown !== undefined) {
      throw new PermissionConfigError(
        `the check ${id} names the tool ${unknown}, which isn't registered; register a tool before the checks that cover it`,
      );
    }
  }
}

/** Connects checks to the pipeline. Throws a `PermissionConfigError` for a list that could never work as written. */
export function callChecks({ checks, evidence, registry }: CallChecksOptions): CallChecks {
  assertUsable(checks, registry);
  const nameOf = (tool: string): string => registry.get(tool)?.canonicalName ?? tool;
  // The hooks and the leases of one decision get the same context object, and no other decision gets it.
  const findingsByDecision = new WeakMap<PolicyContext, Promise<readonly Finding[]>>();

  const runAll = async (call: ToolCall, ctx: PolicyContext): Promise<readonly Finding[]> => {
    const tool = nameOf(call.tool);
    const covering = checks.filter(({ tools }) => tools.some((name) => nameOf(name) === tool));
    if (covering.length === 0) return [];
    const input = { call: { tool, input: call.input }, evidence: await evidence(call, ctx) };
    return Promise.all(covering.map(async ({ id, runner }) => ({ id, result: await runner.run(input) })));
  };

  const findingsFor = (call: ToolCall, ctx: PolicyContext): Promise<readonly Finding[]> => {
    const known = findingsByDecision.get(ctx);
    if (known !== undefined) return known;
    const findings = runAll(call, ctx);
    findingsByDecision.set(ctx, findings);
    return findings;
  };

  return {
    async hook(call, ctx) {
      const findings = await findingsFor(call, ctx);
      const refusing = findings.find(refuses);
      if (refusing !== undefined) return refusalOf(refusing);
      const undecided = findings.filter((finding) => verdictOf(finding) === "CANNOT_ASSESS");
      const [first] = undecided;
      return first === undefined ? undefined : questionOf(first, undecided);
    },
    async checkVerdicts(call, _required, ctx) {
      const findings = await findingsFor(call, ctx);
      // A check without a verdict is left out, and a lease that requires it then doesn't approve.
      return Object.fromEntries(
        findings.flatMap((finding) => {
          const verdict = verdictOf(finding);
          return verdict === undefined ? [] : [[finding.id, verdict]];
        }),
      );
    },
  };
}
