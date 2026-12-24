# Chromium Desktop Browser Shells: Real Chrome, CEF Chrome Runtime, and Electron

Desktop agents that browse live retail, banking, and job-application websites must let users browse the web normally without User-Agent spoofing, TLS or fingerprint spoofing, or anti-bot workarounds. Stock Electron embeds Chromium's stripped-down Content Layer (`content/`) rather than the full Chrome browser runtime (`chrome/`), which causes Akamai and Cloudflare retail perimeters, Google Sign-In, Passkeys, and browser extensions to treat Electron differently from desktop Chromium. In this report, we compare the three legitimate Chromium-backed desktop shell architectures—Real Chrome Side Panel with Native Messaging, Chromium Embedded Framework (CEF) using `CEF_RUNTIME_STYLE_CHROME`, and a full Chromium fork—and specify a shell-agnostic `BrowserShellAdapter` contract for `@buildanagent/browser-boundary`.

## Why Electron's Content Layer diverges from desktop Chromium

Electron builds on Chromium's Content API (`content/`, analogous to `content_shell`) combined with a Node.js runtime, omitting Chrome's upper browser layer (`chrome/`). Because that layer owns native Chrome profiles, extension APIs, Chrome's built-in PDF viewer, Google OAuth trust signals, and standard Chrome bootstrap behavior, strict edge web application firewalls (such as Akamai on H&M cold product pages and ASOS HTML, or Cloudflare Managed Challenges on Lyst and Apollo) frequently reject stock `WebContentsView` sessions with `HTTP 403` even during ordinary human clicks.

Upgrading Electron to newer major versions keeps the underlying V8 and Blink engines current, yet it cannot close the architectural gap because Electron intentionally remains on `content/`. Spoofing `User-Agent`, `Sec-CH-UA`, or TLS fingerprints violates our non-bypass policy and produces fragile regressions on every edge update. Users who want genuine Chromium browsing need a shell powered by the full Chromium/Chrome browser runtime.

## Comparing the three legitimate Chromium-backed desktop shells

Three non-spoofing architectures give users a genuine Chromium browsing experience while keeping the Blind Security Broker, egress allowlist, and handoff state machine in host code outside the LLM.

| Architecture | Runtime engine | Window layout | Chromium parity | Engineering and maintenance cost |
| --- | --- | --- | --- | --- |
| **Shell A: Real Chrome / Chromium + Side Panel Extension + Native Messaging** | User's installed Chrome, Chromium, or Aside binary | Docked inside Chrome via `chrome.sidePanel` next to live tabs | **100%** (native TLS/HTTP2, Passkeys, Google Sign-In, Widevine, real profiles and extensions) | **Low** — 0 MB browser bundle, zero Chromium rebase tax |
| **Shell B: CEF with Chrome Runtime (`CEF_RUNTIME_STYLE_CHROME`)** | Full Chromium `chrome/` bootstrap (post-M128) via pre-built Spotify CEF binaries | **Single standalone desktop window** (split-pane catalog/agent + embedded Chromium) | **High** (real Chrome bootstrap, profiles, native extensions, PDF viewer, DevTools; *see caveats below*) | **Medium** — ~150–200 MB binary bundle, native C++ or Rust host glue, periodic CEF updates |
| **Shell C: Full Chromium Fork** *(Brave / Arc / Aside model)* | Custom-compiled Chromium C++ source tree | **Single standalone browser** with custom UI chrome | **High** (full control over browser chrome and vault) | **Very high** — 64 GB+ RAM multi-hour builds, 4-week Chromium security rebases, Widevine licensing |

### Shell A: Real Chrome / Chromium + MV3 Side Panel + Native Messaging (fastest ship)

In Shell A, the user browses Zara, H&M, ASOS, Lyst, Craigslist, LinkedIn, Apollo, and Workday directly in their actual Chrome or Chromium browser. The app's agent workspace renders inside Chrome's native `chrome.sidePanel`, while the `@buildanagent/browser-boundary` broker runs as a local Node host connected through Chrome Native Messaging (or authenticated loopback IPC). Raw session cookies stay inside Chrome's cookie jar and never reach the LLM; only redacted accessibility snapshots and structured public JSON cross into the broker. Checkout, 2FA, Passkeys, and anti-bot challenges occur natively inside the user's real tab.

### Shell B: CEF with `CEF_RUNTIME_STYLE_CHROME` (standalone single-window desktop app)

Chromium Embedded Framework (CEF) is a BSD-licensed C/C++ library used in production by Spotify Desktop, Steam, OBS Studio, JetBrains IDEs (JCEF), and Adobe Creative Cloud. Since Chromium M128, CEF retired its legacy Alloy bootstrap and initializes every browser on the official Chrome bootstrap, exposing **`CEF_RUNTIME_STYLE_CHROME`** (the full `chrome/` browser layer with native Chrome profiles, Chrome extensions, PDF viewer, DevTools, and main-process request interception). Applications embed pre-built Spotify CEF binary distributions inside a small C++ or Rust host (such as `cef-rs`) without compiling Chromium from source, while keeping the TypeScript UI and `buildanagent` security broker out-of-process over a typed local IPC bridge.

Two practical limits apply to CEF even with `CEF_RUNTIME_STYLE_CHROME` enabled:

1. **Google Sign-In and Widevine:** Google restricts OAuth sign-in inside embedded browser frameworks, and unbranded Chromium/CEF builds omit signed Google Chrome DRM components unless licensed separately. System-browser handoff (`openExternal`) remains the compliant fallback for Google OAuth flows.
2. **Fresh profile reputation:** Brand-new empty browser profiles with no prior organic session history can still encounter initial edge challenges on strict bot-scored sites until the user completes the challenge directly in the visible CEF pane (`interactive_handoff_v1`).

### Shell C: Full Chromium Fork

Forking Chromium grants complete ownership of tab strips, address bars, and built-in sidebars, yet requires dedicated release infrastructure to track Chromium's four-week security cadence. Unless building a general-purpose standalone browser product, maintaining a fork diverts engineering capacity away from the agent security boundary and application workflows.

## Decoupling `@buildanagent/browser-boundary` behind `BrowserShellAdapter`

Because the security guarantees—egress allowlists, secret scrubbing, blind credential fills, capability leases, approval cards, and `interactive_handoff_v1` takeovers—are identical across shells, `@buildanagent/browser-boundary` must never hardcode Electron APIs. Instead, the package separates a pure TypeScript broker core from a thin **`BrowserShellAdapter`** interface and a local JSON-RPC bridge:

```ts
export interface BrowserShellAdapter {
  readonly kind: "chrome-sidepanel" | "cef-chrome-runtime" | "electron";
  navigate(target: { partition: "public" | "auth"; url: string }): Promise<{ finalUrl: string; status: number }>;
  snapshotAccessibility(opts: { partition: "public" | "auth"; maxNodes?: number }): Promise<RedactedSnapshot>;
  blindInsertText(opts: { partition: "auth"; targetRef: string; secretHandle: string }): Promise<void>;
  presentInteractiveHandoff(request: InteractiveHandoffRequest): Promise<HandoffResolution>;
  readSessionReadySignal(host: string): Promise<{ authenticated: boolean; cookieNames: readonly string[] }>;
  openExternal(url: string): Promise<void>;
}
```

Each shell implements only the transport and browser-lifecycle glue:

- **Chrome Side Panel adapter (`Z5`):** Connects to a Chrome MV3 extension over Native Messaging (`stdin`/`stdout` length-prefixed JSON) to drive active tabs, capture redacted snapshots, and surface handoff cards in `chrome.sidePanel`.
- **CEF Chrome Runtime adapter (`Z6`):** Connects over a typed loopback/Unix-socket JSON-RPC bridge to a native C++ or Rust CEF host running `CEF_RUNTIME_STYLE_CHROME`, routing `CefRequestHandler` egress checks through `buildanagent`'s `PermissionPipeline`, mapping `CefRequestContext` to `public` vs `auth` partitions, and exposing CDP `Input.insertText` for blind Keychain fills.
- **Electron compatibility adapter (`Z6`):** Wraps existing `WebContentsView` + dual `session.fromPartition()` code for lightweight spikes and tests while inheriting the exact same security broker and `openExternal` fallback.

## Recommendation

Adopt the **two-stage shell strategy** in `@buildanagent/browser-boundary`: build the shell-agnostic broker core first (`Z4`), ship the **Real Chrome Side Panel + Native Messaging adapter** (`Z5`) for immediate 100% genuine Chromium compatibility with zero native build tax, and add the **CEF `CEF_RUNTIME_STYLE_CHROME` adapter** (`Z6`) for standalone single-window desktop apps without changing a single line of policy, verifier, or handoff code.
