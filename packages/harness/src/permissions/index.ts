/**
 * `@buildanagent/harness/permissions`: the permission pipeline that decides every tool call. It runs hooks, deny rules,
 * leases, ask rules, the mode, allow rules and a host callback in that order, and a call no rule settles asks when a person can
 * answer and is denied when none can.
 *
 * @module @buildanagent/harness/permissions
 */
export { defaultAskRules } from "./default-rules.js";
export { PermissionConfigError } from "./errors.js";
export { memoryLeaseStore } from "./leases.js";
export { createPermissionPipeline } from "./pipeline.js";
export type {
  CheckVerdict,
  Decision,
  HookDecision,
  LeaseConfig,
  LeaseOperation,
  LeaseReservation,
  LeaseStore,
  PermissionConfig,
  PermissionHook,
  PermissionMode,
  PermissionPipeline,
  PolicyContext,
  PolicyInput,
  PolicySession,
  RecordedEntry,
  Rule,
  SessionScope,
  ToolCall,
  UnitPrice,
  WebAccess,
  WebAccessReader,
  WebPartition,
} from "./types.js";
