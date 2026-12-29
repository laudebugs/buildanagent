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
  - `hybrid_shell.h` and `hybrid_shell.cc`: single chromeless Chrome-style `CefWindow` hosting one `CEF_RUNTIME_STYLE_CHROME` `CefBrowserView` (`CEF_CTT_NONE`, global `CefRequestContext`) for the live external site drawer plus one `CEF_RUNTIME_STYLE_ALLOY` `CefBrowserView` (`AddOverlayView`, isolated in-memory `CefRequestContext` created explicitly with an empty `CefRequestContextSettings.cache_path`) for the chromeless Trusted App UI,
  - Global-context persistence check: CEF's source at branch `8078` binds the global context to Chrome's initial disk profile under `settings.root_cache_path` whatever `cache_path` holds ([`chrome_browser_main_extra_parts_cef.cc`](https://github.com/chromiumembedded/cef/blob/8078/libcef/browser/chrome/chrome_browser_main_extra_parts_cef.cc#L41-L56)), while the header [`cef_types.h`](https://github.com/chromiumembedded/cef/blob/8078/include/internal/cef_types.h#L282-L296) still describes an empty `cache_path` as in-memory "incognito mode". The host asserts at startup that `CefRequestContext::GetGlobalContext()->GetCachePath()` is non-empty, and a relaunch test confirms that a cookie survives. Recommended: set both `root_cache_path` and `cache_path`, so persistence depends on neither reading,
  - `CefCommandHandler::OnChromeCommand` that denies every Chrome command off an allow-list, as CEF's sample does ([`client_handler.cc`](https://github.com/chromiumembedded/cef/blob/8078/tests/cefclient/browser/client_handler.cc#L620-L647)). `CEF_CTT_NONE` hides the toolbar, but Chrome's accelerators stay registered in the Chrome-style pane and CEF documents no guarantee that they stay silent,
  - `inside_border_insets` split layout controlled by `setDrawerState({ visible, url?, showLocationBar? })`,
  - `CefDisplayHandler::OnAddressChange` for a change without a load, and one event for each page load, a reload included, pushing un-spoofable `onVerifiedOriginChanged({ url, host, isHttps, partition })` events to the broker, one for each load or change,
  - Fail-closed `CefRequestHandler::OnBeforeBrowse` and `CefResourceRequestHandler::OnBeforeResourceLoad` calling the Node 24 broker (canceling on deny, error, or timeout). The host returns the resource handler from both `CefRequestHandler::GetResourceRequestHandler` and `CefRequestContextHandler::GetResourceRequestHandler`, because only the context-level getter sees requests that have no browser, such as a service worker's ([`cef_request_context_handler.h`](https://github.com/chromiumembedded/cef/blob/8078/include/cef_request_context_handler.h#L64-L96)),
  - CDP client wiring for `Accessibility.getFullAXTree`, a blind fill that sets the value of the field the shell checked, and `DOM.setFileInputFiles` (only after broker SHA-256 verification),
  - Token-authenticated local IPC server: Unix domain socket (`0600` permissions) on macOS/Linux and current-user-ACL Windows named pipe (`\\.\pipe\...`) on Windows, requiring the per-launch 256-bit random bearer token passed via env/stdin FD (never argv),
  - Platform entrypoints: `main_mac.mm` + `helper_mac.cc` (macOS `.app` bundle + helper apps), `main_win.cc` (Windows sandbox/subsystem entry), and `main_linux.cc` (GTK/Ozone Views entry).
- Add cross-platform build and packaging configuration (GitHub Actions matrix for macOS/Windows/Linux CMake builds + `cargo-packager` / CPack bundle definitions) plus a protocol-level loopback/socket smoke test verifying handshake, drawer toggle, verified-origin push, and fail-closed `OnBeforeResourceLoad`, including a service worker's request.

**Out of scope** (name the todo that covers it):

- App-specific React/Vite UIs (belong in consuming repos such as Harmattan and Job Agent).
- Commercial code-signing certificates or Widevine VMP signing certificates (configured per consuming app's release secrets). The CDM itself needs no setup here: CEF downloads it at run time through Chromium's component updater ([CEF issue 3149](https://github.com/chromiumembedded/cef/issues/3149)).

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
- [ ] Enforce CEF 156 `CefRequestContext` rules in `hybrid_shell.cc`: use already-initialized global `nullptr` context for the persistent Chrome store pane, and an isolated in-memory `CefRequestContext`, created explicitly with an empty `CefRequestContextSettings.cache_path`, for the Alloy App UI pane. Assert at startup that `CefRequestContext::GetGlobalContext()->GetCachePath()` is non-empty; setting both `root_cache_path` and `cache_path` is recommended. Never create a disk `CefRequestContext` synchronously inside `OnWindowCreated`: create any extra disk context before the window, wait for `CefRequestContextHandler::OnRequestContextInitialized()`, and keep its `cache_path` a single-level child of `root_cache_path` ([CEF issue 3930](https://github.com/chromiumembedded/cef/issues/3930)).
- [ ] Implement `CefCommandHandler::OnChromeCommand` to deny every Chrome command that is not on an allow-list, and run the shortcut-by-shortcut test in [Tests](#tests).
- [ ] Implement the 256-bit bearer-token JSON-RPC server over Unix domain socket (`chmod 0600`) on macOS/Linux and user-SID-restricted named pipe on Windows, completing the per-pane handshake (`storePaneRuntimeStyle: "chrome"`, `appPaneRuntimeStyle: "alloy"`) expected by `Z6`.
- [ ] Wire `setDrawerState` (`inside_border_insets` split layout), host-pushed `onVerifiedOriginChanged` from page loads and, for a change without a load, from `CefDisplayHandler::OnAddressChange`, one report each, fail-closed `CefResourceRequestHandler::OnBeforeResourceLoad` returned from both `CefRequestHandler::GetResourceRequestHandler` and `CefRequestContextHandler::GetResourceRequestHandler`, a blind fill that sets the value of the field the shell checked, and CDP `DOM.setFileInputFiles`.
- [ ] Add `main_win.cc`, `main_linux.cc`, and CPack / `cargo-packager` packaging configs, verifying zero User-Agent/header spoofing exists anywhere in the C++ code.
- [ ] Verify macOS local CMake build and end-to-end IPC handshake test against `Z6`'s `CefHybridViewsAdapter`.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Broker process exits or IPC socket drops while external site loads a subresource | `OnBeforeResourceLoad` returns `RV_CANCEL` (fail closed) |
| Local process connects to Unix socket / named pipe without valid 256-bit bearer token | Connection closed immediately before parsing RPC body |
| App launches with drawer hidden (`visible: false`) | Window renders the chromeless Alloy App UI overlay with no toolbar, and every Chrome command off the allow-list denied |
| `setDrawerState({ visible: true, url: "https://www2.hm.com/..." })` invoked | Chrome drawer expands cleanly via `inside_border_insets` and pushes `onVerifiedOriginChanged` on navigation |
| Webpage JS inside Chrome drawer attempts `history.pushState` or renders fake lock icon | `onVerifiedOriginChanged` reflects true `CefDisplayHandler::OnAddressChange` URL and HTTPS flag only |
| Synchronous disk `CefRequestContext` creation avoided inside `OnWindowCreated` | Window initializes reliably, and `CreateBrowserView` never receives an uninitialized context |
| A Chrome shortcut off the allow-list (new tab, new window, incognito window, focus location, find, print, DevTools, task manager, zoom, full screen) pressed in the Chrome pane or the Alloy canvas | Chrome runs nothing; in the Chrome pane `OnChromeCommand` returns `true` |
| A service worker in the Chrome pane requests a host the broker denies | The handler from `CefRequestContextHandler::GetResourceRequestHandler` cancels the request |
| App relaunches after the Chrome pane set a cookie | `GetGlobalContext()->GetCachePath()` is non-empty and the cookie is still present |

## Acceptance criteria

- [ ] `packages/browser-boundary/native/cef-host/` compiles cleanly on macOS ARM64 against CEF 156+ and passes an end-to-end handshake + drawer + `OnBeforeResourceLoad` smoke test with `Z6`'s `CefHybridViewsAdapter`.
- [ ] `CMakeLists.txt` and platform entrypoints (`main_mac.mm`, `main_win.cc`, `main_linux.cc`) plus packaging configs cover macOS, Windows, and Linux cleanly.
- [ ] Zero User-Agent, `Sec-CH-UA`, or TLS/fingerprint spoofing exists anywhere in the C++ host.
- [ ] The shortcut-by-shortcut test passes: no Chrome command off the allow-list runs in either pane, and the macOS main menu is checked separately.
- [ ] The startup assertion on `GetGlobalContext()->GetCachePath()` holds and a cookie survives a relaunch.
- [ ] A request with no browser (a service worker's) reaches the fail-closed egress hook.

## Tests

- Native CMake build check + end-to-end IPC integration test connecting `Z6`'s `CefHybridViewsAdapter` to the compiled `cef-host` binary (skipped cleanly when `CEF_ROOT` is unset in unit-only CI, run in the dedicated native build workflow).
- Shortcut-by-shortcut test on the built host: press each Chrome shortcut (new tab, new window, incognito window, focus location, find, print, DevTools, task manager, zoom, full screen) in the Chrome pane and in the Alloy canvas, and check the macOS main menu separately. No command off the allow-list may run.
- Persistence test: log `CefRequestContext::GetGlobalContext()->GetCachePath()`, set a cookie, relaunch and read the cookie back.
- Egress test: a service worker's request to a denied host is canceled through the context-level getter.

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
- Confirm CI runner disk/cache budget for pre-built Spotify CEF tarballs (the `156.0.35` minimal archives are 106–143 MB compressed for macOS and Windows and 262 MB for Linux x64 in the [Spotify index](https://cef-builds.spotifycdn.com/index.json), as of December 2026; a macOS ARM64 app is about 350 MB on disk) on GitHub Actions or self-hosted runners.
- On Linux Wayland vs X11, verify Ozone/Views focus behavior for `AddOverlayView` during `setDrawerState` transitions.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z6b`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z6b`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
