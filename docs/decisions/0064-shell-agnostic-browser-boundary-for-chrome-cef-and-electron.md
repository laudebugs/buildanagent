# 0064. Decouple `@buildanagent/browser-boundary` behind `BrowserShellAdapter`, with a thin C++ CEF 156 Hybrid Views shell as primary desktop shell

- **Status:** Accepted (owner, 2026-12-24; updated after verified CEF 156 macOS ARM64 spike)
- **Date:** 2026-12-24
- **Plan:** [security-and-browser-boundary.md §2, SB3](../plans/security-and-browser-boundary.md#sb3-buildanagentbrowser-boundary-is-shell-agnostic-with-cef-156-hybrid-views-as-primary-shell-accepted-adr-0064)

## Context

Harmattan's Electron spike demonstrated that stock Electron embeds Chromium's minimal Content Layer (`content/`), omitting the full Chrome browser runtime (`chrome/`). Strict retail and job-board edge firewalls (Akamai on H&M and ASOS HTML, Cloudflare on Lyst and Apollo) reject stock `WebContentsView` navigation even during manual human browsing, while Google Sign-In, Passkeys, and native extensions behave differently from desktop Chromium.

A live macOS ARM64 spike on **CEF 156 (`Chromium 156.0.8078.149`)** verified a Hybrid Views window (`ChromeWindowOneBrowserViewOneAlloyOverlay`) loading Harmattan (`HTTP 200`) alongside live H&M, Zara, ASOS, Lyst, and Craigslist (`HTTP 200`, zero User-Agent or fingerprint spoofing, zero Akamai `Access Denied`). These loads are our spike's results on one machine and one network, and no vendor states how it classifies CEF. Spoofing headers or attempting to defeat Akamai Bot Manager, Cloudflare Turnstile, or hCaptcha violates our security principles and remains prohibited.

## Decision

1. **Separate the browser security core from the browser shell.** `@buildanagent/browser-boundary` defines a pure TypeScript broker core (partition routing, egress policy checks, OS-vault `KeyStore` backed by `@napi-rs/keyring`, blind CDP `Input.insertText` fills, SHA-256-verified `blindUploadApprovedFile` via CDP `DOM.setFileInputFiles`, `scrubSecrets()` snapshot redaction, `setDrawerState`, un-spoofable `onVerifiedOriginChanged` origin events, and `interactive_handoff_v1` pause orchestration) communicating through a shell-agnostic `BrowserShellAdapter` interface and token-authenticated local IPC bridge.
2. **Standardize on the thin cross-platform C++ CEF 156 Hybrid Views shell, with a Node 24 broker and a React/Vite UI, as the primary desktop shell (`Z6`, `Z6b`):**
   - Uses pre-built Spotify CEF binaries on macOS, Windows, and Linux without compiling Chromium from source.
   - Hosts at most one `CEF_RUNTIME_STYLE_CHROME` `CefBrowserView` (`CEF_CTT_NONE`) for the live external site drawer paired with a `CEF_RUNTIME_STYLE_ALLOY` `CefBrowserView` (`AddOverlayView`) for the chromeless Trusted App UI. No toolbar shows by default, and the host denies every Chrome command off its allow-list through `CefCommandHandler::OnChromeCommand`, because Chrome's accelerators stay registered in the Chrome-style pane ([`cef_command_handler.h`](https://github.com/chromiumembedded/cef/blob/8078/include/cef_command_handler.h#L51-L66)).
   - Validates per-pane runtime styles on handshake (`storePaneRuntimeStyle: "chrome"` required; `appPaneRuntimeStyle: "alloy" | "chrome"`).
   - Uses the already-initialized global `CefRequestContext` (`nullptr`) for the persistent live `auth`/store Chrome pane, which CEF's source at branch `8078` binds to Chrome's initial disk profile under `settings.root_cache_path` whatever `cache_path` holds ([`chrome_browser_main_extra_parts_cef.cc`](https://github.com/chromiumembedded/cef/blob/8078/libcef/browser/chrome/chrome_browser_main_extra_parts_cef.cc#L41-L56); [commit 73082fd](https://github.com/chromiumembedded/cef/commit/73082fd2ced94905ba0c2125e5da581d1a7a0466), February 2023), although the header still describes an empty `cache_path` as in-memory "incognito mode". Nobody has run that check, so `Z6b` asserts at startup that `CefRequestContext::GetGlobalContext()->GetCachePath()` is non-empty and confirms in a relaunch test that a cookie survives.
   - Uses an isolated in-memory `CefRequestContext`, created explicitly with an empty `CefRequestContextSettings.cache_path`, for the Alloy App UI pane, and host `fetch()` (or a context used only after `CefRequestContextHandler::OnRequestContextInitialized()`) for unauthenticated `public` reads.
   - Returns the fail-closed resource handler from both `CefRequestHandler::GetResourceRequestHandler` and `CefRequestContextHandler::GetResourceRequestHandler`, because only the context-level getter sees requests that have no browser, such as a service worker's ([`cef_request_context_handler.h`](https://github.com/chromiumembedded/cef/blob/8078/include/cef_request_context_handler.h#L64-L96)).
   - Ships one reusable C++ CEF Views host (`Z6b`) shared across Harmattan, the Job Agent app, and future desktop apps.
3. **Keep Electron compatibility (`Z6`) and Real Chrome Side Panel (`Z5`) as secondary adapters:**
   - **Real Chrome / Chromium Side Panel + Native Messaging (`Z5`):** Optional zero-bundle shell inside the user's installed Chrome browser.
   - **Electron compatibility adapter (`Z6`):** Thin structural delegate wrapper (zero direct `electron` dependency) for legacy spikes and offline tests.
4. **Never spoof identity or bypass bot checks.** Authentication, 2FA/OTP, Google OAuth (`accounts.google.com`), Widevine DRM on services that require a VMP-verified client, H.264-only video where pre-built CEF omits `proprietary_codecs`, payment entry, and anti-bot challenges escalate cleanly to `interactive_handoff_v1` or `openExternal`.

## Consequences

- Both Harmattan and the Job Agent app share one cross-platform C++ CEF 156 Views host (`Z6b`) and one TypeScript security broker (`Z4`, `Z6`), eliminating duplicated native glue and Electron Akamai blocks.
- Shell A costs each app a large bundle: the official CEF `156.0.35` archives hold about 350 MB on disk for macOS ARM64 and about 430–445 MB for Windows x64 before our own code, or about 106 MB and 141–143 MB as an xz-compressed download (measured December 2026; [research report](../research/security-boundary/chromium-browser-shells-and-cef.md#comparing-the-three-legitimate-chromium-backed-desktop-shells)).
- Resume and document uploads in the Job Agent app (`Workday`, `Ashby`, `Greenhouse`, `Lever`, `Indeed`) require owner-approved SHA-256 verification before CDP `DOM.setFileInputFiles`, preventing prompt injection from exfiltrating arbitrary local files.
- Swapping between the primary CEF desktop app and the optional Chrome Side Panel extension changes only the `BrowserShellAdapter` transport; every policy rule, capability lease, `check.ts` verifier, approval card, and receipt remains identical.
- The project avoids the two-week Chromium milestone rebase, the weekly security refreshes (as of December 2026) and the build infrastructure burden of a custom Chromium fork.
