/**
 * The harness's types: the settings every turn of a harness shares, and the code calls it runs. A turn can override the
 * model, the system prompt and the tools; what it can't override, such as the registry and the permission pipeline, is
 * fixed here. `H` is the type of the per-turn host context, which reaches a tool's `execute` as `ctx.app` and is in no
 * request, event or saved entry. `createHarness()` lives in its own module, because it binds the code-call runner,
 * which imports these types.
 */
import type { ApprovalCardFields } from "@buildanagent/agent-safety";
import type { Model } from "@buildanagent/gateway";
import type { ApprovalPolicy, PermissionMode, SandboxTier } from "@buildanagent/protocol";
import type {
  ApprovalSigner,
  HandoffCheck,
  HandoffEndListener,
  Interceptors,
  Observer,
  Recheck,
  SignedPendingRequest,
  ToolResult,
} from "@buildanagent/sdk";
import type { Clock } from "@buildanagent/sdk/testing";
import type { AblationConfig } from "./ablation.js";
import type { ContextPolicy } from "./context/types.js";
import type { Skill } from "./extensions/skills.js";
import type { ExtensionLoadedRecord } from "./extensions/types.js";
import type { PermissionPipeline } from "./permissions/types.js";
import type { ReceiptSettings } from "./session/receipt-settings.js";
import type { Session } from "./session/session.js";
import type { ToolRegistry, ToolWrapper, TurnBoundary } from "./tools/types.js";

/** What the session's `env_stamp` records about where the turns run. */
export interface HarnessEnv {
  readonly cwd: string;
  readonly permissionMode: PermissionMode;
  readonly approvalPolicy: ApprovalPolicy;
  readonly sandbox: SandboxTier;
}

/** The call an `approvalCard` function describes. */
export interface CardCall<H = unknown> {
  /** The tool's canonical name. */
  readonly tool: string;
  /** A copy of the input the call would run with once approved. */
  readonly input: unknown;
  /** The host context of the turn, the resume or the code call, or `undefined` without one. */
  readonly hostContext: H | undefined;
}

/**
 * Names the card fields a person sees for one call. Fill them from the call and your own data, never from model text.
 * Return `undefined` for a call that needs no card, such as one that only reads. Return fields for every tool that
 * spends or sends something, because only a card ties the approval to what the person saw.
 */
export type ApprovalCardFunction<H = unknown> = (
  call: CardCall<H>,
) => ApprovalCardFields | undefined | Promise<ApprovalCardFields | undefined>;

/** The options of `createHarness()`. */
export interface HarnessOptions<H = unknown> {
  readonly registry: ToolRegistry;
  /** The model a turn uses unless it names another. */
  readonly model: Model;
  /** The system prompt a turn uses unless it names another. */
  readonly system: string;
  /** What `env_stamp` records. A field left out takes `/`, `default`, `on-request` or `none`. */
  readonly env?: Partial<HarnessEnv>;
  /**
   * The tenant a write acts for: one tenant is one user, so a business key never spans two users. Default `local`,
   * for a host that has one user. `effectScope()` puts it in the scope a guarded write takes.
   */
  readonly tenant?: string;
  /** The harness's version, stamped into each session header. Default `HARNESS_VERSION`. */
  readonly harnessVersion?: string;
  /** A hash of the ablation switches, stamped into each session header. Default `none`, or `ablationHash(ablation)`. */
  readonly ablationHash?: string;
  /**
   * Switches for every removable component of this harness. When set, `createHarness()` validates the configuration,
   * stamps `ablationHash` and `env.sandbox` from it, filters disabled MCP/in-process extension tools, extension
   * records, `turnBoundaries`, `tool_search`, skills, telemetry observers, overflow retries and completion checks.
   * Pass `layers: ablation.context` to `createContextPolicy()` so the policy disables the matching context layers.
   */
  readonly ablation?: AblationConfig;
  /** When set, its gate decides every tool call, and each decision is written to the log. */
  readonly pipeline?: PermissionPipeline;
  /**
   * Hooks that run with the pipeline's gate in every turn, before it for a gate, as `composeInterceptors()` orders
   * them. A code call from `invokeTool()` runs no turn, so they don't see it.
   */
  readonly interceptors?: Interceptors;
  /**
   * The second look of your own gates in `interceptors`, right before a call that a person allowed. Return
   * `"allow"`, or `{ deny: reason }` to stop the call. Set it once here, so that it exists after a restart too: when a
   * turn ends to wait for a person and continues later, a `recheck` that a gate returned is gone.
   *
   * Without this function, a turn in which a gate of yours gives a `recheck` rejects with an `SdkError`, code
   * `invalid_hook_result`, when it would end to ask a person about that call. Nobody is asked, and the call doesn't run.
   * The pipeline's own `recheck` never causes this.
   *
   * It is asked after the pipeline, and only when the pipeline doesn't deny the call. With `blockingApprovals()` in
   * `interceptors`, the turn waits for the answer, so a gate's own `recheck` still works. The gate's is asked first, and
   * either can stop the call. When the gate's denies the call, this one isn't asked. A function that throws stops it as well. Aborting the turn ends the wait for it.
   * Set it beside `blockingApprovals()` too if your app answers the requests that a crash left waiting.
   *
   * A code call and a sandbox rerun run no `interceptors`, so this function isn't asked about them. A rule for those
   * belongs in the pipeline.
   */
  readonly recheck?: Recheck;
  /** The context layers every turn runs through, from `createContextPolicy()`. Without one a turn sends its whole transcript. */
  readonly context?: ContextPolicy;
  /**
   * The extensions this harness runs, as `recordsOf()` or `loadProjectExtensions()` gives them. A turn writes an
   * `extension_loaded` entry for each the session's log does not hold yet, so a session shows which code ran.
   */
  readonly extensionRecords?: readonly ExtensionLoadedRecord[];
  /**
   * The skills the system prompt lists, as `discoverSkills()` gives them. When a successful `read` call opens the whole
   * of one's `SKILL.md`, with no `offset` or `limit`, the turn writes a `skill_loaded` entry. Relative paths in the call
   * resolve against `env.cwd`.
   */
  readonly skills?: readonly Skill[];
  /**
   * Components that change tools between turns, such as an MCP manager. Each turn calls their `beginTurn()` in order
   * before it builds its tools, and writes the notices they return in front of its input, so the model reads what
   * changed and the tools a request sends stay as they are. A resumed turn and a code call run no boundary.
   */
  readonly turnBoundaries?: readonly TurnBoundary[];
  /** Observers that see every event of every turn, after the runner's own. A code call emits no events. */
  readonly observers?: readonly Observer[];
  /** Binds a tool to the turn's host context, such as a write cap. A tool can also read it as `ctx.app`. */
  readonly wrap?: ToolWrapper<H>;
  /**
   * Signs the pauses a turn ends in, with a secret key, such as `hmacSigner()`. `createHarness()` throws for one marked
   * `"Ed25519"`; that kind signs leases.
   */
  readonly signer?: ApprovalSigner;
  /**
   * Describes a call that needs a person's approval. The harness builds an approval card from the fields, signs its
   * hash with the request and stores the card in the `approval_requested` entry. When an approval comes back, it calls
   * the function again before the call runs. If the card then differs, a turn's approval is refused with the cause
   * `card_mismatch` and the call asks again, and a code call's approval throws `approval_refused`. The same happens to
   * an approval signed without a card, and to one signed with a card when the function now returns none. A function
   * that throws or returns fields that fail the card's checks denies the call: nobody is asked, and the reason says
   * that the card could not be built. Its own error goes to a turn's observers as a `hook_error` event, and to
   * `details.error` of a code call's `tool_result` entry. Without this function, requests have no card. A sandbox
   * escalation never has one.
   */
  readonly approvalCard?: ApprovalCardFunction<H>;
  /**
   * Writes a signed receipt for each turn that may have changed something outside or had a call refused, and for each
   * such code call. A receipt is written when its turn ends. A turn that waits for a person has none until then, or
   * until the session goes on without the answer; the log has what already ran. Without this setting there are no
   * receipts, and turns that ran before it was set get none. `createHarness()` throws when its `signer` isn't marked
   * `"Ed25519"` or its `timeoutMs` can't be used.
   */
  readonly receipts?: ReceiptSettings;
  /**
   * Finds out what really happened after a person reports a handoff as finished, for example whether the login that a
   * tool asked for succeeded. It runs when the turn resumes, gets the signed request, the call's input and the host
   * context as `app`, and never runs for a cancelled handoff. The model reads its answer. Without this function, the
   * model reads that nobody confirmed the step.
   */
  readonly checkHandoff?: HandoffCheck;
  /**
   * Hears how each handoff ended, for example to let the agent use the page again: `"confirmed"`, `"not_done"`,
   * `"unknown"`, `"cancelled"` or `"not_asked"`. It gets the host context as `app`. The report comes before the call's
   * result reaches the log. So when the process dies after an answer and before that result, the handoff waits again
   * and its next answer is reported too. Write the function so that a second call does no harm. A turn that dies before
   * it could wait for the person leaves its handoff to the next turn, which reports `"unknown"`, or `"cancelled"` when
   * the latest logged answer is a cancel. A handoff from a code call is `"not_asked"`.
   *
   * Don't start a turn or an `invokeTool()` call on the same session in the function. A code call waits for the
   * function, and an inner call waits for that code call, so neither would end. A turn started there after a crash
   * would report the same handoff again.
   *
   * A function that throws changes nothing for the model. Its error goes to a turn's observers as a `hook_error` event,
   * and to `details.error` of the call's `tool_result` entry for a code call and for a turn that died. That entry stays
   * in the log and `invokeTool()` returns it, so the error's message must hold no secret. The harness sets no time
   * limit, so set your own. An abort ends the wait, and nobody hears of a failure after it, so catch your own errors.
   * Nothing is reported for a session that you give up. After any checkout, also one to the current head, a handoff
   * from before it is reported only if somebody still answers it.
   */
  readonly onHandoffEnd?: HandoffEndListener;
  /**
   * Hears of a log entry that couldn't be written after its turn had ended, for example because the disk is full. The
   * turn stays `done`, and `runTurn()` returns its result as usual. `entry` is the type of the lost entry. Today that is
   * only `"completion_check"`, but expect further values. Without this function, nobody hears of it. A failure of
   * receipts goes to `receipts.onError` instead.
   *
   * The harness doesn't wait for the function and ignores its errors.
   */
  readonly onLogError?: (
    error: unknown,
    // `string & {}` allows further values and keeps the known ones in an editor's suggestions.
    failure: { readonly sessionId: string; readonly entry: "completion_check" | (string & {}) },
  ) => void;
}

/** A tool call that the host's own code makes with `Harness.invokeTool()`, with no model step. */
export interface CodeCall<H = unknown> {
  /** The tool's name or alias in the registry. */
  readonly tool: string;
  /** The input the tool runs with. It is recorded and hashed as given, so it must have a canonical JSON form. */
  readonly input: unknown;
  /**
   * The host context the tool runs with, as `ctx.app`. A call that asks for a person binds a MAC of it into the signed
   * request, so `Approvals.resolve()` runs the call only when it is given the same host context.
   */
  readonly hostContext?: H;
  /**
   * The call id of an earlier code call that this one undoes. The earlier call must have run, and this call must reach
   * an effect key of its own. The `code_call` entry records the link.
   */
  readonly compensates?: string;
  /**
   * Aborts the call. An abort before the call writes nothing. An abort before an allowed tool starts ends the call
   * `not_run`, unless your `wrap` never calls the tool. After that, the tool gets the abort through `ctx.signal`.
   */
  readonly signal?: AbortSignal;
  /** The clock of the entries, the signed request and the tool's `ctx.clock`. Default the system clock. */
  readonly clock?: Clock;
  /**
   * Makes the ids of the entries, the call, the signed request and a handoff (`ctx.handoffId()`). Default
   * `crypto.randomUUID()`.
   */
  readonly newId?: () => string;
}

/**
 * What a code call ended in.
 *
 * - `done`: the tool ran, or your `wrap` ended without calling it, for example at a stop. `result` is the whole of
 *   what came back, with a write outcome's sentence in front of its content, even when the call's `tool_result` entry
 *   holds it capped.
 * - `denied`: the permission pipeline or a person refused the call. The tool never ran.
 * - `not_run`: the call was allowed, but its tool never started, although your `wrap` called it or there is none.
 *   `reason` is `stopped` when the call's `signal` came first, and `input_not_saved` when the harness writes receipts
 *   and couldn't save the input that your `wrap` changed.
 * - `awaiting_approval`: a person must answer `pending` through `Approvals.resolve()`. It has no `entryId`.
 *
 * `entryId` is the id of the call's `tool_result` entry. `effectKey` is the call's effect identity: from the tool's
 * business key when it declares one, and otherwise from the call id, which is the id of the call's `code_call` entry.
 */
export type CodeCallResult =
  | {
      readonly status: "done";
      readonly callId: string;
      readonly result: ToolResult<unknown>;
      readonly entryId: string;
      readonly effectKey: string;
    }
  | { readonly status: "denied"; readonly callId: string; readonly reason: string; readonly entryId: string }
  | {
      readonly status: "not_run";
      readonly callId: string;
      readonly reason: "stopped" | "input_not_saved";
      readonly entryId: string;
    }
  | {
      readonly status: "awaiting_approval";
      readonly callId: string;
      readonly pending: SignedPendingRequest;
      readonly effectKey: string;
    };

/** A harness: its options with the defaults filled in. */
export interface Harness<H = unknown> extends HarnessOptions<H> {
  readonly env: HarnessEnv;
  readonly tenant: string;
  readonly harnessVersion: string;
  readonly ablationHash: string;
  /**
   * Runs a tool call that the host's own code chose, through the same permission pipeline, signed pause and log as a
   * call the model makes, with no model call. The session must be open with its lock.
   *
   * The call's own entries start with a `code_call` entry, then the pipeline's `permission_decision`. Before them it
   * writes what the session lacks: a new session's header and environment stamp, and a result for each earlier code
   * call a crash left open.
   *
   * The call ends one of four ways:
   *
   * - An allow runs the tool through the harness's `wrap` with `call.hostContext`, writes its `tool_result` and returns
   *   `done`. The harness's `context` policy caps the stored result, and the store's entry bound cuts it to fit, with
   *   its outcome kept.
   * - A stop, or a changed input that can't be saved, before the tool starts keeps it from starting. The call then
   *   writes an error `tool_result` and returns `not_run`. When that entry can't be written either, it rejects with the
   *   store's error, and the session's next code call records the outcome as unknown. A `wrap` that never called the
   *   tool may have done the work itself, so its call returns `done`, and a write whose `wrap` threw is `unknown`.
   * - A deny writes an error `tool_result` and returns `denied`.
   * - An ask that no sticky allowance covers writes an `approval_requested` entry, signed as `createPendingRequest()`
   *   signs it, and returns `awaiting_approval`. `Approvals.resolve()` answers it.
   *
   * A code call runs no turn, so the harness's `interceptors` and `observers` don't see it. Put a guard that must cover
   * code calls in the pipeline's hooks, which see `initiator: "code"`, or in `wrap`.
   *
   * It throws before it writes anything:
   *
   * - `invalid_code_call` for a tool the registry lacks or that runs on the client, an input or host context with no
   *   canonical JSON form, a business key that fails, a harness with no permission pipeline, or a compensation that
   *   names no code call that ran or would share that call's effect key.
   * - `approval_unavailable` for a harness with no signer.
   * - The signal's reason for a signal aborted before the call starts.
   */
  invokeTool(this: Harness<H>, session: Session, call: CodeCall<H>): Promise<CodeCallResult>;
}
