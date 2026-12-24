# Z6: Build CEF (`CEF_RUNTIME_STYLE_CHROME`) and Electron compatibility adapters for `@buildanagent/browser-boundary`

| Field | Value |
| --- | --- |
| ID | `Z6` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-covering-chrome-side-panel-cef-and-electron) |
| Depends on | Z4 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z6-cef-chrome-runtime-shell-adapter` |
| PR title | `feat(browser-boundary): add CEF Chrome Runtime and Electron compatibility adapters` |
| Size | M |
| PR | — |

## Goal

Implement the **`CefChromeRuntimeAdapter`** (`kind: "cef-chrome-runtime"`) in `@buildanagent/browser-boundary` to drive a standalone single-window desktop shell powered by **CEF's post-M128 official Chrome bootstrap (`CEF_RUNTIME_STYLE_CHROME`)** over a typed local IPC + CDP bridge, alongside a thin **`ElectronShellAdapter`** compatibility wrapper. Both adapters share the exact same `BrowserBroker` security guarantees with zero User-Agent/fingerprint spoofing and compliant `openExternal` fallback for Google OAuth or embedded DRM limits.

## Context

- [Chromium desktop browser shells and CEF](../../research/security-boundary/chromium-browser-shells-and-cef.md): Shell B (`CEF_RUNTIME_STYLE_CHROME` using pre-built Spotify CEF binaries, `CefRequestHandler` egress hook, `CefRequestContext` partition isolation, CDP `Input.insertText`, and explicit Google OAuth / Widevine handoff rules).
- [ADR 0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md): defines CEF as the standalone desktop path and Electron as compatibility fallback.
- `packages/browser-boundary/src/adapter.ts` and `broker.ts` (from `Z4`): shared `BrowserShellAdapter` contract and conformance suite.

## Scope

**In scope:**

- Define the versioned CEF host IPC protocol (`cef-bridge-protocol.ts`) mapping `BrowserBroker` operations to native CEF callbacks:
  - `CefRequestHandler::OnBeforeBrowse` / `OnBeforeResourceLoad` egress decision hook (evaluated synchronously/fail-closed by `buildanagent`'s `PermissionPipeline` before bytes leave the browser),
  - Separate `CefRequestContext` storage directories for `public` vs `auth` partitions,
  - CDP `Accessibility.getFullAXTree` snapshot capture (scrubbed via `redactBrowserSnapshot()`) and CDP `Input.insertText` blind credential fill,
  - `CEF_RUNTIME_STYLE_CHROME` startup verification assertion (refusing legacy Alloy/headless spoofing modes),
  - Automatic `interactive_handoff_v1` + optional `openExternal` escalation for Google Sign-In (`accounts.google.com`), 2FA/OTP, payment, or `403`/CAPTCHA responses.
- Implement `CefChromeRuntimeAdapter` (`packages/browser-boundary/src/shells/cef-chrome-runtime.ts`) talking over Unix domain socket / loopback JSON-RPC with per-launch random auth token (preventing local cross-process hijacking).
- Implement `ElectronShellAdapter` (`packages/browser-boundary/src/shells/electron.ts`) wrapping injected `WebContentsView` + `session` delegates (zero direct `electron` runtime dependency inside `@buildanagent/browser-boundary`) so existing Electron spikes can migrate cleanly.
- Run `Z4`'s shared `BrowserBroker` conformance suite offline against both adapters using scripted mock IPC/delegate doubles.

**Out of scope** (name the todo that covers it):

- Shipping compiled macOS/Windows/Linux CEF binaries inside the npm package (native host binaries live in each desktop app shell using Spotify's pre-built CEF distributions).

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/shells/cef-bridge-protocol.ts` | (new) Typed JSON-RPC protocol for native CEF (`CEF_RUNTIME_STYLE_CHROME`) hosts |
| `packages/browser-boundary/src/shells/cef-chrome-runtime.ts` | (new) `CefChromeRuntimeAdapter` with token-authenticated local socket IPC and CDP fill |
| `packages/browser-boundary/src/shells/electron.ts` | (new) Zero-dependency `ElectronShellAdapter` delegate wrapper with `openExternal` fallback |
| `packages/browser-boundary/src/index.ts` | Export `CefChromeRuntimeAdapter`, `ElectronShellAdapter`, and CEF protocol types |
| `packages/browser-boundary/test/cef-and-electron.test.ts` | (new) Offline conformance and IPC security tests for both adapters |

## Steps

- [ ] Define `cef-bridge-protocol.ts` with explicit `runtimeStyle: "chrome"` handshake verification (`CEF_RUNTIME_STYLE_CHROME`), `CefRequestContext` partition IDs, `onBeforeResourceLoad` decision RPC, CDP snapshot/blind-fill RPC, and `openExternal` RPC.
- [ ] Implement `CefChromeRuntimeAdapter` requiring a per-session 256-bit random IPC bearer token on every loopback/Unix-socket message and rejecting unauthenticated or mismatched-runtime handshakes.
- [ ] Wire automatic `openExternal` suggestion metadata on `interactive_handoff_v1` when `accounts.google.com` or Widevine/embedded-OAuth errors occur in CEF.
- [ ] Implement `ElectronShellAdapter` over narrow structural TypeScript delegates (`ElectronViewDelegate`, `ElectronSessionDelegate`) so `@buildanagent/browser-boundary` never imports `electron` directly.
- [ ] Run the full `BrowserBroker` conformance suite against both adapters offline and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| CEF host handshake reports `runtimeStyle: "alloy"` or omits `runtimeStyle` | Rejected fail-closed (`UNSUPPORTED_RUNTIME_STYLE`) |
| Local IPC message missing or carrying wrong per-session bearer token | Rejected with `IPC_UNAUTHORIZED` |
| `onBeforeResourceLoad` decision times out or broker unreachable | Native host contract specifies fail-closed `cancel` |
| Navigation hits `accounts.google.com` inside CEF | Triggers `interactive_handoff_v1` with `reason: "oauth"` and `fallbackExternalUrl` |
| Blind `Input.insertText` requested while active partition is `"public"` | Rejected (`AUTH_PARTITION_REQUIRED`) |
| Electron delegate reports `403` / Akamai `Access Denied` | Escalates cleanly to `interactive_handoff_v1` with `openExternal` fallback (never spoofs headers) |

## Acceptance criteria

- [ ] Both `CefChromeRuntimeAdapter` and `ElectronShellAdapter` pass 100% of `Z4`'s shared `BrowserBroker` conformance suite offline.
- [ ] `@buildanagent/browser-boundary` stays dependency-free from native CEF or Electron binaries (`pnpm check:deps` and `pnpm check:unused` green).
- [ ] Zero User-Agent, `Sec-CH-UA`, or fingerprint spoofing exists anywhere in the package.

## Tests

- `packages/browser-boundary/test/cef-and-electron.test.ts` (minimum 12 cases covering `CEF_RUNTIME_STYLE_CHROME` handshake enforcement, IPC token auth, fail-closed `onBeforeResourceLoad`, Google OAuth `openExternal` handoff, blind fill partition check, and Electron delegate conformance).

## Verification

```sh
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

- `packages/browser-boundary/README.md` (document CEF `CEF_RUNTIME_STYLE_CHROME` native host contract and Electron migration guide).

## Risks and open questions

- Confirm whether Unix domain sockets (`0600` permissions) on macOS/Linux plus named pipes on Windows are preferred over loopback TCP for the native CEF bridge (Unix socket/named pipe preferred to avoid local port collisions).

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z6`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z6`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
