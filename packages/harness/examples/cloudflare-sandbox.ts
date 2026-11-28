// Runs a sandbox in a Cloudflare Durable Object's container: the egress handler that a WorkerEntrypoint wraps, and
// the client a Durable Object builds on its own container, which reaches the npm registry and nothing else.
import {
  type CloudflareContainerLike,
  type CloudflareEgressProps,
  type CloudflareFetcherLike,
  type CloudflareFilesLike,
  type CloudflareStorageLike,
  cloudflareEgressFetch,
  cloudflareSandbox,
} from "@buildanagent/harness/sandbox/cloudflare";

// The body of `class HarnessEgress extends WorkerEntrypoint<Env, CloudflareEgressProps>`:
export function egressFetch(request: Request, props: CloudflareEgressProps, env: Record<string, unknown>) {
  return cloudflareEgressFetch(request, props, { secret: (name) => env[name] });
}

/** What a Durable Object hands the backend: its container and storage, `new Files(container)` and its egress binding. */
export interface DurableObjectParts {
  readonly container: CloudflareContainerLike;
  readonly storage: CloudflareStorageLike;
  readonly files: CloudflareFilesLike;
  readonly image: string;
  readonly egress: (props: CloudflareEgressProps) => CloudflareFetcherLike;
}

/** Provisions a workspace at `/workspace` that can reach the npm registry. */
export async function provisionWorkspace({ container, storage, files, image, egress }: DurableObjectParts) {
  const client = cloudflareSandbox({ container, storage, files, image, egressHandler: egress });
  const workspace = ["/workspace"];
  return client.provision(
    { root: "/workspace" },
    { readRoots: workspace, writeRoots: workspace, network: { allow: ["registry.npmjs.org"], deny: [] } },
  );
}
