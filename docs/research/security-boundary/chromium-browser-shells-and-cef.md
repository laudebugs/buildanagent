# Chromium Desktop Browser Shells: CEF 156 Hybrid Views, Real Chrome Side Panel, and Electron

Desktop agents that browse live retail, banking, and job-application websites must let users browse normally without User-Agent spoofing, TLS or fingerprint spoofing, or anti-bot workarounds. Stock Electron embeds Chromium's stripped-down Content Layer (`content/`) rather than the full Chrome browser runtime (`chrome/`), which causes Akamai and Cloudflare retail perimeters, Google Sign-In, Passkeys, and extensions to treat Electron differently from desktop Chromium. A live macOS ARM64 spike using **CEF 156 (`Chromium 156.0.8078.149`)** in a Hybrid Alloy + Chrome Views window verified `HTTP 200` loads across Harmattan alongside live H&M, Zara, ASOS, Lyst, and Craigslist with zero spoofing and zero Akamai `Access Denied` blocks. In this report, we compare the three legitimate Chromium-backed desktop shell architectures, record the concrete CEF 156 runtime constraints verified in the spike, and specify the shell-agnostic `BrowserShellAdapter` contract for `@buildanagent/browser-boundary`.

## Why Electron's Content Layer diverges from desktop Chromium

Electron builds on Chromium's Content API (`content/`, analogous to `content_shell`) combined with a Node.js runtime, omitting Chrome's upper browser layer (`chrome/`). Because that layer owns native Chrome profiles, extension APIs, Chrome's built-in PDF viewer, and standard Chrome bootstrap behavior, strict edge web application firewalls (such as Akamai on H&M cold product pages and ASOS HTML, or Cloudflare Managed Challenges on Lyst and Apollo) frequently reject stock `WebContentsView` sessions with `HTTP 403` even during ordinary human clicks.

Upgrading Electron to newer major versions keeps V8 and Blink current, yet it cannot close the architectural gap because Electron remains on `content/`. Spoofing `User-Agent`, `Sec-CH-UA`, or TLS fingerprints violates our non-bypass policy and produces fragile regressions on every edge update. Users who want genuine Chromium browsing need a shell powered by the full Chromium/Chrome browser runtime.

## Comparing the three legitimate Chromium-backed desktop shells

Three non-spoofing architectures provide genuine Chromium browsing while keeping the Blind Security Broker, egress allowlist, and handoff state machine in host code outside the LLM.

| Architecture | Runtime engine | Window layout | Chromium parity | Engineering and maintenance cost |
| --- | --- | --- | --- | --- |
| **Shell A (Primary): Thin C++ CEF 156 Hybrid Views Shell + Node 24 Broker** | Official Chromium `chrome/` bootstrap (`CEF_RUNTIME_STYLE_CHROME`) for external sites + `CEF_RUNTIME_STYLE_ALLOY` overlay for Trusted App UI via pre-built Spotify CEF binaries | **Single standalone cross-platform desktop window** (100% chromeless app canvas + split-pane live drawer on demand) | **High** (verified `HTTP 200` on H&M, Zara, ASOS, Lyst, Craigslist with zero spoofing; *see three caveats below*) | **Medium** — ~150–200 MB binary bundle, reusable thin C++ Views host (`hybrid_shell.cc`) shared across apps, periodic CEF bumps |
| **Shell B (Optional / Secondary): Real Chrome / Chromium + MV3 Side Panel + Native Messaging** | User's installed Chrome, Chromium, or Aside binary | Docked inside Chrome via `chrome.sidePanel` next to live tabs | **100%** (native TLS/HTTP2, Passkeys, Google Sign-In, Widevine, proprietary H.264/MP4 codecs, real profiles) | **Low** — 0 MB browser bundle, zero Chromium rebase tax |
| **Shell C (Not adopted): Full Chromium Fork** *(Brave / Arc / Aside model)* | Custom-compiled Chromium C++ source tree | **Single standalone browser** with custom UI chrome | **High** (full control over browser chrome and vault) | **Very high** — 64 GB+ RAM multi-hour builds, 4-week Chromium security rebases, Widevine licensing |

### Shell A (Primary): Thin cross-platform C++ CEF 156 Hybrid Views shell

Chromium Embedded Framework (CEF) is a BSD-licensed C/C++ library used in production by Spotify Desktop, Steam, OBS Studio, JetBrains IDEs (JCEF), and Adobe Creative Cloud. Since Chromium M128, CEF retired its legacy Alloy bootstrap and initializes every application on the official Chrome bootstrap, exposing **`CEF_RUNTIME_STYLE_CHROME`** alongside **`CEF_RUNTIME_STYLE_ALLOY`** overlays. Embedding pre-built Spotify CEF binary distributions inside one reusable thin C++ Views host (`hybrid_shell.cc`, `CMakeLists.txt`, `main_mac.mm`, `main_win.cc`, `main_linux.cc`) avoids multi-hour Chromium builds while keeping the TypeScript/Node 24 `buildanagent`/`jaxon` security broker and React/Vite UI cleanly decoupled over authenticated local IPC.

The live Harmattan CEF 156 (`Chromium 156.0.8078.149`) spike on macOS ARM64 verified three critical CEF 156 runtime rules that the adapter and host shell must encode directly:

1. **Hybrid per-pane runtime style (`ChromeWindowOneBrowserViewOneAlloyOverlay`):** Per CEF 156 (`tests/ceftests/views/browser_view_unittest.cc` and `cef_types_runtime.h`), a single chromeless Chrome-style `CefWindow` hosts **at most one** `CEF_RUNTIME_STYLE_CHROME` `CefBrowserView` (direct child, `CEF_CTT_NONE`) for the live external site drawer, paired with a `CEF_RUNTIME_STYLE_ALLOY` `CefBrowserView` (`AddOverlayView`) for the trusted App UI. This layout guarantees 0% browser chrome and zero Chrome shortcut leakage in the app canvas while preserving full Chrome runtime parity for live retailer and ATS pages.
2. **`CefRequestContext` partitioning and initialization order:** Creating a brand-new disk `CefRequestContext` synchronously inside `OnWindowCreated` stalls Chrome browser initialization unless callers wait for `OnRequestContextInitialized()`. The verified isolation model uses the already-initialized global `CefRequestContext` (`nullptr`, backed by `settings.root_cache_path`) for the persistent live `auth`/store Chrome pane, an isolated in-memory `CefRequestContext` for the Alloy App UI pane, and host-side `fetch()` (or an asynchronously initialized separate context awaiting `OnRequestContextInitialized()`) for unauthenticated `public` reads.
3. **Drawer visibility and un-spoofable host origin events:** Apps stay 100% chromeless canvas by default and reveal the live Chrome drawer via `inside_border_insets` split layout only when needed (checkout, login, CAPTCHA, or inspection). Verified navigation origins flow strictly from `CefDisplayHandler::OnAddressChange` into the trusted broker so neither webpage DOM nor LLM prose can spoof the active host or HTTPS status.

Three practical caveats apply to pre-built Spotify CEF binaries even with `CEF_RUNTIME_STYLE_CHROME` enabled:

1. **Google Sign-In and Widevine:** Google restricts OAuth sign-in inside embedded browser frameworks, and unbranded CEF builds omit licensed Widevine DRM unless licensed separately. System-browser handoff (`openExternal`) remains the compliant fallback for Google OAuth flows.
2. **Proprietary video codecs (`proprietary_codecs`):** Pre-built Spotify CEF binaries omit `proprietary_codecs` (H.264/MP4, such as ASOS catwalk videos). WebM, VP9, AV1, and all image formats render natively; H.264-only media can fall back to static poster frames or `openExternal`.
3. **Fresh profile reputation:** Brand-new empty browser profiles with no prior organic session history can still trigger initial challenges on strict bot-scored sites until the user clears the challenge directly in the visible CEF Chrome drawer (`interactive_handoff_v1`).

### Shell B (Secondary): Real Chrome / Chromium + MV3 Side Panel + Native Messaging

When a user wants zero browser binary footprint or full Google Sign-In / Widevine / H.264 codec support inside their existing Chrome browser, the optional Chrome MV3 Side Panel adapter renders the agent workspace in `chrome.sidePanel` and communicates with the exact same local Node 24 `@buildanagent/browser-boundary` broker over Chrome Native Messaging.

### Shell C (Not adopted): Full Chromium Fork

Forking Chromium grants complete ownership of tab strips and browser chrome, yet requires dedicated release infrastructure to track Chromium's four-week security cadence. A thin reusable C++ CEF 156 Views shell captures the single-window split-pane UX without taking on Chromium fork maintenance.

## Decoupling `@buildanagent/browser-boundary` behind `BrowserShellAdapter`

Because the security guarantees—egress allowlists, secret scrubbing, blind credential fills, owner-approved file uploads, capability leases, approval cards, and `interactive_handoff_v1` takeovers—are identical across shells, `@buildanagent/browser-boundary` separates its pure TypeScript broker core from a thin **`BrowserShellAdapter`** interface and a local JSON-RPC bridge:

```ts
export interface BrowserShellAdapter {
  readonly kind: "cef-chrome-runtime" | "chrome-sidepanel" | "electron";
  navigate(target: { partition: "public" | "auth"; url: string }): Promise<{ finalUrl: string; status: number }>;
  setDrawerState(opts: { visible: boolean; url?: string; showLocationBar?: boolean }): Promise<void>;
  onVerifiedOriginChanged(
    listener: (event: { url: string; host: string; isHttps: boolean }) => void,
  ): () => void;
  snapshotAccessibility(opts: { partition: "public" | "auth"; maxNodes?: number }): Promise<RedactedSnapshot>;
  blindInsertText(opts: { partition: "auth"; targetRef: string; secretHandle: string }): Promise<void>;
  blindUploadApprovedFile(opts: {
    partition: "auth";
    targetRef: string;
    artifactPath: string;
    expectedSha256: string;
  }): Promise<void>;
  presentInteractiveHandoff(request: InteractiveHandoffRequest): Promise<HandoffResolution>;
  readSessionReadySignal(host: string): Promise<{ authenticated: boolean; cookieNames: readonly string[] }>;
  openExternal(url: string): Promise<void>;
}
```

Each shell implements only transport and lifecycle glue:

- **CEF 156 Hybrid Views adapter (`Z6`) + reusable C++ host shell (`Z6b`):** Primary desktop architecture. Connects over Unix domain socket / Windows named pipe JSON-RPC authenticated by a per-launch 256-bit random bearer token; validates per-pane runtime styles (`storePaneRuntimeStyle: "chrome"` required, `appPaneRuntimeStyle: "alloy" | "chrome"`); routes `CefRequestHandler::OnBeforeResourceLoad` egress checks fail-closed through `PermissionPipeline`; pushes un-spoofable `onVerifiedOriginChanged` events from `CefDisplayHandler::OnAddressChange`; and uses CDP `Input.insertText` for blind Keychain fills and SHA-256-verified CDP `DOM.setFileInputFiles` for owner-approved resume/document uploads.
- **Electron compatibility adapter (`Z6`):** Wraps injected `WebContentsView` + `session` delegates with zero direct `electron` dependency for legacy spikes and offline tests.
- **Chrome Side Panel adapter (`Z5`):** Secondary zero-bundle option connecting to an MV3 Chrome extension over length-prefixed Native Messaging JSON-RPC.

## Recommendation

Adopt **Option 1 (Thin cross-platform C++ CEF 156 Hybrid Views shell + TypeScript/Node 24 `buildanagent`/`jaxon` broker + React/Vite UI)** as the primary desktop shell for both Harmattan and the Job Agent application. Ship the shell-agnostic broker core (`Z4`), prioritize the CEF 156 TypeScript adapter (`Z6`) and reusable cross-platform C++ CEF host shell (`Z6b`), and keep the Real Chrome Side Panel adapter (`Z5`) as a drop-in optional shell sharing the exact same broker contract.
