# Z4: Add `interactive_handoff_v1` pause kind and scaffold shell-agnostic `@buildanagent/browser-boundary` core

| Field | Value |
| --- | --- |
| ID | `Z4` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z1, Z2 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4-interactive-handoff-pause-and-browser-boundary-core` |
| PR title | `feat(browser-boundary): add interactive_handoff_v1 pause and shell-agnostic broker core` |
| Size | M |
| PR | — |

## Goal

Add the **`interactive_handoff_v1`** pause kind to `@buildanagent/sdk` (for login, 2FA/OTP, passkeys, payment, and anti-bot challenges) and scaffold the new **`@buildanagent/browser-boundary`** workspace package containing the shell-agnostic `BrowserShellAdapter` contract (including drawer visibility, host-pushed verified origin events, blind credential fills, and owner-approved file uploads), dual-partition router (`public` vs `auth`), `@napi-rs/keyring` desktop `KeyStore` adapter (plus an in-memory CI test double), `scrubSecrets()` snapshot redactor, and local JSON-RPC bridge protocol.

## Context

- [Chromium desktop browser shells and CEF](../../research/security-boundary/chromium-browser-shells-and-cef.md): defines `BrowserShellAdapter` so our primary CEF 156 Hybrid Views shell (`Z6`, `Z6b`), Electron (`Z6`), and optional Chrome Side Panel (`Z5`) share one security broker with zero spoofing.
- [ADR 0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md): locks in the thin cross-platform C++ CEF 156 Hybrid Views shell with a Node 24 broker as primary, prohibits UA/fingerprint spoofing, and requires `interactive_handoff_v1` / `openExternal` for auth and anti-bot challenges.
- `packages/sdk/src/capabilities.ts` and `pauses.ts`: existing `approval_pause_v1` and `clarification_pause_v1` contracts.
- `packages/harness/src/credentials/egress-proxy.ts` and `scrub.ts`: host proxy and three-offset base64 scrubber to reuse directly.

## Scope

**In scope:**

- Add `interactive_handoff_v1` pause capability and typed payload (`reason: "login" | "mfa" | "payment" | "captcha" | "oauth" | "edge_block"`, `host`, `partition: "auth"`, `fallbackExternalUrl?`) to `@buildanagent/sdk`.
- Scaffold `packages/browser-boundary/` (`package.json`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `test/setup.ts`, `README.md`, `src/index.ts`) registered in `pnpm-workspace.yaml` and `.dependency-cruiser.json`.
- Implement `BrowserShellAdapter` interface covering:
  - `navigate({ partition, url })`,
  - `setDrawerState({ visible, url?, showLocationBar? })` (keeping apps 100% chromeless canvas until checkout, login, CAPTCHA, or inspection is needed),
  - `onVerifiedOriginChanged(listener)` (host-pushed `{ url, host, isHttps }` sourced from the native browser address handler, un-spoofable by webpage DOM or LLM),
  - `snapshotAccessibility({ partition, maxNodes? })` scrubbed via `scrubSecrets()`,
  - `blindInsertText({ partition: "auth", targetRef, secretHandle })` (resolving secret handle via `KeyStore` strictly inside host memory),
  - `blindUploadApprovedFile({ partition: "auth", targetRef, artifactPath, expectedSha256 })` (verifying symlink-safe containment and exact SHA-256 digest against the owner-approved resume/document artifact before calling CDP `DOM.setFileInputFiles`, required for Workday, Ashby, Greenhouse, Lever, and Indeed),
  - `presentInteractiveHandoff(request)`, `readSessionReadySignal(host)`, and `openExternal(url)`.
- Implement desktop `KeyStore` adapter backed by **`@napi-rs/keyring`** (macOS Keychain / Windows DPAPI / Linux libsecret) alongside an in-memory `MemoryKeyStore` CI test double.
- Provide an in-memory `FakeBrowserShellAdapter` for deterministic offline conformance tests.

**Out of scope** (name the todo that covers it):

- Primary CEF 156 Hybrid Views TypeScript adapter and Electron compatibility adapter (`Z6`).
- Reusable cross-platform C++ CEF 156 Views host shell (`Z6b`).
- Optional Chrome MV3 Side Panel + Native Messaging adapter (`Z5`).

## Target files

| File | Change |
| --- | --- |
| `packages/sdk/src/capabilities.ts` | Register `interactive_handoff_v1` pause kind |
| `packages/sdk/src/pauses.ts` | Support signing/resuming `interactive_handoff_v1` pauses |
| `packages/browser-boundary/package.json` | (new) `@buildanagent/browser-boundary` package manifest with portable `.` export and Node-only `./node` export (optional peer/dep `@napi-rs/keyring`) |
| `packages/gateway/test/portability.test.ts` | List `packages/browser-boundary/src/node.ts` in `nodeOnlyFiles` |
| `packages/browser-boundary/src/adapter.ts` | (new) Shell-agnostic `BrowserShellAdapter` interface (`setDrawerState`, `onVerifiedOriginChanged`, `blindInsertText`, `blindUploadApprovedFile`) and JSON-RPC wire types |
| `packages/browser-boundary/src/broker.ts` | (new) Portable `BrowserBroker` enforcing egress allowlists, partition isolation, `ArtifactVerifier` upload verification, and `interactive_handoff_v1` (zero `node:*` imports) |
| `packages/browser-boundary/src/memory-key-store.ts` | (new) Portable in-memory `MemoryKeyStore` CI test double implementing `KeyStore` |
| `packages/browser-boundary/src/node.ts` | (new) Node-only `./node` entry exporting `nodeArtifactVerifier()` (`node:fs` `realpathSync` containment + SHA-256 check) and `keyringStore()` (`@napi-rs/keyring`) |
| `packages/browser-boundary/src/redactor.ts` | (new) Portable `redactBrowserSnapshot()` delegating to `scrubSecrets()` and stripping password/cookie fields |
| `packages/browser-boundary/src/index.ts` | Export `BrowserBroker`, `BrowserShellAdapter`, `redactBrowserSnapshot`, `MemoryKeyStore`, and wire types (Node-only helpers stay in `./node`) |
| `packages/browser-boundary/src/testing/fake-shell.ts` | (new) Deterministic `FakeBrowserShellAdapter` for offline conformance suites |
| `packages/browser-boundary/test/broker.test.ts` | (new) Offline conformance suite verifying broker guarantees across partitions |

## Steps

- [ ] Add `interactive_handoff_v1` to `@buildanagent/sdk` (`capabilities.ts`, `pauses.ts`, `defaults.ts` hash if needed) and unit tests.
- [ ] Scaffold `packages/browser-boundary/` matching existing workspace package layout (`source` export condition per ADR 0050, `test/setup.ts` blocking non-loopback `fetch`, TSDoc on all exports).
- [ ] Implement portable `adapter.ts`, `broker.ts`, `memory-key-store.ts`, `redactor.ts` (exporting `redactBrowserSnapshot()`), and `testing/fake-shell.ts` with zero `node:*` imports, zero browser globals (`window`, `document`), and zero Electron/CEF/Chrome imports inside the core entry.
- [ ] Implement `packages/browser-boundary/src/node.ts` (exported only from `@buildanagent/browser-boundary/node` and listed in `packages/gateway/test/portability.test.ts` `nodeOnlyFiles`) providing `keyringStore()` (`@napi-rs/keyring`) and `nodeArtifactVerifier()` (`node:fs` `realpathSync` containment inside the approved artifacts root + Web Crypto SHA-256 byte check).
- [ ] Implement `blindUploadApprovedFile()` in `broker.ts`: validate that `partition === "auth"`, call the injected `ArtifactVerifier` to verify containment and exact `expectedSha256` against an owner-approved artifact record, and only then forward to `adapter.blindUploadApprovedFile()`.
- [ ] Enforce that `readSessionReadySignal()` returns only `{ authenticated: boolean, cookieNames: readonly string[] }` and rejects any payload carrying cookie values or tokens.
- [ ] Enforce automatic `interactive_handoff_v1` escalation whenever a shell reports `status: 403` edge challenge, login wall, CAPTCHA/Turnstile/hCaptcha, or payment form.
- [ ] Run full conformance tests and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Navigation to non-allowlisted host in `public` partition | Blocked with `EGRESS_HOST_BLOCKED`; shell `navigate()` never called |
| `blindInsertText()` requested on a host that does not match the secret's bound origin | Rejected with `SECRET_HOST_MISMATCH`; secret never resolved |
| `blindUploadApprovedFile()` given `~/.ssh/id_rsa`, a symlink outside approved root, or a file whose SHA-256 differs from `expectedSha256` | Rejected fail-closed (`UNAPPROVED_UPLOAD_ARTIFACT` / `ARTIFACT_SHA256_MISMATCH`); shell never called |
| `blindUploadApprovedFile()` requested on `"public"` partition | Rejected (`AUTH_PARTITION_REQUIRED`) |
| Accessibility snapshot containing secret value, URL-encoded secret, or base64-encoded secret | Redacted cleanly via `scrubSecrets()` before returning to planner |
| `readSessionReadySignal()` accidentally returns a `cookieValues` field | Stripped/rejected by broker runtime validation |
| Shell reports `HTTP 403` / Akamai / Turnstile / hCaptcha page | Broker emits `interactive_handoff_v1` pause (never retries or spoofs headers) |
| Agent attempts to read DOM while `interactive_handoff_v1` is active | Blocked until human resolves handoff |

## Acceptance criteria

- [ ] `@buildanagent/browser-boundary` builds, typechecks, lints, and passes `pnpm check:deps` and `pnpm check:unused`.
- [ ] `BrowserBroker` enforces partition isolation, blind fill origin binding, SHA-256-verified file uploads, `setDrawerState`, `onVerifiedOriginChanged`, snapshot scrubbing, and `interactive_handoff_v1` pausing with zero shell-specific dependencies.
- [ ] `@napi-rs/keyring` adapter and `MemoryKeyStore` test double satisfy `@buildanagent/agent-safety`'s `KeyStore` contract.

## Tests

- `packages/sdk/test/interactive-handoff.test.ts` (minimum 5 cases covering pause emission, signing, and resume).
- `packages/browser-boundary/test/broker.test.ts` (minimum 16 cases covering allowlists, origin mismatch, `blindUploadApprovedFile` SHA-256/symlink checks, `setDrawerState`, `onVerifiedOriginChanged`, 3-offset base64 snapshot scrubbing, blind fill isolation, 403/CAPTCHA handoff, and paused-DOM lockout).

## Verification

```sh
pnpm build
pnpm check
pnpm check:todos
pnpm check:links
pnpm check:deps
pnpm check:unused
pnpm check:ids
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/browser-boundary/README.md` and `llms.txt`.
- `AGENTS.md` (add `browser-boundary/` to Layout) and `.dependency-cruiser.json` / `knip.jsonc`.

## Risks and open questions

- Confirm whether `@buildanagent/browser-boundary` joins the fixed publish group immediately or starts private until `Z6` and `Z6b` land (default: private until `Z6` conformance passes).
- Keep `@napi-rs/keyring` as an optional peer/dependency with dynamic import so CI runners without desktop keyrings run cleanly against `MemoryKeyStore`.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
