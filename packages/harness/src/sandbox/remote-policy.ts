/**
 * What the hosted backends check about a policy before they make anything: that the workspace lies in a root, and that
 * a configured `EgressPolicy` names exactly the policy's hosts, and the last steps of a provision they share. It is pure
 * and portable.
 */
import type { EgressPolicy } from "../credentials/egress-policy.js";
import { HarnessError } from "../errors.js";
import { sameEntries } from "./policy.js";
import { checkAbsolute, inside, normalize } from "./posix-paths.js";
import type { Sandbox, SandboxClient, SandboxPolicy, WorkspaceManifest } from "./types.js";

/** The egress policy for `policy`: the configured one, which must name the same hosts, or the bare allowlist. */
export function egressFor(policy: SandboxPolicy, configured: EgressPolicy | undefined): EgressPolicy {
  const { allow, deny } = policy.network;
  if (allow.some((host) => deny.includes(host))) {
    throw new HarnessError("invalid_sandbox_options", "a host can't be both allowed and denied");
  }
  if (configured === undefined) return { allow: [...allow], routes: [] };
  const hosts = [...configured.allow, ...configured.routes.map((route) => route.host)];
  if (!sameEntries(hosts, allow)) {
    throw new HarnessError(
      "invalid_sandbox_options",
      "the policy's network.allow must list exactly the hosts of the egress policy, its routes' hosts included",
    );
  }
  return configured;
}

/** Throws unless the roots are absolute and the workspace lies in one of them. */
export function checkLayout(root: string, policy: SandboxPolicy): void {
  checkAbsolute([root], "the workspace root");
  checkAbsolute([...policy.readRoots, ...policy.writeRoots], "a sandbox root");
  const roots = [...policy.readRoots, ...policy.writeRoots].map(normalize);
  if (!roots.some((candidate) => inside(candidate, normalize(root)))) {
    throw new HarnessError("invalid_sandbox_options", "the workspace root must lie inside a read or write root");
  }
}

/** A new hosted sandbox, before it is handed out: it makes its roots and confirms its policy. */
interface Unfinished extends Sandbox {
  prepareRoots(): Promise<void>;
  confirm(client: SandboxClient, requested: SandboxPolicy): Promise<void>;
}

/** Prepares a new sandbox's roots, confirms its policy and writes the manifest, or disposes the sandbox and throws. */
export async function finishSandbox<T extends Unfinished>(
  sandbox: T,
  client: SandboxClient,
  policy: SandboxPolicy,
  manifest?: WorkspaceManifest,
): Promise<T> {
  try {
    await sandbox.prepareRoots();
    await sandbox.confirm(client, policy);
    const encoder = new TextEncoder();
    for (const [path, data] of Object.entries(manifest?.files ?? {})) {
      await sandbox.writeFile(path, typeof data === "string" ? encoder.encode(data) : data);
    }
    return sandbox;
  } catch (error) {
    await sandbox.dispose().catch(() => undefined);
    throw error;
  }
}
