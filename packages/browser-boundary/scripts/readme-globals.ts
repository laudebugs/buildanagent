// The names the README's TypeScript blocks use without defining them, for scripts/docs-check.mjs, which type-checks
// each block as a module beside this file. A block's own imports and declarations shadow these.
import type { BrowserShellAdapter } from "@buildanagent/browser-boundary";
import type { ShellFactory } from "@buildanagent/browser-boundary/testing";

declare global {
  const makeShell: ShellFactory;
  const shell: BrowserShellAdapter;
  const broker: import("@buildanagent/browser-boundary").BrowserBroker;
  const vault: { knownSecrets(): Promise<readonly string[]> };
}
