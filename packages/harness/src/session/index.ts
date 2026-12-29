/**
 * `@buildanagent/harness/session`: the session log. The entry union lives in `@buildanagent/protocol`, so the protocol
 * never imports the harness, and this entry re-exports it for code that already imports the harness. It holds the
 * store interface, `memoryStore()`, `memoryIndex()`, `memoryLock()` and the read-only `secretKeyStore()`, and nothing
 * that needs Node. `jsonlStore()` and `fileLock()` are in `@buildanagent/harness/session/jsonl`.
 *
 * @module @buildanagent/harness/session
 */

export type {
  ApprovalPolicy,
  CallPurgedEntry,
  CheckoutEntry,
  CodeCallEntry,
  CompactionEntry,
  CompletionCheckEntry,
  DenialLockoutUnlockedEntry,
  EntryBase,
  EnvStampEntry,
  ExtensionLoadedEntry,
  LoadoutEntry,
  MessageBlockEntry,
  MessageEndEntry,
  Origin,
  PermissionDecisionEntry,
  PermissionMode,
  ProductRecordEntry,
  ProtocolErrorCode,
  ReceiptDataEntry,
  ReceiptsSwitchedEntry,
  ReceiptWrittenEntry,
  SandboxTier,
  SessionEntry,
  SessionHeaderEntry,
  ShadowCallEntry,
  SkillLoadedEntry,
  SubagentLinkEntry,
  ToolResultEntry,
  TurnEndEntry,
  TurnStartEntry,
  UsageEntry,
} from "@buildanagent/protocol";
export {
  FORMAT_VERSION,
  isProtocolError,
  ProtocolError,
  parseEntry,
  SESSION_ENTRY_TYPES,
} from "@buildanagent/protocol";
export {
  ABORTED_EXIT_CODE,
  type CheckConfig,
  type CompletionOutcome,
  type CompletionSettings,
  type CompletionStart,
  DEFAULT_CHECK_TIMEOUT_MS,
  DENIED_EXIT_CODE,
  DISCOVERED_SCRIPTS,
  flagChanges,
  gitSnapshotter,
  HARNESS_CONFIG_PATH,
  isTestFile,
  MAX_FLAGS,
  MAX_SNAPSHOT_FILE_BYTES,
  MAX_SNAPSHOT_FILES,
  type ResolvedChecks,
  resolveChecks,
  runCompletionCheck,
  SNAPSHOT_TIMEOUT_MS,
  type SnapshotOptions,
  type Snapshotter,
  snapshotStart,
  type WorkspaceSnapshot,
} from "../completion/index.js";
export {
  type Approvals,
  type ApprovalsOptions,
  createApprovals,
  oneResolution,
  type QuorumPolicy,
  type QuorumVerdict,
  quorumOf,
  type ResolveOptions,
  type ResolveResult,
} from "./approvals.js";
export type { DenialCaseCall, DenialLockoutOptions, DenialUnlock, LockedAnswer } from "./denial-lockout.js";
export { effectScope } from "./effect-scope.js";
export { ConflictError, EntryTooLargeError } from "./errors.js";
export { type LockHandle, memoryLock, type SessionLock } from "./lock.js";
export { type MemoryStoreOptions, memoryStore } from "./memory-store.js";
export { type MigrateOptions, type Migration, type MigrationResult, migrateSession } from "./migrate.js";
export { memoryIndex, type SessionIndex } from "./pointer.js";
export {
  marksIn,
  PURGED_TEXT,
  type PurgeMark,
  type PurgeResidual,
  type PurgeSessionOptions,
  type PurgeSessionResult,
  purgeSession,
} from "./purge.js";
export type { PendingApproval } from "./rebuild.js";
export {
  type ClientToolCall,
  type ClientToolRunner,
  rerunFrom,
  runTurn,
  type TurnOptions,
  type TurnResult,
} from "./runner.js";
export {
  type ActionClaim,
  type ActionDetails,
  type ActionProof,
  type ActionProofs,
  type CantTellReason,
  type Claim,
  type ClaimComparison,
  type ClaimMatch,
  type ClaimMismatch,
  type CompareClaimsOptions,
  compareClaims,
  type MismatchCode,
  type UnsettledClaim,
  type VagueClaim,
  type VagueFinding,
} from "./say-do.js";
export type { ActionState, HelperLog, LoggedAction, LoggedActions, SessionLog } from "./say-do-actions.js";
export { type ReadSessionLogsOptions, readSessionLogs, type SessionLogs } from "./say-do-logs.js";
export {
  type ProcessScheduler,
  type ProcessSchedulerOptions,
  processScheduler,
  type Scheduler,
  type WakeHandler,
} from "./scheduler.js";
export {
  DEFAULT_PLATFORM_HINT,
  type KeyChangeOptions,
  pruneKeys,
  rotateKeys,
  type SecretKeyStoreOptions,
  secretKeyStore,
} from "./secret-key-store.js";
export {
  type ChildLink,
  DERIVED,
  isDerivedFile,
  listSessions,
  type OpenSessionOptions,
  openSession,
  Session,
} from "./session.js";
export {
  type AppendOptions,
  DEFAULT_MAX_ENTRY_BYTES,
  type EntryInput,
  type LoadOptions,
  type SessionKey,
  type SessionStore,
  type SessionSummary,
} from "./store.js";
