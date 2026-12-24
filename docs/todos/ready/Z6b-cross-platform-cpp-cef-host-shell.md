# Z6b: Build reusable cross-platform C++ CEF 156 Hybrid Views host shell

| Field | Value |
| --- | --- |
| ID | `Z6b` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z6 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z6b-cross-platform-cpp-cef-host-shell` |
| PR title | `feat(browser-boundary): add reusable cross-platform C++ CEF 156 Hybrid Views host shell` |
| Size | L (over 400: split before you start) |
| PR | — |

## Goal

Ship one reusable, thin cross-platform C++ **CEF 156 Hybrid Views host shell** (`hybrid_shell.cc`, `CMakeLists.txt`, `main_mac.mm`, `main_win.cc`, `main_linux.cc`) that implements `Z6`'s `cef-bridge-protocol.ts` over Unix domain socket / Windows named pipe JSON-RPC so Harmattan, the Job Agent + Resume Builder app, and future desktop apps share identical native browser glue, security enforcement, and macOS/Windows/Linux packaging without duplicating C++ code.

## Context

- [Chromium desktop browser shells and CEF](../../research/security-boundary/chromium-browser-shells-and-cef.md): documents Shell A (the thin cross-platform C++ CEF 156 Hybrid Views shell with a Node 24 `buildanagent`/`jaxon` broker and a React/Vite UI), verified live on macOS ARM64 (`Chromium 156.0.8078.149`).
- [ADR 0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md): locks in that CEF 156 Hybrid Views shell as primary desktop shell across macOS, Windows, and Linux.
- Reference macOS ARM64 spike verified in the sibling Harmattan repository (`harmattan.git/main/cef-spike/harmattan-cef/`: `CMakeLists.txt`, `hybrid_shell.h`, `hybrid_shell.cc`, `main_mac.mm`, `helper_mac.cc`).
- `packages/browser-boundary/src/shells/cef-bridge-protocol.ts` and `cef-hybrid-views.ts` (from `Z6`): exact JSON-RPC contract the C++ host implements.

## Scope

**In scope:**

- Add the reusable native CEF 156 host template under `packages/browser-boundary/native/cef-host/`:
  - `CMakeLists.txt` (fetching/linking pinned pre-built Spotify CEF 156+ binary distributions for macOS ARM64/x64, Windows x64, and Linux x64/ARM64 without compiling Chromium from source),
  - `hybrid_shell.h` and `hybrid_shell.cc`: single chromeless Chrome-style `CefWindow` hosting one `CEF_RUNTIME_STYLE_CHROME` `CefBrowserView` (`CEF_CTT_NONE`, global `CefRequestContext` backed by `settings.root_cache_path`; confirm here that it persists, because CEF documents `cache_path` as the disk location) for the live external site drawer plus one `CEF_RUNTIME_STYLE_ALLOY` `CefBrowserView` (`AddOverlayView`, isolated in-memory `CefRequestContext`) for the 100% chromeless Trusted App UI,
  - `inside_border_insets` split layout controlled by `setDrawerState({ visible, url?, showLocationBar? })`,
  - `CefDisplayHandler::OnAddressChange` pushing un-spoofable `onVerifiedOriginChanged({ url, host, isHttps })` events to the broker,
  - Fail-closed `CefRequestHandler::OnBeforeBrowse` and `CefResourceRequestHandler::OnBeforeResourceLoad` calling the Node 24 broker (canceling on deny, error, or timeout),
  - CDP client wiring for `Accessibility.getFullAXTree`, `Input.insertText` (blind Keychain fill), and `DOM.setFileInputFiles` (only after broker SHA-256 verification),
  - Token-authenticated local IPC server: Unix domain socket (`0600` permissions) on macOS/Linux and current-user-ACL Windows named pipe (`\\.\pipe\...`) on Windows, requiring the per-launch 256-bit random bearer token passed via env/stdin FD (never argv),
  - Platform entrypoints: `main_mac.mm` + `helper_mac.cc` (macOS `.app` bundle + helper apps), `main_win.cc` (Windows sandbox/subsystem entry), and `main_linux.cc` (GTK/Ozone Views entry).
- Add cross-platform build and packaging configuration (GitHub Actions matrix for macOS/Windows/Linux CMake builds + `cargo-packager` / CPack bundle definitions) plus a protocol-level loopback/socket smoke test verifying handshake, drawer toggle, verified-origin push, and fail-closed `OnBeforeResourceLoad`.

**Out of scope** (name the todo that covers it):

- App-specific React/Vite UIs (belong in consuming repos such as Harmattan and Job Agent).
- Commercial code-signing certificates or Widevine DRM licensing (configured per consuming app's release secrets).

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/native/cef-host/CMakeLists.txt` | (new) Cross-platform CMake build targeting pinned Spotify CEF 156+ binaries |
| `packages/browser-boundary/native/cef-host/hybrid_shell.h` | (new) Hybrid Alloy + Chrome Views window, handler, and IPC bridge declarations |
| `packages/browser-boundary/native/cef-host/hybrid_shell.cc` | (new) Hybrid shell implementation (`CEF_RUNTIME_STYLE_CHROME` drawer + `CEF_RUNTIME_STYLE_ALLOY` overlay, `OnBeforeResourceLoad`, `OnAddressChange`, CDP fill/upload, IPC) |
| `packages/browser-boundary/native/cef-host/main_mac.mm` | (new) macOS entrypoint and `.app` bundle wiring |
| `packages/browser-boundary/native/cef-host/helper_mac.cc` | (new) macOS CEF sub-process helper entrypoint |
| `packages/browser-boundary/native/cef-host/main_win.cc` | (new) Windows entrypoint and named-pipe ACL setup |
| `packages/browser-boundary/native/cef-host/main_linux.cc` | (new) Linux Views entrypoint and Unix socket setup |
| `packages/browser-boundary/native/cef-host/packaging/README.md` | (new) `cargo-packager` / CPack packaging recipes for macOS `.dmg`/`.app`, Windows `.msi`/`.exe`, Linux `.AppImage`/`.deb` |
| `packages/browser-boundary/native/cef-host/README.md` | (new) Build instructions, config flags, and security invariants |

## Steps

- [ ] Port and generalize the verified Harmattan CEF 156 macOS spike (`hybrid_shell.h`, `hybrid_shell.cc`, `main_mac.mm`, `helper_mac.cc`, `CMakeLists.txt`) into `packages/browser-boundary/native/cef-host/` with app title, app URL, cache dir, and IPC socket/pipe path passed via configuration rather than hardcoded strings.
- [ ] Enforce CEF 156 `CefRequestContext` rules in `hybrid_shell.cc`: use already-initialized global `nullptr` context (`settings.root_cache_path`) for the persistent Chrome store pane and isolated in-memory `CefRequestContext` for the Alloy App UI pane (never synchronous disk `CefRequestContext` inside `OnWindowCreated`).
- [ ] Implement the 256-bit bearer-token JSON-RPC server over Unix domain socket (`chmod 0600`) on macOS/Linux and user-SID-restricted named pipe on Windows, completing the per-pane handshake (`storePaneRuntimeStyle: "chrome"`, `appPaneRuntimeStyle: "alloy"`) expected by `Z6`.
- [ ] Wire `setDrawerState` (`inside_border_insets` split layout), host-pushed `onVerifiedOriginChanged` from `CefDisplayHandler::OnAddressChange`, fail-closed `CefResourceRequestHandler::OnBeforeResourceLoad`, and CDP `Input.insertText` + `DOM.setFileInputFiles`.
- [ ] Add `main_win.cc`, `main_linux.cc`, and CPack / `cargo-packager` packaging configs, verifying zero User-Agent/header spoofing exists anywhere in the C++ code.
- [ ] Verify macOS local CMake build and end-to-end IPC handshake test against `Z6`'s `CefHybridViewsAdapter`.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Broker process exits or IPC socket drops while external site loads a subresource | `OnBeforeResourceLoad` returns `RV_CANCEL` (fail closed) |
| Local process connects to Unix socket / named pipe without valid 256-bit bearer token | Connection closed immediately before parsing RPC body |
| App launches with drawer hidden (`visible: false`) | Window renders 100% chromeless Alloy App UI overlay with zero visible address bar or Chrome shortcuts |
| `setDrawerState({ visible: true, url: "https://www2.hm.com/..." })` invoked | Chrome drawer expands cleanly via `inside_border_insets` and pushes `onVerifiedOriginChanged` on navigation |
| Webpage JS inside Chrome drawer attempts `history.pushState` or renders fake lock icon | `onVerifiedOriginChanged` reflects true `CefDisplayHandler::OnAddressChange` URL and HTTPS flag only |
| Synchronous disk `CefRequestContext` creation avoided inside `OnWindowCreated` | Window initializes reliably without stalling Chrome browser bootstrap |

## Acceptance criteria

- [ ] `packages/browser-boundary/native/cef-host/` compiles cleanly on macOS ARM64 against CEF 156+ and passes an end-to-end handshake + drawer + `OnBeforeResourceLoad` smoke test with `Z6`'s `CefHybridViewsAdapter`.
- [ ] `CMakeLists.txt` and platform entrypoints (`main_mac.mm`, `main_win.cc`, `main_linux.cc`) plus packaging configs cover macOS, Windows, and Linux cleanly.
- [ ] Zero User-Agent, `Sec-CH-UA`, or TLS/fingerprint spoofing exists anywhere in the C++ host.

## Tests

- Native CMake build check + end-to-end IPC integration test connecting `Z6`'s `CefHybridViewsAdapter` to the compiled `cef-host` binary (skipped cleanly when `CEF_ROOT` is unset in unit-only CI, run in the dedicated native build workflow).

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/browser-boundary/README.md` (link to `native/cef-host/README.md` and packaging guide).
- `biome.json` / `knip.jsonc` (ignore `packages/browser-boundary/native/**` for JS/TS linters if needed).

## Risks and open questions

- This todo is size L, so split it into chained todos (`Z6b1`, `Z6b2`, …) before anyone claims it: nine new native files, three platform entrypoints, CI and packaging exceed one reviewable pull request.
- Confirm CI runner disk/cache budget for pre-built Spotify CEF tarballs (~200 MB compressed per platform) on GitHub Actions or self-hosted runners.
- On Linux Wayland vs X11, verify Ozone/Views focus behavior for `AddOverlayView` during `setDrawerState` transitions.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z6b`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z6b`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
