/**
 * `createPermissionPipeline()`: one ordered, deny-first decision for every tool call. The order is hooks, deny rules,
 * leases, ask rules, the mode, allow rules, the host callback and then the no-match default. A deny at any step ends
 * the decision, and the pipeline fails closed: anything it can't read or run is a denial.
 */
import type { PermissionDecisionEntry } from "@buildanagent/protocol";
import { type ConfirmDecision, canonicalInputHash, type Recheck, type ToolCallEvent } from "@buildanagent/sdk";
import type { ToolRegistry } from "../tools/types.js";
import { noteDecision } from "./decision-notes.js";
import { PermissionConfigError } from "./errors.js";
import { failureReporter, LeaseApproval, type LeasedCall, LeaseEvaluator, type RunReportingFailure } from "./leases.js";
import { markAnswered, needsPersonsYes } from "./needs-persons-yes.js";
import { isUnconditional, permits, restricts, type Target, targetOf, toolMatches } from "./rules.js";
import { answerOf, type GivenAnswer, withOnPersonAsked } from "./sdk-links.js";
import { shadowWrapper } from "./shadow.js";
import type {
  Decision,
  PermissionConfig,
  PermissionHook,
  PermissionPipeline,
  PolicyContext,
  PolicyInput,
  PolicySession,
  Rule,
  ToolCall,
  WebAccessReader,
} from "./types.js";
import { hasWebCondition, type WebCall, WebPatterns, webCallOf } from "./web.js";

const DEFAULT_EDIT_TOOLS = ["write", "edit", "multi_edit", "apply_patch"];
const DEFAULT_READ_ONLY_TOOLS = ["read", "grep", "glob"];
const DECISIONS: readonly string[] = ["allow", "deny", "ask"];

const deny = (reason: string, rule?: string, by?: string): Decision => ({
  decision: "deny",
  reason,
  ...(rule === undefined ? {} : { rule }),
  ...(by === undefined ? {} : { by }),
});

const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** What a decision came to. `leased` is set only when leases approved the call, even if they counted nothing. */
interface RecordedDecision {
  readonly decision: Decision;
  readonly leased: LeasedCall | undefined;
}

/** What one decision brings to the leases: the counts it takes the place of, and its one report of a failure. */
interface LeaseContext {
  readonly earlier: LeasedCall | undefined;
  readonly runReportingFailure: RunReportingFailure;
}

/** What `gate()` is given: a function that says what a decision on a call may read. */
type GateContext = Parameters<PermissionPipeline["gate"]>[0];

/** A gate's answer before a `confirm` is added to it. An ask or a deny is also what a `confirm` may return. */
type GateAnswer = ConfirmDecision | { readonly decision: "allow"; readonly reason: string };

class Pipeline implements PermissionPipeline {
  readonly #config: PermissionConfig;
  readonly #registry: ToolRegistry;
  /** Set only when the host both supplied leases and enabled them. */
  readonly #leases: LeaseEvaluator | undefined;
  readonly #webPatterns = new WebPatterns();
  #wrapped = false;

  constructor(config: PermissionConfig, registry: ToolRegistry) {
    this.#config = config;
    this.#registry = registry;
    this.#leases =
      config.leasesEnabled === true && config.leases !== undefined ? new LeaseEvaluator(config.leases) : undefined;
    this.#checkWebConditions();
    this.#checkAllowRules();
  }

  /** Reads every rule's web conditions once, so a mistyped host is an error here and not a rule that never matches. */
  #checkWebConditions(): void {
    const { deny: denyRules = [], ask = [], allow = [] } = this.#config;
    for (const rule of [...denyRules, ...ask, ...allow]) this.#webPatterns.conditionsOf(rule);
  }

  /** A rule that allows every call to a registered tool leaves the host callback nothing to decide for that tool. */
  #checkAllowRules(): void {
    if (this.#config.hostCallback === undefined) return;
    (this.#config.allow ?? []).forEach((rule, index) => {
      if (!isUnconditional(rule)) return;
      const shadowed = this.#registry.list().find((tool) => toolMatches(rule.tool, this.#namesOf(tool.canonicalName)));
      if (shadowed !== undefined) {
        throw new PermissionConfigError(
          `allow[${index}] allows every call to ${shadowed.canonicalName}, so the host callback could never decide one; narrow the rule with paths, a commandPrefix or a web condition, or remove it`,
        );
      }
    });
  }

  #namesOf(tool: string): string[] {
    const registered = this.#registry.get(tool);
    if (registered === undefined) return [tool];
    return registered.alias === undefined ? [registered.canonicalName] : [registered.canonicalName, registered.alias];
  }

  async decide(call: ToolCall, input: PolicyInput): Promise<Decision> {
    return (await this.#decideAndRecord(call, async () => input)).decision;
  }

  /**
   * Decides a call and writes its entry. `earlier` is what leases counted when they approved the same call before. This
   * decision takes the place of that one, so those counts are given back once this one has taken any of its own. When
   * `readInput` or the write to the log fails, it gives back the counts of both decisions and throws.
   */
  async #decideAndRecord(
    call: ToolCall,
    readInput: () => Promise<PolicyInput>,
    earlier?: LeasedCall,
  ): Promise<RecordedDecision> {
    const { mode, policyVersion } = this.#config;
    const runReportingFailure = this.#failureReporterFor(call.tool);
    const hashed = await this.#hash(call.input);
    let ctx: PolicyContext;
    let settled: Decision | LeaseApproval;
    try {
      // A new object for each decision, because `createChecks()` keeps the results of a decision under it.
      ctx = { ...(await readInput()), mode, policyVersion };
      settled =
        hashed.error === undefined
          ? await this.#settle(call, ctx, { earlier, runReportingFailure })
          : deny(hashed.error, "unreadable_call");
    } finally {
      await earlier?.giveBack(runReportingFailure);
    }
    const { decision, leased } = settled instanceof LeaseApproval ? settled : { decision: settled, leased: undefined };
    try {
      await this.#record(call, ctx, decision, hashed.hash);
    } catch (error) {
      await leased?.giveBack(runReportingFailure);
      throw error;
    }
    return { decision, leased };
  }

  /** The hash of an input. One with no canonical form can't be compared on resume, so it is denied under a marker hash. */
  async #hash(value: unknown): Promise<{ hash: string; error?: string }> {
    try {
      return { hash: await canonicalInputHash(value) };
    } catch (error) {
      return {
        hash: await canonicalInputHash("unhashable"),
        error: `the input could not be checked: ${describe(error)}`,
      };
    }
  }

  /** `#evaluate()` with a failure turned into a denial, which is logged like any other decision. */
  async #settle(call: ToolCall, ctx: PolicyContext, leaseContext: LeaseContext): Promise<Decision | LeaseApproval> {
    try {
      if (ctx.mode === "shadow" && !this.#wrapped) {
        return deny(
          "shadow mode needs the tools wrapped by this pipeline's shadowWrapper(), so the call was refused",
          "shadow_unwrapped",
        );
      }
      return await this.#evaluate(call, ctx, leaseContext);
    } catch (error) {
      const rule = error instanceof PermissionConfigError ? "invalid_config" : "evaluation_failed";
      return deny(`the call could not be decided, so it was refused: ${describe(error)}`, rule);
    }
  }

  shadowWrapper(session: PolicySession): ReturnType<PermissionPipeline["shadowWrapper"]> {
    this.#wrapped = true;
    return shadowWrapper(session, this.#config.mode);
  }

  gate(context: GateContext): ReturnType<PermissionPipeline["gate"]> {
    return {
      beforeToolCall: async (event) => {
        const { answer, leased } = await this.#decideForGate(event, context);
        if (answer.decision === "deny") return answer;
        let lastLeased: LeasedCall | undefined = leased;
        const giveBackCounts = async (): Promise<void> => {
          const given = lastLeased;
          lastLeased = undefined;
          await given?.giveBack(this.#failureReporterFor(event.tool));
        };
        const recheck: Recheck = async (request, input) => {
          // They are given back already, unless an app's own gate rebuilt this allow and lost its link to the SDK.
          await giveBackCounts();
          return this.#decideAfterAnswer({ ...event, input }, context, answerOf(request));
        };
        if (answer.decision === "ask" || leased === undefined) return { ...answer, recheck };
        const allow = {
          ...answer,
          recheck,
          // An earlier call of the step may have changed what the lease rests on, such as a price.
          confirm: async (): Promise<ConfirmDecision | undefined> => {
            const second = await this.#decideForGate(event, context, lastLeased);
            lastLeased = second.leased;
            return second.answer.decision === "allow" ? undefined : second.answer;
          },
        };
        // The lease doesn't decide a call that a person is asked about, so it gives its counts back at once.
        return withOnPersonAsked(allow, giveBackCounts);
      },
    };
  }

  /** Decides the call again after an answer allowed it, whichever gate asked. Only a deny then stops the call. */
  async #decideAfterAnswer(
    approvedEvent: ToolCallEvent,
    context: GateContext,
    answer: GivenAnswer | undefined,
  ): Promise<"allow" | { deny: string }> {
    const second = await this.#decideForGate(approvedEvent, async (event) =>
      markAnswered(event, await context(event), answer),
    );
    return second.answer.decision === "deny" ? { deny: second.answer.reason } : "allow";
  }

  #failureReporterFor(tool: string): RunReportingFailure {
    return failureReporter(this.#config.leases, this.#namesOf(tool)[0] ?? tool);
  }

  /** Decides a call for `gate()`. A decision that throws has given back its counts, and refuses the call. */
  async #decideForGate(
    event: ToolCallEvent,
    context: GateContext,
    earlier?: LeasedCall,
  ): Promise<{ readonly answer: GateAnswer; readonly leased?: LeasedCall | undefined }> {
    const call: ToolCall = { callId: event.callId, tool: event.tool, input: event.input, initiator: "model" };
    try {
      const { decision, leased } = await this.#decideAndRecord(call, async () => context(event), earlier);
      const { decision: kind, reason } = decision;
      if (kind === "ask") return { answer: { decision: kind, reason, policyVersion: this.#config.policyVersion } };
      return { answer: { decision: kind, reason }, leased };
    } catch (error) {
      const reason = `the permission check failed, so the call was refused: ${describe(error)}`;
      return { answer: { decision: "deny", reason } };
    }
  }

  async #record(call: ToolCall, ctx: PolicyContext, decision: Decision, inputHash: string): Promise<void> {
    const entry: PermissionDecisionEntry = {
      type: "permission_decision",
      callId: call.callId,
      tool: this.#registry.get(call.tool)?.canonicalName ?? call.tool,
      decision: decision.decision,
      ...(decision.rule === undefined ? {} : { rule: decision.rule }),
      ...(decision.by === undefined ? {} : { by: decision.by }),
      policyVersion: ctx.policyVersion,
      inputHash,
    };
    noteDecision(entry, decision.reason, ctx, call);
    await ctx.session.append(entry);
  }

  /** What the host's function for the tool says the call reaches on the web, compared with every rule for the tool. */
  async #webCallOf(names: readonly string[], call: ToolCall, ctx: PolicyContext): Promise<WebCall | undefined> {
    const readers: Readonly<Record<string, WebAccessReader>> = this.#config.webAccess ?? {};
    const name = names.find((candidate) => Object.hasOwn(readers, candidate));
    const web = await webCallOf(name === undefined ? undefined : readers[name], call, ctx);
    const { deny: denyRules = [], ask = [], allow = [] } = this.#config;
    const mayApply = (rule: Rule) => hasWebCondition(rule) && toolMatches(rule.tool, names);
    web?.judge(
      { restricting: [...denyRules, ...ask].filter(mayApply), permitting: allow.filter(mayApply) },
      this.#webPatterns,
    );
    return web;
  }

  async #evaluate(
    call: ToolCall,
    ctx: PolicyContext,
    { earlier, runReportingFailure }: LeaseContext,
  ): Promise<Decision | LeaseApproval> {
    const names = this.#namesOf(call.tool);
    const target = targetOf(names, call.input, await this.#webCallOf(names, call, ctx));
    const hook = await this.#runHooks(call, ctx);
    if (hook?.decision === "deny") return hook;
    const denied = this.#firstMatch("deny", this.#config.deny, target);
    if (denied !== undefined) return denied;
    // Read-only mode is a limit, so no approval may widen it.
    const readOnly = ctx.mode === "read_only" ? this.#byMode(target, ctx.mode) : undefined;
    if (readOnly?.decision === "deny") return readOnly;
    // Nothing runs in shadow mode, so a question to a person would have no call to wait for.
    const shadow = ctx.mode === "shadow";
    const wasOverLimit = target.web?.isOverLimit;
    const leases = await this.#leases?.open(call, ctx, target, runReportingFailure);
    // The leases' hosts count too. When they take the call over the limit, a deny rule may apply that didn't before.
    const deniedNow =
      target.web?.isOverLimit === wasOverLimit ? undefined : this.#firstMatch("deny", this.#config.deny, target);
    if (deniedNow !== undefined) return deniedNow;
    // A lease's refusal is a deny like any other, so it comes before a hook's question. Its approval comes after.
    const refused = await leases?.refusal();
    if (refused !== undefined) return refused;
    if (hook !== undefined && !shadow) return hook;
    const approved = shadow ? undefined : await leases?.approval(earlier);
    if (approved !== undefined) return approved;
    const asked = shadow ? undefined : this.#firstMatch("ask", this.#config.ask, target);
    if (asked === undefined) return this.#afterAskRules(call, ctx, target);
    if (target.web?.isOverLimit !== true) return asked;
    // Over the limit, the ask rule may not match at all, so it must not replace a refusal that would come after it.
    const otherwise = await this.#afterAskRules(call, ctx, target);
    return otherwise.decision === "deny" ? otherwise : asked;
  }

  /** The decision on a call that no deny rule, lease or ask rule settles. */
  async #afterAskRules(call: ToolCall, ctx: PolicyContext, target: Target): Promise<Decision> {
    return (
      this.#byMode(target, ctx.mode) ??
      this.#byAllowRule(target) ??
      (await this.#byHostCallback(call, ctx)) ??
      this.#noMatch(call, ctx)
    );
  }

  /** Runs every hook in order. The first deny ends the run of hooks, and the first ask is held in case a later step denies. */
  async #runHooks(call: ToolCall, ctx: PolicyContext): Promise<Decision | undefined> {
    let held: Decision | undefined;
    for (const [index, hook] of (this.#config.hooks ?? []).entries()) {
      const result = await this.#runHook(hook, index, call, ctx);
      if (result?.decision === "deny") return result;
      held ??= result;
    }
    return held;
  }

  async #runHook(hook: PermissionHook, index: number, call: ToolCall, ctx: PolicyContext) {
    const rule = `hook[${index}]`;
    try {
      const result = await hook(call, ctx);
      if (result === undefined) return undefined;
      const { decision, reason } = result as { decision?: unknown; reason?: unknown };
      if ((decision !== "deny" && decision !== "ask") || typeof reason !== "string") {
        return deny(`${rule} returned ${JSON.stringify(decision)}, and a hook may only deny or ask`, rule, "hook");
      }
      return { decision, reason, rule: result.rule ?? rule, by: "hook" } satisfies Decision;
    } catch (error) {
      return deny(`${rule} failed, so the call was refused: ${describe(error)}`, rule, "hook");
    }
  }

  #firstMatch(list: "deny" | "ask", rules: readonly Rule[] | undefined, target: Target): Decision | undefined {
    const index = (rules ?? []).findIndex((rule) => restricts(rule, target));
    const rule = rules?.[index];
    if (rule === undefined) return undefined;
    return { decision: list, reason: rule.reason ?? `${list}[${index}] matched`, rule: `${list}[${index}]` };
  }

  #byMode(target: Target, mode: PermissionConfig["mode"]): Decision | undefined {
    const named = (tools: readonly string[]) => tools.some((tool) => toolMatches(tool, target.names));
    const allow = (): Decision => ({
      decision: "allow",
      reason: `${mode} mode allows this`,
      rule: `mode:${mode}`,
      by: "mode",
    });
    if (mode === "bypass" || mode === "shadow") return allow();
    if (mode === "accept_edits") return named(this.#config.editTools ?? DEFAULT_EDIT_TOOLS) ? allow() : undefined;
    if (mode !== "read_only") return undefined;
    return named(this.#config.readOnlyTools ?? DEFAULT_READ_ONLY_TOOLS)
      ? allow()
      : deny("read_only mode allows only read-only tools", "mode:read_only", "mode");
  }

  #byAllowRule(target: Target): Decision | undefined {
    const rules = this.#config.allow ?? [];
    const index = permits(rules, target);
    const rule = index === undefined ? undefined : rules[index];
    if (index === undefined || rule === undefined) return undefined;
    if (this.#config.hostCallback !== undefined && isUnconditional(rule)) {
      throw new PermissionConfigError(`allow[${index}] allows every call to a tool the host callback should decide`);
    }
    return { decision: "allow", reason: rule.reason ?? `allow[${index}] matched`, rule: `allow[${index}]` };
  }

  async #byHostCallback(call: ToolCall, ctx: PolicyContext): Promise<Decision | undefined> {
    const callback = this.#config.hostCallback;
    if (callback === undefined) return undefined;
    try {
      const result = await callback(call, ctx);
      if (!DECISIONS.includes(result?.decision) || typeof result.reason !== "string") {
        return deny(
          "the host callback returned something that is not a decision, so the call was refused",
          "host_callback",
          "host",
        );
      }
      return { ...result, by: result.by ?? "host" };
    } catch (error) {
      return deny(`the host callback failed, so the call was refused: ${describe(error)}`, "host_callback", "host");
    }
  }

  /** Asks when a person can answer, and also when one has: the yes they gave then covers the question. */
  #noMatch(call: ToolCall, ctx: PolicyContext): Decision {
    return this.#config.interactive || needsPersonsYes(call, ctx)
      ? { decision: "ask", reason: "No rule covers this call, so a person decides.", rule: "no_match" }
      : deny("No rule covers this call and nobody can be asked, so it is refused.", "no_match");
  }
}

/**
 * Creates the pipeline. It throws a `PermissionConfigError` when an allow rule covers every call to a registered tool
 * while a host callback is set, and when any rule has a bad web condition: a host, URL pattern, method or partition
 * that is not one, or an empty list of them.
 *
 * With no host callback, a call that no rule settles asks when `interactive` is true and is denied when it is false.
 */
export function createPermissionPipeline(config: PermissionConfig, registry: ToolRegistry): PermissionPipeline {
  return new Pipeline(config, registry);
}
