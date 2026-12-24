# 0064. Decouple `@buildanagent/browser-boundary` behind a shell-agnostic `BrowserShellAdapter` covering Real Chrome Side Panel, CEF Chrome Runtime, and Electron

- **Status:** Accepted (owner, 2026-12-24)
- **Date:** 2026-12-24
- **Plan:** [security-and-browser-boundary.md §2, SB3](../plans/security-and-browser-boundary.md#sb3-buildanagentbrowser-boundary-is-shell-agnostic-across-chrome-side-panel-cef-and-electron-accepted-adr-0064)

## Context

Harmattan's Electron spike demonstrated that stock Electron embeds Chromium's minimal Content Layer (`content/`), omitting the full Chrome browser runtime (`chrome/`). Strict retail and job-board edge firewalls (Akamai on H&M and ASOS HTML, Cloudflare on Lyst and Apollo) reject stock `WebContentsView` navigation even during manual human browsing, while Google Sign-In, Passkeys, and native extensions behave differently from desktop Chromium.

Spoofing `User-Agent`, `Sec-CH-UA`, or TLS fingerprints and attempting to defeat Akamai Bot Manager, Cloudflare Turnstile, or hCaptcha violate our security principles and break on edge updates. Users instead need genuine Chromium browsing backed by the exact same blind security boundary.

## Decision

1. **Separate the browser security core from the browser shell.** `@buildanagent/browser-boundary` defines a pure TypeScript broker core (dual `public`/`auth` partition routing, egress policy checks, OS-vault `KeyStore`, blind CDP `Input.insertText` fills, `scrubSecrets()` snapshot redaction, and `interactive_handoff_v1` pause orchestration) communicating through a shell-agnostic `BrowserShellAdapter` interface and typed local JSON-RPC / Native Messaging protocol.
2. **Support three legitimate Chromium-backed shells with zero spoofing:**
   - **Real Chrome / Chromium Side Panel + Native Messaging (primary fast path):** Users browse in their actual installed Chrome/Chromium browser with 100% native compatibility and zero browser bundle bloat, while the agent workspace renders in `chrome.sidePanel`.
   - **CEF with `CEF_RUNTIME_STYLE_CHROME` (standalone desktop path):** Embeds Chromium's post-M128 official Chrome bootstrap via pre-built Spotify CEF binaries inside a native C++/Rust single-window split-pane shell, retaining native Chrome profiles, extensions, CDP, and request interception without maintaining a full Chromium fork.
   - **Electron compatibility adapter:** Preserves compatibility with lightweight `WebContentsView` spikes and automated harness tests, routing edge blocks to the system browser via `openExternal`.
3. **Never spoof identity or bypass bot checks.** Any authentication step, 2FA/OTP prompt, payment entry, Google OAuth flow, or anti-bot challenge triggers `interactive_handoff_v1` (or `openExternal`) so the user acts directly in a visible browser.

## Consequences

- Swapping from Chrome Side Panel to a standalone CEF desktop window changes only the `BrowserShellAdapter` transport; every permission rule, capability lease, `check.ts` verifier, approval card, and receipt stays untouched.
- CEF shells remain explicit about embedded limits (Google Sign-In and Widevine DRM still fall back to `openExternal` when required).
- The project avoids the 4-week security rebase and build infrastructure burden of a custom Chromium fork.
