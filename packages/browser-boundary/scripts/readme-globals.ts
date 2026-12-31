// The names the README's TypeScript blocks use without defining them, for scripts/docs-check.mjs, which type-checks
// each block as a module beside this file. A block's own imports and declarations shadow these.
import type { BrowserShellAdapter } from "@buildanagent/browser-boundary";
import type { ShellFactory } from "@buildanagent/browser-boundary/testing";

declare global {
  const makeShell: ShellFactory;
  const shell: BrowserShellAdapter;
  const broker: import("@buildanagent/browser-boundary").BrowserBroker;
  const passwords: import("@buildanagent/browser-boundary").SecretStore;
  const targetRef: string;
  const error: import("@buildanagent/browser-boundary").BrowserBoundaryError;
  const sessionId: string;
  const handoffId: string;
  const waiting: readonly import("@buildanagent/browser-boundary").WaitingHandoff[];
  const vault: { knownSecrets(): Promise<readonly string[]> };
}
