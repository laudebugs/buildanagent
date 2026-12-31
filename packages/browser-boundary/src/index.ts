/** What a person allows the agent to do. */
export type { ActionApproval, ActionWithdrawal, ExactAction } from "./action-allowances.js";
/** The contract that every browser shell implements. */
export {
  ACTION_REFUSALS,
  type ActionDone,
  type ActionRefusal,
  type ActionRefused,
  type ApprovedUpload,
  type BlindTextFill,
  type BrowserPartition,
  type BrowserShellAdapter,
  type ClickDone,
  type DrawerState,
  type ElementClick,
  type ElementTarget,
  type HandoffState,
  type NavigateResult,
  type NavigateTarget,
  OBSTACLE_KINDS,
  type Obstacle,
  type ObstacleKind,
  type PageChange,
  type PageScroll,
  type PageSnapshot,
  PREVENTED_EFFECTS,
  type PreventedEffect,
  type ScrollDone,
  type SessionReadySignal,
  type SnapshotNode,
  type SnapshotOptions,
  type TextEntry,
  type TextEntryDone,
  type VerifiedOrigin,
  type WindowScroll,
} from "./adapter.js";
/** The broker, which stands between the agent and a shell. */
export {
  type AgentNavigateResult,
  type AgentObstacle,
  type AgentPageSnapshot,
  type BrowserBroker,
  type BrowserBrokerOptions,
  createBrowserBroker,
  type PasswordFill,
  type WithheldPage,
} from "./broker.js";
export { BrowserBoundaryError, type BrowserBoundaryErrorCode, isBrowserBoundaryError } from "./errors.js";
/** What a person takes over, and how it ends. */
export type { EndedHandoff, HandoffOutcome, HandoffTarget, Handover, WaitingHandoff } from "./handoff.js";
/** What the agent does on a page, and what came of it. */
export type {
  AgentSnapshotOptions,
  ClickAction,
  ClickResult,
  ScrollAction,
  ScrollResult,
  TextAction,
  TextResult,
} from "./page-actions.js";
/** The store that the broker reads passwords from. */
export type { SecretStore, StoredPassword } from "./secret-store.js";
/** The element that a question to a person names. */
export type { ShownElement } from "./shown-element.js";
export type { BrowserSites } from "./sites.js";
