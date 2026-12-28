/** The types of `@buildanagent/harness/permissions`. */
import type { SignatureVerifier, SignedCapabilityLease } from "@buildanagent/agent-safety";
import type { PermissionDecisionEntry, PermissionMode, SessionEntry, ShadowCallEntry } from "@buildanagent/protocol";
import type { Interceptors, ToolCallEvent, ToolDefinition } from "@buildanagent/sdk";
import type { RegisteredTool } from "../tools/types.js";

export type { PermissionMode };

/** The entries the permission code writes. The session's store fills in the id, parent, sequence, time and origin. */
export type RecordedEntry = PermissionDecisionEntry | ShadowCallEntry;

/** The part of a session the permission code needs: somewhere to append the entries it writes. */
export interface PolicySession {
  /** Appends one entry to the session's log. A rejection fails the call that wrote it, so nothing runs unrecorded. */
  append(entry: RecordedEntry): Promise<unknown>;
}

/**
 * A rule that matches tool calls. `tool` is a name or alias (a `*` in a string matches any run of characters) or a
 * `RegExp` tested against the name and the alias. `paths` are globs (`*`, `**`, `?`) matched against the path
 * fields of the input, and `commandPrefix` is the leading words of a shell command. `hosts`, `urlPatterns`, `methods`
 * and `partition` are matched against the call's web access, which the config's `webAccess` function for the tool
 * gives. A rule with none of these covers every call to the tool.
 *
 * An allow rule matches only when every URL of the call meets its conditions and every value it names is known. A deny
 * or ask rule matches when any URL does. A value it names that is unknown counts as met, so a call can't escape a
 * restriction by hiding one. A tool that `webAccess` declares `not_web` meets no web condition of either kind. An empty
 * list of hosts, URL patterns or methods is a configuration error.
 */
export interface Rule {
  readonly tool: string | RegExp;
  readonly paths?: readonly string[];
  readonly commandPrefix?: readonly string[];
  /**
   * Hosts. `www.example.com` matches that host alone, and `*.example.com` matches `example.com` and every host below
   * it. In an allow rule, a host covers `http` and `https` on their default ports, and another port is written out, as
   * in `www.example.com:8443`. In a deny or ask rule, a host covers every scheme and every port, even when it is
   * written with one.
   */
  readonly hosts?: readonly string[];
  /**
   * URL patterns, each a full URL such as `https://www.example.com/products/*`. Its host follows the rules of `hosts`,
   * and a `*` after the host matches any text, slashes included. An allow pattern therefore also matches deeper paths:
   * `/products/*` covers `/products/1/delete`. An allow pattern matches its own scheme alone, and must match the path
   * and the query. It never matches a path that servers read in different ways: one with an encoded slash, with a
   * segment that starts with `..;`, or that still holds an encoded dot, slash or percent sign once it is decoded.
   *
   * A deny or ask pattern for `http` or `https` covers both. It matches in any letter case, and however the path is
   * encoded, with repeated slashes, dot segments, or a `;x`, dots, spaces or control characters after a segment name.
   * A slash at the end makes no difference, so `/admin/*` also covers `/admin`. A pattern with no query matches
   * whatever the query of the address is. One with a query matches when the address has every part it names, in any
   * order and among any others. There `name` and `name=` are the same, and a `;` may stand for `&`.
   *
   * With nothing after the host, a deny or ask pattern covers the whole site, and an allow pattern only the home page.
   *
   * When the addresses of one call hold more than 65,536 characters together, or take too much work to compare, every
   * deny or ask pattern for any of their hosts matches. No allow rule with a web condition then does.
   */
  readonly urlPatterns?: readonly string[];
  /** HTTP methods, in any letter case. */
  readonly methods?: readonly string[];
  /** The browser partition the call runs in: `public`, with no sign-in, or `auth`, signed in. */
  readonly partition?: WebPartition;
  /** What the model and the approver read when this rule decides. */
  readonly reason?: string;
}

/** A browser partition: `public` holds no sign-in, and `auth` holds the user's signed-in sessions. */
export type WebPartition = "public" | "auth";

/** What one call reaches on the web. Leave out a value you can't tell: a missing value never grants a permission. */
export interface WebAccess {
  /** Every absolute URL the call sends a request to. */
  readonly urls: readonly string[];
  readonly method?: string;
  readonly partition?: WebPartition;
}

/**
 * Says what a call reaches on the web, or `"not_web"` for a tool that never uses it. The pipeline trusts the answer, so
 * derive it the way the tool itself picks its address, and never from what the model says about the call.
 */
export type WebAccessReader = (
  call: ToolCall,
  ctx: PolicyContext,
) => WebAccess | "not_web" | Promise<WebAccess | "not_web">;

/** One tool call to decide. `initiator` is `code` for a call the host's own code chose to make. */
export interface ToolCall {
  readonly callId: string;
  readonly tool: string;
  readonly input: unknown;
  readonly initiator: "model" | "code";
}

/** What a decision may read: the session, the turn's host context and the session's entries. */
export interface PolicyInput {
  readonly session: PolicySession;
  readonly hostContext: unknown;
  readonly entries: readonly SessionEntry[];
  /**
   * Which session the call belongs to. A lease needs it, with `entries`, to count a call once however often it is
   * decided. Without it, each `decide()` that a lease approves takes a count. `gate()` takes one count for a call even
   * without it.
   */
  readonly sessionScope?: SessionScope;
}

/** A session and the branch its log is on. A fork, a revert or a checkout changes the session or the branch. */
export interface SessionScope {
  readonly tenant: string;
  readonly userId: string;
  readonly sessionId: string;
  readonly branch: string;
}

/** What a hook or the host callback receives: `PolicyInput` plus the pipeline's own mode and policy version. */
export interface PolicyContext extends PolicyInput {
  readonly mode: PermissionMode;
  readonly policyVersion: string;
}

/** What a hook may return: a refusal or a question, never an allow. */
export interface HookDecision {
  readonly decision: "deny" | "ask";
  readonly reason: string;
  readonly rule?: string;
}

/** A hook that can deny or ask about a call and cannot allow it, by type and at run time. */
export type PermissionHook = (call: ToolCall, ctx: PolicyContext) => Promise<HookDecision | undefined>;

/** The pipeline's decision on one call. */
export interface Decision {
  readonly decision: "allow" | "deny" | "ask";
  readonly reason: string;
  /**
   * The rule that decided, such as `deny[0]`, `mode:bypass`, `lease:<leaseId>` or `no_match`, or the one a hook named.
   */
  readonly rule?: string;
  /** Who decided, when it was not a rule: `hook`, `mode`, `lease`, or what the host callback gave. */
  readonly by?: string;
}

/** One call to count against a lease's daily limit. */
export interface LeaseOperation {
  readonly leaseId: string;
  /** When the lease ends, as signed. Counts are kept for each id and end, so a lease signed again starts its own. */
  readonly expiresAt: string;
  /** The UTC date the call is counted on, such as `2026-12-24`. */
  readonly day: string;
  /** How many calls the lease approves on one day. */
  readonly limit: number;
  /** The same each time one call is decided, and different for any two calls. */
  readonly callKey: string;
  /** The id of the decision that counts the call. Each has its own, so a decision takes back only its own count. */
  readonly decisionId: string;
}

/** What counting an operation gave: `used_up` when the day's limit is reached and the call was not counted before. */
export type LeaseReservation = "reserved" | "used_up";

/**
 * Where leases keep their daily counts and their revocations. Every process that decides calls under the same leases
 * must share one store. When a method rejects, the lease neither approves nor refuses the call, which leaves the
 * decision to the remaining rules and the mode.
 */
export interface LeaseStore {
  /**
   * Counts the operation if fewer than `limit` calls are counted on its day. A call the lease has already counted, on
   * any day, gets `reserved` again and takes nothing more. It must be atomic: of many calls that arrive together, in
   * any process, no more than `limit` may be counted, and one call is counted once. After `deleteExpired()` has
   * deleted the lease's counts, it answers `used_up`.
   */
  reserveOperation(operation: LeaseOperation): Promise<LeaseReservation>;
  /**
   * Takes back what `reserveOperation()` counted for this operation's `decisionId`. A call that another decision
   * counted too stays counted. It must be atomic, and undoing an operation twice, or one never counted, changes
   * nothing.
   *
   * The pipeline calls it when a lease has counted a call, or may have, and the lease then doesn't approve it after all.
   * That happens when another lease refuses the call, when a lease is revoked or expires after the count, and when the
   * store fails while it counts or is asked again. One lease alone is enough for the last two. It is also called when
   * the session's log refuses the entry of a decision that the lease made, because the call then doesn't run. And it is
   * called after the second decision on a call, for the counts of the first. The second has then taken its own under the
   * same `callKey`, so a lease that still covers the call keeps it counted. Last, it is called as soon as another gate
   * has a person asked about the call, because the lease then doesn't decide it.
   */
  undoReservation(operation: LeaseOperation): Promise<void>;
  /** Whether `reserveOperation()` would answer `reserved` now. It counts nothing. */
  hasRoom(operation: LeaseOperation): Promise<boolean>;
  /** Revokes the lease for good. Once it resolves, `isRevoked()` is true in every process that shares the store. */
  revokeLease(leaseId: string): Promise<void>;
  /** Whether the lease was revoked. */
  isRevoked(leaseId: string): Promise<boolean>;
  /**
   * Deletes the counts of every lease whose `expiresAt` is at or before `now`. It keeps every revocation, and enough to
   * answer `used_up` if a process whose clock runs behind still uses the lease. The pipeline calls it at most once an
   * hour and does not wait for it, and a failure changes no decision.
   */
  deleteExpired(now: Date): Promise<void>;
}

/** The highest price of one unit that a call would pay. */
export interface UnitPrice {
  readonly amount: number;
  /** The ISO 4217 code of the currency. A lease's cap is in US dollars, so it is met only by `USD`. */
  readonly currency: string;
}

/** What a check says about one call. */
export type CheckVerdict = "YES" | "NO" | "CANNOT_ASSESS";

/** Where a failure that `onError` in `LeaseConfig` hears of came from. */
export interface LeaseFailure {
  /** What failed: a call to the lease store, or one of the app's functions. */
  readonly source: "store" | "unitPrice" | "checkVerdicts";
  /** The name of the tool whose call was being decided. */
  readonly tool: string;
  /** The lease that was being judged. Left out when the store failed to delete the counts of expired leases. */
  readonly leaseId?: string;
}

/** The leases a pipeline may use, and what it needs to judge a call against them. */
export interface LeaseConfig {
  /** The signed leases, as stored. Each is verified for every decision, so twice for a call `gate()` allows by one. */
  readonly signed: readonly SignedCapabilityLease[];
  /**
   * What checks the leases' signatures: a signer that holds their keys, or the check-only half from
   * `ed25519Verifier()`. The pipeline never signs with it, so public keys alone are enough.
   */
  readonly signer: SignatureVerifier;
  /** Where daily counts and revocations are kept. */
  readonly store: LeaseStore;
  /**
   * Gives the unit price a call would pay, or `undefined` when it isn't known. A lease with a price limit approves
   * nothing without it. The pipeline trusts the answer, so read the price from the shop or your own records, and never
   * from the call's input or other text the model wrote.
   *
   * For a call that a lease allowed, `gate()` asks again right before the call runs. The price can still change after
   * that, so have a tool that buys send the shop the price it expects, if the shop accepts one.
   */
  readonly unitPrice?: (call: ToolCall, ctx: PolicyContext) => UnitPrice | undefined | Promise<UnitPrice | undefined>;
  /**
   * Gives the verdict of each check in `required` for this call, by check id. A lease with `requireCheckPass` approves
   * nothing without it, and needs `YES` from every check it names. For a call that a lease allowed, `gate()`
   * asks again right before the call runs. `createChecks()` makes this function.
   */
  readonly checkVerdicts?: (
    call: ToolCall,
    required: readonly string[],
    ctx: PolicyContext,
  ) => Readonly<Record<string, CheckVerdict>> | Promise<Readonly<Record<string, CheckVerdict>>>;
  /**
   * Receives the error when a call to `store` fails, as with a folder that can't be used or a damaged record, or when
   * `unitPrice` or `checkVerdicts` throws, rejects or returns `null`. It hears of the first failure of each decision, and
   * of no other in that decision. `failure` holds no signature, key or tool input. `error` is the original, so it holds
   * whatever the failing code put in it. The pipeline doesn't await a promise this function returns and ignores its
   * failure, so it changes no decision. Its synchronous work does hold up the decision.
   *
   * Default ignores the error, so a failure is then silent. While the store fails, the lease approves nothing and its
   * `denyTools` refuses nothing.
   */
  readonly onError?: (error: unknown, failure: LeaseFailure) => void;
  /** The clock that expiry and the UTC day are read from. Default the system clock. */
  readonly clock?: () => Date;
}

/** The pipeline's settings. */
export interface PermissionConfig {
  /**
   * `default` adds nothing. `accept_edits` allows `editTools`. `read_only` allows `readOnlyTools` and denies every
   * other tool. `bypass` allows what no hook, deny rule or ask rule stopped. `shadow` allows the same calls, because
   * the shadow wrapper runs nothing.
   */
  readonly mode: PermissionMode;
  /** Run first, in order. A hook may deny or ask, never allow. A hook that throws denies the call. */
  readonly hooks?: readonly PermissionHook[];
  readonly deny?: readonly Rule[];
  readonly ask?: readonly Rule[];
  readonly allow?: readonly Rule[];
  /** Decides, last, what no rule settled. */
  readonly hostCallback?: (call: ToolCall, ctx: PolicyContext) => Promise<Decision>;
  /**
   * Whether a person can answer. With no `hostCallback`, a call no rule settles asks when true and is denied when false.
   * A call that a hook or a rule asked about, and that a person then approved, isn't denied for this.
   */
  readonly interactive: boolean;
  /** Carried on every ask, so a later change of policy shows when an approval is checked against it. */
  readonly policyVersion: string;
  /** The tools `accept_edits` allows, by name or alias. Default `write`, `edit`, `multi_edit` and `apply_patch`. */
  readonly editTools?: readonly string[];
  /** The tools `read_only` allows, by name or alias. Default `read`, `grep` and `glob`. */
  readonly readOnlyTools?: readonly string[];
  /**
   * For each tool, by name or alias, the function that says what a call reaches on the web. For a tool with none, no
   * lease and no allow rule with a web condition matches, and a deny or ask rule's web conditions count as met.
   */
  readonly webAccess?: Readonly<Record<string, WebAccessReader>>;
  /** Whether `leases` may approve and refuse calls. Default `false`: the leases are not even read. */
  readonly leasesEnabled?: boolean;
  /**
   * Leases an owner signed. A valid lease that covers a call allows it before ask rules, the mode, allow rules and
   * `hostCallback` are looked at. When several cover it, each must approve it and each counts it, so the strictest wins.
   * `gate()` checks again right before the call runs.
   * A hook's deny or ask, a deny rule and the `read_only` limit still win. A lease that can't be used, such as an
   * expired one, changes nothing.
   *
   * A lease also refuses calls: to a tool in its `denyTools`, on its hosts. One whose signature is wrong or missing
   * refuses every tool it names there, those it claims to allow included, when the signer's `hasKey()` says that it
   * holds the key.
   */
  readonly leases?: LeaseConfig;
}

/** The pipeline `createPermissionPipeline()` returns. */
export interface PermissionPipeline {
  /**
   * Decides one call and writes one `permission_decision` entry for it, allows included. It fails closed: a hook or
   * host callback that throws, or returns something unusable, denies the call. An entry that can't be written rejects.
   */
  decide(call: ToolCall, input: PolicyInput): Promise<Decision>;
  /**
   * The SDK's `beforeToolCall` gate. `context` supplies the session, host context and entries for each call, and the
   * gate denies a call when `context` or `decide()` throws. An `ask` carries the config's `policyVersion`.
   *
   * An allow that a lease gave carries a `confirm`, because an earlier call of the step may change what the lease rests
   * on, such as a price. Right before the call runs, `confirm` asks `context` again and decides the call a second time,
   * with an entry of its own. When the lease no longer covers the call, the remaining rules and the mode decide, and
   * the lease gets its count back. The second decision never takes a second count. It runs even when the
   * `confirm` of a gate joined before this one has asked, and its deny then wins. A step with such a call runs its
   * calls one at a time.
   *
   * An ask and an allow carry a `recheck`. Under `blockingApprovals()`, it decides the approved input again in the same
   * way, right before the call runs. The one of an allow is for a call that another gate asked about. A deny stops the
   * call, and the person's answer covers a question. A lease that covers the call by then takes no count, and one that
   * had counted it gets that count back as soon as the person is asked. An answer whose `by` starts with `classifier:`
   * is no person's, so a lease counts the call, and `interactive: false` refuses one that no rule covers.
   *
   * Join your own gate with this one in `composeInterceptors()`. If it wraps this one, return the whole answer: without
   * its `confirm` and `recheck`, the call isn't checked again. If your gate wraps the `recheck`, pass it the request you
   * got, not a copy. A copy loses who answered, so the yes no longer counts as a person's.
   */
  gate(context: (event: ToolCallEvent) => PolicyInput | Promise<PolicyInput>): Pick<Interceptors, "beforeToolCall">;
  /**
   * A `ToolWrapper` for `registry.definitions()`. In `shadow` mode it replaces each tool's `execute` with one that
   * writes a `shadow_call` entry to `session` and returns a fixed result, so the tool never runs. In every other mode
   * it returns the tool as registered. A pipeline in `shadow` mode refuses every call until this has been called, so a
   * host can't shadow by mode alone and run the tools for real.
   */
  shadowWrapper(session: PolicySession): (tool: RegisteredTool) => ToolDefinition<unknown, unknown, unknown>;
}
