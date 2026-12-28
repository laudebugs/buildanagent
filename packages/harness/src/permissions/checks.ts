/**
 * `createChecks()`: checks in the permission pipeline. A hook refuses a call that a check says `NO` to, and asks a
 * person when a check can't decide. The same verdicts answer a lease that requires a check, and each check runs once
 * for a decision.
 *
 * Only `YES` from every check that covers a call leaves it to the other rules. Any other result refuses it or asks.
 */
import type { ToolRegistry } from "../tools/types.js";
import type { CheckResult, CheckRunner, CheckRunnerOptions } from "./check-runner.js";
import { quotationOf, shownReason } from "./check-text.js";
import { isNoted, jsonCopyOf, noteJudgment, noteWholeReason } from "./decision-notes.js";
import { PermissionConfigError } from "./errors.js";
import type { CheckVerdict, HookDecision, LeaseConfig, PermissionHook, PolicyContext, ToolCall } from "./types.js";

/** One check in the list for `createChecks()`. */
export interface Check {
  /** The name that a decision's `rule`, a question and a lease's `requireCheckPass` use. No two checks share one. */
  readonly id: string;
  /** The absolute path of the check's file, in a folder of its own. */
  readonly file: string;
  /** The tools whose calls the check judges, by name or alias. Each must be registered already. */
  readonly tools: readonly string[];
  /**
   * The longest that one run may take, in milliseconds. A check that runs out of time counts as one that can't decide.
   * Left out, the runner's own limit applies.
   */
  readonly timeoutMs?: number;
}

/** The options of `createChecks()`. */
export interface ChecksOptions {
  /** The checks. Their order changes no verdict: it says which check a `rule` names when several refuse or can't decide. */
  readonly checks: readonly Check[];
  /** Makes the runner of one check: `createCheckRunner` from `@buildanagent/harness/permissions/node`. */
  readonly createRunner: (options: CheckRunnerOptions) => Promise<CheckRunner>;
  /**
   * Gives the facts to judge a call by, such as the text of the shop's page. It is asked once for each decision on a
   * call that a check covers, and every check of the call gets its answer. Nothing limits how long it may take. When it
   * throws, the call is refused and the model reads the error's message.
   *
   * A check trusts these facts, so read them from the shop or your own records, and never from what the model wrote.
   */
  readonly evidence: (call: ToolCall, ctx: PolicyContext) => unknown;
  /** The registry that holds every tool the checks name. */
  readonly registry: ToolRegistry;
}

/** What `createChecks()` returns: the two places where one list of checks plugs into the pipeline. */
export interface Checks {
  /** Goes in the pipeline's `hooks`. Put it first, because a person sees only the question of the first hook that asks. */
  readonly hook: PermissionHook;
  /** Goes in the pipeline's `leases`, for a lease with `requireCheckPass`. */
  readonly checkVerdicts: NonNullable<LeaseConfig["checkVerdicts"]>;
}

/** A check that is ready to run. `tools` holds the registered names. */
interface StartedCheck {
  readonly id: string;
  readonly tools: ReadonlySet<string>;
  readonly runner: CheckRunner;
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
function refuses(finding: Finding): boolean {
  const verdict = verdictOf(finding);
  return verdict !== "YES" && verdict !== "CANNOT_ASSESS";
}

/** A decision of the checks, and its reason with every text of theirs in full. */
interface CheckDecision {
  readonly decision: HookDecision;
  readonly wholeReason: string;
}

function refusalOf(finding: Finding): CheckDecision {
  const { id, result } = finding;
  const what = result.status === "verdict" ? "refused the call" : "gave no verdict, so the call was refused";
  const reasonWith = (words: string) => `The check ${id} ${what}: ${words}`;
  return {
    decision: { decision: "deny", reason: reasonWith(shownReason(result.reason)), rule: ruleOf(finding) },
    wholeReason: reasonWith(result.reason),
  };
}

/** The question about a call that one or more checks can't decide. The page's words come after all of ours. */
function questionOf(undecided: readonly [Finding, ...Finding[]]): CheckDecision {
  const ours: string[] = [];
  const quotations: string[] = [];
  const wholeOurs: string[] = [];
  const wholeQuotations: string[] = [];
  for (const { id, result } of undecided) {
    wholeOurs.push(`The check ${id} can't decide: ${result.reason}`);
    ours.push(`The check ${id} can't decide: ${shownReason(result.reason)}`);
    if (result.status !== "verdict" || result.span === undefined) continue;
    wholeQuotations.push(`Text from the page, quoted by ${id}: "${result.span}"`);
    const { isLeftOut, text } = quotationOf(id, result.span);
    (isLeftOut ? ours : quotations).push(text);
  }
  return {
    decision: { decision: "ask", reason: [...ours, ...quotations].join(" "), rule: ruleOf(undecided[0]) },
    wholeReason: [...wholeOurs, ...wholeQuotations].join(" "),
  };
}

/** Refuses a list that would switch a check off without a word. */
function assertUsable(checks: readonly Check[], registry: ToolRegistry): void {
  const ids = new Set<string>();
  for (const { id, tools } of checks) {
    if (id.trim() === "") throw new PermissionConfigError("createChecks: a check has a blank id");
    if (ids.has(id)) throw new PermissionConfigError(`createChecks: two checks have the id ${id}`);
    ids.add(id);
    if (tools.length === 0) {
      throw new PermissionConfigError(`createChecks: the check ${id} names no tool, so it would never run`);
    }
    const unknown = tools.find((tool) => registry.get(tool) === undefined);
    if (unknown !== undefined) {
      throw new PermissionConfigError(
        `createChecks: the check ${id} names the tool ${unknown}, which isn't registered; register a tool before the checks that cover it`,
      );
    }
  }
}

/**
 * Puts checks in front of tools. A check is a small program that judges one call, and it runs in a process of its own.
 * Give the result's `hook` to the pipeline's `hooks` and its `checkVerdicts` to the pipeline's `leases`.
 *
 * All checks that cover a call run at the same time, once for each decision:
 *
 * - `NO` refuses the call, whatever a lease or a person's earlier answer allows. So does a check that is broken or whose
 *   folder changed.
 * - `CANNOT_ASSESS` asks a person, even when a lease covers the call. A check that runs out of time counts as one that
 *   can't decide. Text that the check quotes is shown with the question, labelled as text from the page.
 * - `YES` leaves the call to the other rules.
 *
 * The checks run again when an approval resumes a paused turn or code call. The person's answer then covers a check that
 * can't decide, and so does an earlier answer for the session. A `NO` still refuses the call. Under
 * `blockingApprovals()`, where the run waits for the answer, the checks don't run again after it.
 *
 * The checks judge every call of a step before the first one runs. Only a call that a lease allowed is judged again right
 * before it runs, so a check doesn't see what an earlier call of the step changed for any other call.
 *
 * It makes one runner for each check at startup, and a change to a check's folder after that refuses the calls it
 * covers. A runner holds no process between runs, so nothing has to be closed. Aborting a turn doesn't stop a check
 * that is running: it ends by itself or at its time limit.
 *
 * It rejects with a `PermissionConfigError` when two checks share an id, an id is blank, or a check names no tool or one
 * that isn't registered. It also rejects with whatever `createRunner` does, as for a file that doesn't exist.
 */
export async function createChecks({ checks, createRunner, evidence, registry }: ChecksOptions): Promise<Checks> {
  assertUsable(checks, registry);
  const canonicalNameOf = (tool: string): string => registry.get(tool)?.canonicalName ?? tool;
  const started: readonly StartedCheck[] = await Promise.all(
    checks.map(async ({ id, file, tools, timeoutMs }) => ({
      id,
      tools: new Set(tools.map(canonicalNameOf)),
      runner: await createRunner({ file, ...(timeoutMs === undefined ? {} : { timeoutMs }) }),
    })),
  );
  // The hooks and the leases of one decision get the same context and call. The call is a key too, because a hook of the
  // app may ask about several calls in one decision.
  const findingsByDecision = new WeakMap<PolicyContext, WeakMap<ToolCall, Promise<readonly Finding[]>>>();

  const judge = async (call: ToolCall, ctx: PolicyContext): Promise<readonly Finding[]> => {
    const tool = canonicalNameOf(call.tool);
    const covering = started.filter(({ tools }) => tools.has(tool));
    if (covering.length === 0) return [];
    const facts = await evidence(call, ctx);
    const input = { call: { tool, input: call.input }, evidence: facts };
    // Copied before the checks run, because the app may change its object while they do.
    const evidenceCopy = isNoted(ctx) ? jsonCopyOf(facts) : undefined;
    const findings = await Promise.all(
      covering.map(async ({ id, runner }) => ({ id, result: await runner.run(input) })),
    );
    if (isNoted(ctx)) noteJudgment(ctx, call, { evidence: evidenceCopy, findings });
    return findings;
  };

  const findingsFor = (call: ToolCall, ctx: PolicyContext): Promise<readonly Finding[]> => {
    const findingsByCall = findingsByDecision.get(ctx) ?? new WeakMap<ToolCall, Promise<readonly Finding[]>>();
    findingsByDecision.set(ctx, findingsByCall);
    const findings = findingsByCall.get(call) ?? judge(call, ctx);
    findingsByCall.set(call, findings);
    return findings;
  };

  const decided = (call: ToolCall, ctx: PolicyContext, { decision, wholeReason }: CheckDecision): HookDecision => {
    noteWholeReason(ctx, call, { shown: decision.reason, whole: wholeReason });
    return decision;
  };

  return {
    async hook(call, ctx) {
      const findings = await findingsFor(call, ctx);
      const refusing = findings.find(refuses);
      if (refusing !== undefined) return decided(call, ctx, refusalOf(refusing));
      const [first, ...others] = findings.filter((finding) => verdictOf(finding) === "CANNOT_ASSESS");
      return first === undefined ? undefined : decided(call, ctx, questionOf([first, ...others]));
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
