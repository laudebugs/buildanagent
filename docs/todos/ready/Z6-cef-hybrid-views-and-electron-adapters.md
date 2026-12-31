# Z6: Build the TypeScript adapter for the CEF 156 Hybrid Views shell and the Electron compatibility adapter for `@buildanagent/browser-boundary`

| Field | Value |
| --- | --- |
| ID | `Z6` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4b7, Z4b8, Z4c2 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z6-cef-hybrid-views-and-electron-adapters` |
| PR title | `feat(browser-boundary): add CEF 156 Hybrid Views and Electron adapters` |
| Size | M |
| PR | — |

**Dependency note:** `Z4` was split on 2026-12-26. Both adapters must pass the whole conformance suite: `Z4b1` starts it, `Z4b2` adds the broker, `Z4b3` adds passwords and frames, `Z4b7` adds handoffs, and `Z4c2` adds uploads. `Z4b4` and `Z4b8` add clicking, scrolling and typing.

## Goal

Implement **`CefHybridViewsAdapter`** (`kind: "cef-hybrid-views"`) in `@buildanagent/browser-boundary`, the TypeScript side of our primary desktop shell. The adapter drives the standalone cross-platform **CEF 156 Hybrid Views host** that `Z6b` builds (`CEF_RUNTIME_STYLE_CHROME` store drawer + `CEF_RUNTIME_STYLE_ALLOY` chromeless Trusted App overlay) over a token-authenticated local IPC + CDP bridge, alongside a thin **`ElectronShellAdapter`** compatibility wrapper. Both adapters share the exact same `BrowserBroker` security guarantees with zero User-Agent/fingerprint spoofing and compliant `openExternal` fallback for Google OAuth, VMP-required Widevine playback, or H.264-only media.

## Context

- [Chromium desktop browser shells and CEF](../../research/security-boundary/chromium-browser-shells-and-cef.md): Shell A (Primary) verified on CEF 156 (`Chromium 156.0.8078.149`) macOS ARM64 (`ChromeWindowOneBrowserViewOneAlloyOverlay`, `CefRequestContext` init rules, `inside_border_insets` split drawer, `CefDisplayHandler::OnAddressChange`, and pre-built Spotify CEF codec/OAuth caveats).
- [ADR 0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md): establishes the thin C++ CEF 156 Hybrid Views shell as primary desktop architecture (`Z6` -> `Z6b`).
- `packages/browser-boundary/src/adapter.ts` and `broker.ts` (from `Z4b1`, `Z4b2`, `Z4b3`, `Z4b7` and `Z4c2`): shared `BrowserShellAdapter` contract (`setDrawerState`, `onVerifiedOriginChanged`, `blindInsertText`, `blindUploadApprovedFile`) and conformance suite.
- Frames (from `Z4b3`): a snapshot names the site of every frame around an element, as the browser itself reports it. A fill compares all of them at the moment it types. The adapter's own tests must show how it binds the typing to the page and the frame it compared, because the suite can pass by luck of timing. CDP's `Input.insertText` types into whatever has the focus, and a page can move the focus after the check. The owner decided on 2026-12-28 that the shell sets the value of the field it checked, in one step with the check. Builder's note: send the page `input` and `change` events afterwards, so that it notices the change. A page can change a password as it is typed, as `maxlength` does. The owner decided on 2026-12-28 that the shell compares the field with the password after it has typed. If they differ, it empties the field and reports an error. The contract also says that the error holds neither the password nor its length. Check first whether CDP's `Frame.securityOrigin` gives the browser's own origin for a sandboxed frame, or only the one in its address.

## Scope

**In scope:**

- Define the versioned CEF 156 host IPC protocol (`cef-bridge-protocol.ts`) encoding the live-verified CEF 156 constraints:
  - **Per-pane runtime-style handshake validation:** requires `storePaneRuntimeStyle: "chrome"` (fail-closed if `"alloy"` or missing) and validates `appPaneRuntimeStyle: "alloy" | "chrome"` (matching CEF 156 `ChromeWindowOneBrowserViewOneAlloyOverlay`: at most one `CEF_RUNTIME_STYLE_CHROME` `CefBrowserView` direct child with `CEF_CTT_NONE`, plus `CEF_RUNTIME_STYLE_ALLOY` `AddOverlayView` for the chromeless App UI).
  - **CEF 156 `CefRequestContext` partitioning contract:** documents and enforces that the persistent live `auth`/store Chrome pane uses the already-initialized global `CefRequestContext` (`nullptr`), which CEF's source at branch `8078` binds to Chrome's initial disk profile under `settings.root_cache_path` whatever `cache_path` holds ([`chrome_browser_main_extra_parts_cef.cc`](https://github.com/chromiumembedded/cef/blob/8078/libcef/browser/chrome/chrome_browser_main_extra_parts_cef.cc#L41-L56); [commit 73082fd](https://github.com/chromiumembedded/cef/commit/73082fd2ced94905ba0c2125e5da581d1a7a0466), February 2023), although the header still describes an empty `cache_path` as in-memory "incognito mode". The host's handshake for `global-disk` mode reports the result of `CefRequestContext::GetGlobalContext()->GetCachePath()`, and the adapter rejects an empty value, because `Z6b` has yet to confirm persistence at run time. The Alloy App UI pane uses an isolated in-memory `CefRequestContext` that the host creates explicitly with an empty `CefRequestContextSettings.cache_path`. Unauthenticated `public` reads use host-side `fetch()` or a context the host uses only after `OnRequestContextInitialized()`. The host never creates a disk `CefRequestContext` synchronously inside `OnWindowCreated`: profile creation can finish asynchronously, and `CefBrowserView::CreateBrowserView` returns null for a context that is not yet initialized ([research report, rule 2](../../research/security-boundary/chromium-browser-shells-and-cef.md#shell-a-primary-thin-cross-platform-c-cef-156-hybrid-views-shell)).
  - **Drawer visibility and verified-origin RPCs:** `setDrawerState({ visible, url?, showLocationBar? })` driving the `inside_border_insets` split layout, plus host-pushed `onVerifiedOriginChanged({ url, host, isHttps, partition })` emitted strictly from page loads, and from `CefDisplayHandler::OnAddressChange` for a change without a load, one report each.
  - **Fail-closed egress and blind CDP actions:** `CefRequestHandler::OnBeforeBrowse` / `CefResourceRequestHandler::OnBeforeResourceLoad` egress decision hook, which the host returns from both `CefRequestHandler::GetResourceRequestHandler` and `CefRequestContextHandler::GetResourceRequestHandler` so that requests with no browser (a service worker's) reach it, CDP `Accessibility.getFullAXTree` snapshot capture (scrubbed via `redactBrowserSnapshot()`), a blind fill that sets the value of the field the shell checked, and SHA-256-verified CDP `DOM.setFileInputFiles` (`blindUploadApprovedFile`).
  - **Compliant fallbacks:** the shell names the obstacle on a page (Google Sign-In at `accounts.google.com`, 2FA/OTP, payment or a CAPTCHA), and the broker hands over with `interactive_handoff_v1` and an optional `openExternal`. A plain `403` names no obstacle, so the agent stops on that page (owner, 2026-12-26). H.264-only media and VMP-required Widevine playback use `openExternal`.
- Implement portable `CefHybridViewsAdapter` (`packages/browser-boundary/src/shells/cef-hybrid-views.ts`) accepting a `LocalIpcTransport` interface (zero `node:*` imports in the portable entry), paired with the Node-only Unix domain socket (`0600`) / Windows named pipe transport (`packages/browser-boundary/src/shells/cef-node-transport.ts`, exported only from `@buildanagent/browser-boundary/node`) authenticated with a per-launch 256-bit random bearer token.
- Implement `ElectronShellAdapter` (`packages/browser-boundary/src/shells/electron.ts`) wrapping injected `WebContentsView` + `session` delegates (zero direct `electron` runtime dependency) for legacy spikes and offline tests.
- Run the shared `BrowserBroker` conformance suite offline against both adapters using scripted mock IPC/delegate doubles.

**Out of scope** (name the todo that covers it):

- The reusable cross-platform C++ CEF 156 host implementation (`hybrid_shell.cc`, `CMakeLists.txt`, platform entrypoints, CI/packaging) — covered in `Z6b`.
- Optional Chrome MV3 Side Panel adapter — covered in `Z5`.

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/shells/cef-bridge-protocol.ts` | (new) Typed JSON-RPC protocol for CEF 156 Hybrid Views hosts (per-pane handshake, drawer state, verified origin push, `OnBeforeResourceLoad`, CDP fill/upload) |
| `packages/browser-boundary/src/shells/cef-hybrid-views.ts` | (new) Portable `CefHybridViewsAdapter` over injected `LocalIpcTransport` (zero `node:*` imports) |
| `packages/browser-boundary/src/shells/cef-node-transport.ts` | (new) Node-only Unix domain socket (`0600`) / Windows named pipe `LocalIpcTransport` (`node:net`) |
| `packages/browser-boundary/src/node.ts` | Re-export `createCefNodeTransport` from the `./node` entry |
| `packages/gateway/test/portability.test.ts` | List `browser-boundary/shells/cef-node-transport.ts` in `nodeOnlyFiles`, the form the test compares |
| `packages/browser-boundary/src/shells/electron.ts` | (new) Zero-dependency `ElectronShellAdapter` delegate wrapper with `openExternal` fallback |
| `packages/browser-boundary/src/index.ts` | Export `CefHybridViewsAdapter`, `ElectronShellAdapter`, `LocalIpcTransport`, and CEF protocol types |
| `packages/browser-boundary/test/cef-and-electron.test.ts` | (new) Offline conformance and IPC security tests for both adapters |

## Steps

- [ ] Define `cef-bridge-protocol.ts` validating per-pane runtime styles (`storePaneRuntimeStyle: "chrome"` required; `appPaneRuntimeStyle: "alloy" | "chrome"`), `CefRequestContext` mode declarations (`global-disk` for live `auth` store pane, `in-memory` for Alloy App UI), `setDrawerState`, host-pushed `onVerifiedOriginChanged`, `onBeforeResourceLoad`, CDP snapshot/blind-fill/approved-upload, and `openExternal`.
- [ ] Implement portable `CefHybridViewsAdapter` over `LocalIpcTransport` requiring the per-launch 256-bit random IPC bearer token on every message and rejecting unauthenticated handshakes or any handshake where `storePaneRuntimeStyle !== "chrome"`, and place the `node:net` Unix socket / Windows named pipe transport in `src/shells/cef-node-transport.ts` exported strictly from `@buildanagent/browser-boundary/node`.
- [ ] Wire host-pushed `onVerifiedOriginChanged` subscription so `BrowserBroker` tracks active host/HTTPS status strictly from page loads, and from `CefDisplayHandler::OnAddressChange` for a change without a load, one report each. The contract wants a report of every load, a reload of the same address included, before the call that caused it resolves or rejects. An event for address changes alone may miss a reload.
- [ ] Wire `blindUploadApprovedFile()` to send the path of the broker's private copy to CDP `DOM.setFileInputFiles`, only after `Z4c2`'s check of the approved card passes.
- [ ] Report `accounts.google.com` and an embedded-OAuth error as the obstacle `oauth`, with the address to open outside. For VMP-required Widevine playback, suggest `openExternal`.
- [ ] Implement `ElectronShellAdapter` over narrow structural TypeScript delegates (`ElectronViewDelegate`, `ElectronSessionDelegate`) so `@buildanagent/browser-boundary` never imports `electron` directly.
- [ ] Run the full `BrowserBroker` conformance suite against both adapters offline and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| CEF handshake reports `storePaneRuntimeStyle: "chrome"` and `appPaneRuntimeStyle: "alloy"` | Accepted (valid CEF 156 Hybrid Views layout) |
| CEF handshake reports `storePaneRuntimeStyle: "alloy"` or omits `storePaneRuntimeStyle` | Rejected fail-closed (`unsupported_store_runtime_style`) |
| CEF handshake reports `appPaneRuntimeStyle: "unknown"` | Rejected fail-closed (`unsupported_app_runtime_style`) |
| CEF handshake declares `global-disk` mode with an empty global cache path | Rejected fail-closed |
| Local IPC message missing or carrying wrong per-launch bearer token | Rejected with `ipc_unauthorized` |
| `onBeforeResourceLoad` decision times out or broker unreachable | Native host contract enforces fail-closed `cancel` |
| `setDrawerState({ visible: true, url: "https://evil.example" })` for non-allowlisted host | Blocked by broker egress policy before IPC send |
| Navigation hits `accounts.google.com` inside CEF | The shell names the obstacle `oauth`, and the broker's `interactive_handoff_v1` carries the address to open outside |
| `blindInsertText` or `blindUploadApprovedFile` requested while active partition is `"public"` | Rejected (`auth_partition_required`) |
| Electron delegate reports a plain `403` / Akamai `Access Denied` | The agent stops on that page with an error; no handoff, no retry and no changed header |
| Electron delegate reports a CAPTCHA | The shell names the obstacle `captcha`, and the broker hands over with `interactive_handoff_v1` |

## Acceptance criteria

- [ ] Both `CefHybridViewsAdapter` and `ElectronShellAdapter` pass 100% of the shared `BrowserBroker` conformance suite offline.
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
