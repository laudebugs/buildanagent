/** `BrowserBoundaryError`: why the broker kept something from the agent, or why it could not start. */

/**
 * Why a `BrowserBoundaryError` was thrown. `egress_host_blocked`: an address isn't on the list of sites that applies,
 * or its scheme isn't allowed there. `page_refused`: a page answered 403 and named no obstacle. `step_gone`: no page
 * asks for a step with this number now, or no step ever had it. `snapshot_not_cleaned`: the app's secrets can't be read
 * for a snapshot, a handoff, a step or the names of cookies, or the shell's snapshot breaks the contract, so nothing of
 * the page is returned. `auth_partition_required`: a password, or a handoff of a sign-in or a payment, was meant for
 * the `public` profile. `password_field_not_found`: the page has no password field with this `ref` now.
 * `secret_not_found`: no password is stored under this handle, or the app gave the broker no store.
 * `secret_host_mismatch`: the form belongs to another site than the password. `secret_store_failed`: the password store
 * failed, took too long, or gave an answer that can't be used. `invalid_login_signal`: the shell's answer about a
 * sign-in is anything but a list of cookie names. `shell_failed`: the shell rejected a call, took too long for a step
 * of a fill or a handoff, or its answer to `navigate()` breaks the contract. `profile_handed_over`: a person works in
 * this profile now, or took it over while the call ran. `handoff_cancelled`: a person took the page over and left it
 * unfinished, so the agent must open a page or hand this one over again. `handoff_not_possible`: the page can't be
 * handed over, for example because it has no `https`. `invalid_handoff`: a call hands a page over twice, or a handoff
 * given to `restoreHandoffs()` can't be used. `invalid_login_cookies`: `loginCookies` has a broken entry.
 * `invalid_sites`: the lists of sites given to `createBrowserBroker()` can't be read. `invalid_timeout`:
 * `secretsTimeoutMs`, `passwordsTimeoutMs` or `shellStepTimeoutMs` is out of its range. `invalid_option`:
 * `startsWithEmptyWindow` is neither true nor false. `broker_closed`: the broker was closed, before the call or while
 * it ran.
 */
export type BrowserBoundaryErrorCode =
  | "egress_host_blocked"
  | "page_refused"
  | "step_gone"
  | "snapshot_not_cleaned"
  | "auth_partition_required"
  | "password_field_not_found"
  | "secret_not_found"
  | "secret_host_mismatch"
  | "secret_store_failed"
  | "invalid_login_signal"
  | "shell_failed"
  | "profile_handed_over"
  | "handoff_cancelled"
  | "handoff_not_possible"
  | "invalid_handoff"
  | "invalid_login_cookies"
  | "invalid_sites"
  | "invalid_timeout"
  | "invalid_option"
  | "broker_closed";

// A registered symbol, so the guard still works when two copies of the package are bundled.
const BROWSER_BOUNDARY_ERROR = Symbol.for("buildanagent.browser-boundary.BrowserBoundaryError");

/**
 * Thrown when the broker refuses something, and when the shell, the app's `secrets` function or its password store
 * fails. The model may read `message`, which holds no full address and no text from a page. It can name a blocked host,
 * though, and a page chooses its own host's name. The known secrets are removed from such a name, and the message says
 * who chose it. `cause` is for the app alone, because it can hold text from a page or a secret.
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
