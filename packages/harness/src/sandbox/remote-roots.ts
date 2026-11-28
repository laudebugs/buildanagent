/**
 * The root checks of a sandbox whose files live in a remote Linux VM or container: a path is checked against the
 * policy's roots as written, then again once the remote side has resolved its links, so a symlink can't lead out. The
 * remote `realpath` is passed in, so the hosted backends share the checks. It is pure and portable.
 */
import { HarnessError } from "../errors.js";
import { SandboxDeniedError } from "./errors.js";
import { inside, normalize, relativeTo, resolveAgainst } from "./posix-paths.js";
import { isProtectedPath } from "./protected-paths.js";
import type { SandboxDenial, SandboxPolicy } from "./types.js";

/** What the checks need from the backend. */
export interface RemoteRootsOptions {
  /** The workspace root, which relative paths resolve against. */
  readonly root: string;
  readonly policy: SandboxPolicy;
  /** The path with its links resolved on the remote side, as `realpath -m` prints it, with a missing tail kept. */
  readonly realPath: (path: string) => Promise<string>;
  /** Throws once the sandbox is gone, so a check that waited on the remote side doesn't carry on. */
  readonly live: () => void;
}

/** Throws `invalid_sandbox_options` unless `path` is a non-empty string with no NUL or line break. */
export function checkSandboxPath(path: unknown): asserts path is string {
  if (typeof path !== "string" || path === "" || /[\0\n\r]/.test(path)) {
    throw new HarnessError("invalid_sandbox_options", "a sandbox path is a non-empty string with no NUL or newline");
  }
}

/** The policy's roots, with their real paths on the remote side once `prepare()` has resolved them. */
export class RemoteRoots {
  readonly #options: RemoteRootsOptions;
  #realRead: readonly string[] = [];
  #realWrite: readonly string[] = [];

  constructor(options: RemoteRootsOptions) {
    this.#options = options;
  }

  /** The folders to make before the first check: the write roots and the workspace. */
  folders(): string[] {
    const { policy, root } = this.#options;
    return [...new Set([...policy.writeRoots, root].map(normalize))];
  }

  /** Records the roots' real paths. Run once the folders exist. */
  async prepare(): Promise<void> {
    const { policy, realPath } = this.#options;
    const real = (paths: readonly string[]) => Promise.all(paths.map((path) => realPath(normalize(path))));
    this.#realWrite = await real(policy.writeRoots);
    this.#realRead = [...(await real(policy.readRoots)), ...this.#realWrite];
  }

  /** The real path of `path` for a read or a write, or a `SandboxDeniedError` when the policy refuses it. */
  async allowed(path: string, kind: "filesystem_read" | "filesystem_write"): Promise<string> {
    checkSandboxPath(path);
    const { policy, root, realPath, live } = this.#options;
    const writing = kind === "filesystem_write";
    const lexical = resolveAgainst(root, path);
    check(lexical, kind, writing ? policy.writeRoots : [...policy.readRoots, ...policy.writeRoots], path);
    const real = await realPath(lexical);
    live();
    check(real, kind, writing ? this.#realWrite : this.#realRead, path);
    return real;
  }
}

/**
 * Throws `SandboxDeniedError` unless `path` lies in one of `roots` and, for a write, is not a protected file. With
 * nested roots, a path protected under any root that holds it is refused, so an outer root can't reach an inner one's.
 */
function check(path: string, kind: SandboxDenial["kind"], roots: readonly string[], target: string): void {
  const holding = roots.map(normalize).filter((root) => inside(root, path));
  if (holding.length === 0) {
    throw new SandboxDeniedError({ kind, target, reason: "the path is outside the sandbox's roots" });
  }
  if (kind === "filesystem_write" && holding.some((root) => isProtectedPath(relativeTo(root, path)))) {
    throw new SandboxDeniedError({ kind, target, reason: "the path is a protected file" });
  }
}
