# Z6: Build the TypeScript adapter for the CEF 156 Hybrid Views shell and the Electron compatibility adapter for `@buildanagent/browser-boundary`

| Field | Value |
| --- | --- |
| ID | `Z6` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z6-cef-hybrid-views-and-electron-adapters` |
| PR title | `feat(browser-boundary): add CEF 156 Hybrid Views and Electron adapters` |
| Size | M |
| PR | — |

## Goal

Implement **`CefHybridViewsAdapter`** (`kind: "cef-hybrid-views"`) in `@buildanagent/browser-boundary`, the TypeScript side of our primary desktop shell. The adapter drives the standalone cross-platform **CEF 156 Hybrid Views host** that `Z6b` builds (`CEF_RUNTIME_STYLE_CHROME` store drawer + `CEF_RUNTIME_STYLE_ALLOY` chromeless Trusted App overlay) over a token-authenticated local IPC + CDP bridge, alongside a thin **`ElectronShellAdapter`** compatibility wrapper. Both adapters share the exact same `BrowserBroker` security guarantees with zero User-Agent/fingerprint spoofing and compliant `openExternal` fallback for Google OAuth, Widevine, or H.264-only media limits.

## Context

- [Chromium desktop browser shells and CEF](../../research/security-boundary/chromium-browser-shells-and-cef.md): Shell A (Primary) verified on CEF 156 (`Chromium 156.0.8078.149`) macOS ARM64 (`ChromeWindowOneBrowserViewOneAlloyOverlay`, `CefRequestContext` init rules, `inside_border_insets` split drawer, `CefDisplayHandler::OnAddressChange`, and pre-built Spotify CEF codec/OAuth caveats).
- [ADR 0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md): establishes the thin C++ CEF 156 Hybrid Views shell as primary desktop architecture (`Z6` -> `Z6b`).
- `packages/browser-boundary/src/adapter.ts` and `broker.ts` (from `Z4`): shared `BrowserShellAdapter` contract (`setDrawerState`, `onVerifiedOriginChanged`, `blindInsertText`, `blindUploadApprovedFile`) and conformance suite.

## Scope

**In scope:**

- Define the versioned CEF 156 host IPC protocol (`cef-bridge-protocol.ts`) encoding the live-verified CEF 156 constraints:
  - **Per-pane runtime-style handshake validation:** requires `storePaneRuntimeStyle: "chrome"` (fail-closed if `"alloy"` or missing) and validates `appPaneRuntimeStyle: "alloy" | "chrome"` (matching CEF 156 `ChromeWindowOneBrowserViewOneAlloyOverlay`: at most one `CEF_RUNTIME_STYLE_CHROME` `CefBrowserView` direct child with `CEF_CTT_NONE`, plus `CEF_RUNTIME_STYLE_ALLOY` `AddOverlayView` for the 100% chromeless App UI).
  - **CEF 156 `CefRequestContext` partitioning contract:** documents and enforces that the persistent live `auth`/store Chrome pane uses the already-initialized global `CefRequestContext` (`nullptr` backed by `settings.root_cache_path`; persistence to be confirmed in `Z6b`, because CEF documents `cache_path` as the disk location), the Alloy App UI pane uses an isolated in-memory `CefRequestContext`, and unauthenticated `public` reads use host-side `fetch()` or an asynchronously initialized context awaiting `OnRequestContextInitialized()` (never creating a synchronous disk `CefRequestContext` inside `OnWindowCreated`, which stalls Chrome browser init).
  - **Drawer visibility and verified-origin RPCs:** `setDrawerState({ visible, url?, showLocationBar? })` driving the `inside_border_insets` split layout, plus host-pushed `onVerifiedOriginChanged({ url, host, isHttps })` emitted strictly from `CefDisplayHandler::OnAddressChange`.
  - **Fail-closed egress and blind CDP actions:** `CefRequestHandler::OnBeforeBrowse` / `CefResourceRequestHandler::OnBeforeResourceLoad` egress decision hook, CDP `Accessibility.getFullAXTree` snapshot capture (scrubbed via `redactBrowserSnapshot()`), CDP `Input.insertText` blind credential fill, and SHA-256-verified CDP `DOM.setFileInputFiles` (`blindUploadApprovedFile`).
  - **Compliant fallbacks:** automatic `interactive_handoff_v1` + optional `openExternal` escalation for Google Sign-In (`accounts.google.com`), 2FA/OTP, payment, `403`/CAPTCHA responses, or H.264/Widevine media limits.
- Implement `CefHybridViewsAdapter` (`packages/browser-boundary/src/shells/cef-hybrid-views.ts`) talking over Unix domain socket (`0600`) / Windows named pipe JSON-RPC authenticated with a per-launch 256-bit random bearer token.
- Implement `ElectronShellAdapter` (`packages/browser-boundary/src/shells/electron.ts`) wrapping injected `WebContentsView` + `session` delegates (zero direct `electron` runtime dependency) for legacy spikes and offline tests.
- Run `Z4`'s shared `BrowserBroker` conformance suite offline against both adapters using scripted mock IPC/delegate doubles.

**Out of scope** (name the todo that covers it):

- The reusable cross-platform C++ CEF 156 host implementation (`hybrid_shell.cc`, `CMakeLists.txt`, platform entrypoints, CI/packaging) — covered in `Z6b`.
- Optional Chrome MV3 Side Panel adapter — covered in `Z5`.

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/shells/cef-bridge-protocol.ts` | (new) Typed JSON-RPC protocol for CEF 156 Hybrid Views hosts (per-pane handshake, drawer state, verified origin push, `OnBeforeResourceLoad`, CDP fill/upload) |
| `packages/browser-boundary/src/shells/cef-hybrid-views.ts` | (new) `CefHybridViewsAdapter` over token-authenticated Unix socket / Windows named pipe IPC |
| `packages/browser-boundary/src/shells/electron.ts` | (new) Zero-dependency `ElectronShellAdapter` delegate wrapper with `openExternal` fallback |
| `packages/browser-boundary/src/index.ts` | Export `CefHybridViewsAdapter`, `ElectronShellAdapter`, and CEF protocol types |
| `packages/browser-boundary/test/cef-and-electron.test.ts` | (new) Offline conformance and IPC security tests for both adapters |

## Steps

- [ ] Define `cef-bridge-protocol.ts` validating per-pane runtime styles (`storePaneRuntimeStyle: "chrome"` required; `appPaneRuntimeStyle: "alloy" | "chrome"`), `CefRequestContext` mode declarations (`global-disk` for live `auth` store pane, `in-memory` for Alloy App UI), `setDrawerState`, host-pushed `onVerifiedOriginChanged`, `onBeforeResourceLoad`, CDP snapshot/blind-fill/approved-upload, and `openExternal`.
- [ ] Implement `CefHybridViewsAdapter` requiring the per-launch 256-bit random IPC bearer token on every Unix socket / Windows named pipe message and rejecting unauthenticated handshakes or any handshake where `storePaneRuntimeStyle !== "chrome"`.
- [ ] Wire host-pushed `onVerifiedOriginChanged` subscription so `BrowserBroker` tracks active host/HTTPS status strictly from `CefDisplayHandler::OnAddressChange`.
- [ ] Wire `blindUploadApprovedFile()` to send the host-verified `artifactPath` + `expectedSha256` to CDP `DOM.setFileInputFiles` only after `Z4`'s broker SHA-256 check passes.
- [ ] Wire automatic `openExternal` suggestion metadata on `interactive_handoff_v1` when `accounts.google.com` or Widevine/embedded-OAuth errors occur in CEF.
- [ ] Implement `ElectronShellAdapter` over narrow structural TypeScript delegates (`ElectronViewDelegate`, `ElectronSessionDelegate`) so `@buildanagent/browser-boundary` never imports `electron` directly.
- [ ] Run the full `BrowserBroker` conformance suite against both adapters offline and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| CEF handshake reports `storePaneRuntimeStyle: "chrome"` and `appPaneRuntimeStyle: "alloy"` | Accepted (valid CEF 156 Hybrid Views layout) |
| CEF handshake reports `storePaneRuntimeStyle: "alloy"` or omits `storePaneRuntimeStyle` | Rejected fail-closed (`UNSUPPORTED_STORE_RUNTIME_STYLE`) |
| CEF handshake reports `appPaneRuntimeStyle: "unknown"` | Rejected fail-closed (`UNSUPPORTED_APP_RUNTIME_STYLE`) |
| Local IPC message missing or carrying wrong per-launch bearer token | Rejected with `IPC_UNAUTHORIZED` |
| `onBeforeResourceLoad` decision times out or broker unreachable | Native host contract enforces fail-closed `cancel` |
| `setDrawerState({ visible: true, url: "https://evil.example" })` for non-allowlisted host | Blocked by broker egress policy before IPC send |
| Navigation hits `accounts.google.com` inside CEF | Triggers `interactive_handoff_v1` with `reason: "oauth"` and `fallbackExternalUrl` |
| `blindInsertText` or `blindUploadApprovedFile` requested while active partition is `"public"` | Rejected (`AUTH_PARTITION_REQUIRED`) |
| Electron delegate reports `403` / Akamai `Access Denied` | Escalates cleanly to `interactive_handoff_v1` with `openExternal` fallback (never spoofs headers) |

## Acceptance criteria

- [ ] Both `CefHybridViewsAdapter` and `ElectronShellAdapter` pass 100% of `Z4`'s shared `BrowserBroker` conformance suite offline.
- [ ] Handshake accepts Hybrid (`storePaneRuntimeStyle: "chrome"`, `appPaneRuntimeStyle: "alloy" | "chrome"`) and rejects non-Chrome store panes fail-closed.
- [ ] `@buildanagent/browser-boundary` stays dependency-free from native CEF or Electron binaries (`pnpm check:deps` and `pnpm check:unused` green).
- [ ] Zero User-Agent, `Sec-CH-UA`, or fingerprint spoofing exists anywhere in the package.

## Tests

- `packages/browser-boundary/test/cef-and-electron.test.ts` (minimum 15 cases covering Hybrid Alloy+Chrome handshake acceptance, non-Chrome store pane rejection, IPC token auth, `setDrawerState`, `onVerifiedOriginChanged`, `blindUploadApprovedFile`, fail-closed `onBeforeResourceLoad`, Google OAuth `openExternal` handoff, and Electron delegate conformance).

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

- `packages/browser-boundary/README.md` (document CEF 156 Hybrid Views IPC contract, `CefRequestContext` rules, and Electron migration guide).

## Risks and open questions

- Confirm Windows named pipe ACLs (`\\.\pipe\buildanagent-cef-<pid>-<nonce>`) restrict access to the current user SID alongside the 256-bit bearer token, matching `0600` Unix domain socket permissions on macOS/Linux.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z6`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z6`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
