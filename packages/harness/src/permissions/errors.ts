/** The permission pipeline's named error: a `HarnessError` with the code `invalid_permission_config`. */
import { HarnessError } from "../errors.js";

/**
 * Thrown when a permission configuration could never work as written. The cases are an allow rule that covers every
 * call to a tool while a host callback is set, so the callback could never decide a call to that tool; any rule with a
 * bad web condition, which is a host, URL pattern, method or partition that is not one, or an empty list of them; a
 * lease folder that can't be used; and a damaged record in that folder. `createChecks()` rejects with it for a list
 * that holds one id twice, a blank id, or a check with no tools or with a tool that isn't registered.
 * `createCheckRunner()` throws it for a file or a time limit it can't use, for a check's folder that holds a link, has a
 * `*` in its path or can't be read, and when the wall around a check can't be started or doesn't hold on this runtime.
 * `cause` holds the original error, if any.
 */
export class PermissionConfigError extends HarnessError {
  override readonly name = "PermissionConfigError";

  constructor(message: string, options?: ErrorOptions) {
    super("invalid_permission_config", message, options);
  }
}
