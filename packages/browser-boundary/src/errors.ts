/** `BrowserBoundaryError`: why the broker kept something from the agent, or why it could not start. */

/**
 * Why a `BrowserBoundaryError` was thrown. `egress_host_blocked`: an address isn't on the list of sites that applies,
 * or its scheme isn't allowed there. `page_refused`: a page answered 403 and named no obstacle. `step_gone`: no page
 * asks for a step with this number now, or no step ever had it. `snapshot_not_cleaned`: the app's secrets can't be read
 * for a snapshot or a step, or the shell's snapshot breaks the contract, so nothing of the page is returned.
 * `invalid_login_signal`: the shell's answer about a sign-in is anything but a list of cookie names. `shell_failed`:
 * the shell rejected a call, or its answer to `navigate()` breaks the contract. `invalid_sites`: the lists of sites
 * given to `createBrowserBroker()` can't be read. `invalid_timeout`: `secretsTimeoutMs` is out of its range.
 * `broker_closed`: the broker was closed, before the call or while it ran.
 */
export type BrowserBoundaryErrorCode =
  | "egress_host_blocked"
  | "page_refused"
  | "step_gone"
  | "snapshot_not_cleaned"
  | "invalid_login_signal"
  | "shell_failed"
  | "invalid_sites"
  | "invalid_timeout"
  | "broker_closed";

// A registered symbol, so the guard still works when two copies of the package are bundled.
const BROWSER_BOUNDARY_ERROR = Symbol.for("buildanagent.browser-boundary.BrowserBoundaryError");

/**
 * Thrown when the broker refuses something, and when the shell or the app's own `secrets` function fails. The model may
 * read `message`, which holds no full address and no text from a page. It can name a blocked host, though, and a page
 * chooses its own host's name. The known secrets are removed from such a name, and the message says who chose it.
 * `cause` is for the app alone, because it can hold text from a page or a secret.
 */
export class BrowserBoundaryError extends Error {
  override readonly name: string = "BrowserBoundaryError";
  readonly code: BrowserBoundaryErrorCode;

  constructor(code: BrowserBoundaryErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
    Object.defineProperty(this, BROWSER_BOUNDARY_ERROR, { value: true });
  }
}

/** True for a `BrowserBoundaryError`, including one from another copy of the package. */
export function isBrowserBoundaryError(error: unknown): error is BrowserBoundaryError {
  return (
    typeof error === "object" && error !== null && (error as Record<symbol, unknown>)[BROWSER_BOUNDARY_ERROR] === true
  );
}
