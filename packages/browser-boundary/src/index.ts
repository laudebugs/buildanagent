/** The contract that every browser shell implements. */
export {
  type ApprovedUpload,
  type BlindTextFill,
  type BrowserPartition,
  type BrowserShellAdapter,
  type DrawerState,
  type HandoffState,
  type NavigateResult,
  type NavigateTarget,
  OBSTACLE_KINDS,
  type Obstacle,
  type ObstacleKind,
  type PageChange,
  type PageSnapshot,
  type SessionReadySignal,
  type SnapshotNode,
  type SnapshotOptions,
  type VerifiedOrigin,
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
/** The store that the broker reads passwords from. */
export type { SecretStore, StoredPassword } from "./secret-store.js";
export type { BrowserSites } from "./sites.js";
