# Security and Browser Boundary Plan (Round Z)

- **Status:** In progress (plan and todos ready, 2026-12-24; updated after verified CEF 156 macOS ARM64 spike). `Z1` is done: web rules, signed leases and a local file store for lease counts and revocations. Its cloud stores are `Z9`, `Z10` and `Z11`.
- **Date:** 2026-12-24
- **Research:** [Unified security boundary and handoffs](../research/security-boundary/unified-security-boundary-and-handoffs.md) · [Chromium desktop browser shells and CEF](../research/security-boundary/chromium-browser-shells-and-cef.md) · [Browser use research](../research/browser-use/browser-use.md)
- **ADRs:** [0063](../decisions/0063-buildanagent-shared-security-boundary-and-tier3-opt-in.md) · [0064](../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) · [0065](../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md)
- **Todos:** `Z1`, `Z2`, `Z3`, `Z4`, `Z6`, `Z6b`, `Z5`, `Z7`, `Z8`, `Z9`, `Z10`, `Z11`

## 1. Goal and non-goals

Upgrade `buildanagent` into the canonical shared zero-trust security boundary for desktop and browser agents (starting with Harmattan shopping and the upcoming Job Agent + Resume Builder application). Instead of duplicating host brokers or native C++ CEF shells per application, every consuming app imports one tested stack from `@buildanagent/agent-safety`, `@buildanagent/harness`, `@buildanagent/sdk`, `@buildanagent/browser-boundary`, and a reusable cross-platform C++ CEF 156 Hybrid Views host shell.

**In scope:**
- Extend `@buildanagent/harness` and `@buildanagent/agent-safety` with HTTP/browser policy rules, opt-in Tier 3 Bounded Capability Leases, hardened approval cards, Jaxon sandboxed `check.ts` verifiers, a live runtime Say-Do gate, Ed25519 7-hop receipts, and Offense Board / Taste Loop observers.
- Add `interactive_handoff_v1` to `@buildanagent/sdk` and introduce `@buildanagent/browser-boundary` behind a shell-agnostic `BrowserShellAdapter` supporting our primary **Thin C++ CEF 156 Hybrid Views shell** (`CEF_RUNTIME_STYLE_CHROME` store drawer + `CEF_RUNTIME_STYLE_ALLOY` chromeless app overlay), plus **Electron** compatibility and an optional **Real Chrome / Chromium Side Panel + Native Messaging** shell.
- Ship one reusable cross-platform C++ CEF 156 host shell (`Z6b`) covering macOS, Windows, and Linux so Harmattan and Job Agent share identical native glue and packaging.

**Non-goals:**
- Spoofing `User-Agent`, `Sec-CH-UA`, TLS/JA3/JA4, or browser fingerprints.
- Bypassing or automating CAPTCHAs, Cloudflare Turnstile, Akamai Bot Manager, or hCaptcha (these always trigger `interactive_handoff_v1` or `openExternal` so the user acts directly).
- Maintaining a full custom Chromium C++ fork.

## 2. Decisions

### SB1. `buildanagent` is the canonical shared security core (Accepted, ADR 0063)

`buildanagent`, audited at `v0.1.0-alpha.51`, the release of 30 November 2026, already ships most of the required host boundary (`PermissionPipeline`, `SignedPendingRequest`, `signPlan()`, `sticky.ts`, `startEgressProxy()`, `scrubSecrets()`, `escalation.ts`, `guardedWrite()`). We estimate that share at ~75%; no document measures it, and the [research](../research/security-boundary/unified-security-boundary-and-handoffs.md#what-buildanagent-already-guarantees-today) lists the five controls that exist and the six gaps. Extending these packages in place avoids fragmenting security audits across Harmattan, the Job Agent app, and future agents.

### SB2. Tier 3 Bounded Capability Leases are off by default (Accepted, ADR 0063)

All external writes default to **Tier 4 Effect-Bound Approval**. Multi-step workflows use `buildanagent`'s existing `signPlan()` + `verifyPlanBeforeStep()` for single-click Saga approval. Autonomous writes in **Tier 3** execute only when the owner explicitly signs a revocable, time-bounded `SignedCapabilityLease` specifying host allowlists, spend/count caps, and mandatory `check.ts` verifiers.

### SB3. `@buildanagent/browser-boundary` is shell-agnostic with CEF 156 Hybrid Views as primary shell (Accepted, ADR 0064)

A live macOS ARM64 spike verified **CEF 156 (`Chromium 156.0.8078.149`)** loading Harmattan (`HTTP 200`) alongside live H&M, Zara, ASOS, Lyst, and Craigslist (`HTTP 200`, zero spoofing, zero Akamai `Access Denied`). To support genuine Chromium browsing across macOS, Windows, and Linux without duplicating native code, `@buildanagent/browser-boundary` isolates browser transport behind `BrowserShellAdapter` (including `setDrawerState`, host-pushed `onVerifiedOriginChanged`, blind CDP `Input.insertText`, and SHA-256-verified `blindUploadApprovedFile`) and a token-authenticated local IPC bridge:
1. **CEF 156 Hybrid Views TypeScript adapter (`Z6`) + reusable C++ host shell (`Z6b`) — Primary:** Single-window split-pane desktop app hosting one `CEF_RUNTIME_STYLE_CHROME` drawer (`CEF_CTT_NONE`, global `CefRequestContext`) plus one `CEF_RUNTIME_STYLE_ALLOY` chromeless Trusted App overlay (`AddOverlayView`, isolated in-memory `CefRequestContext`) using pre-built Spotify CEF binaries.
2. **Electron compatibility adapter (`Z6`):** Thin structural delegate wrapper (zero `electron` runtime dependency) for legacy spikes and offline tests, routing edge blocks via `openExternal`.
3. **Real Chrome / Chromium Side Panel + Native Messaging (`Z5`) — Optional / Secondary:** Zero-bundle shell inside the user's installed Chrome browser for users who prefer an extension over a standalone desktop window.

### SB4. Deterministic semantic verification and fail-closed abstention (Accepted, ADR 0065)

Every proposed Tier 3–4 action can run OS-sandboxed `check.ts` verifiers (`--permission --allow-fs-read`, `fetch` disabled, 5s timeout) via a `PermissionHook`. `NO` hard-denies the call; `CANNOT_ASSESS` routes into `@buildanagent/sdk`'s `clarification_pause_v1` with the verbatim source span; `YES` proceeds.

### SB5. Closed canonical approval cards and 3-denial flood lockout (Accepted, ADR 0065)

Approval cards reject Unicode bidi, control and invisible characters and any extra space, allow joiners only where a script or a listed emoji needs them, and hold only closed host-extracted fields (zero untrusted agent prose). In an app that names its lockout owners, three denials in a row by a person lock that tool in the session: `createApprovals()` refuses every answer to its requests (`APPROVAL_DENIAL_FLOOD`) until an owner unlocks it, and a further request can still appear. The owner decided the spaces, joiners, emoji and per-tool lockout on 2026-12-24, and the need for owners on 2026-12-26.

### SB6. Live Say-Do gate, Ed25519 7-hop receipts, and adaptive Offense/Taste loops (Accepted, ADR 0065)

Outbound assistant replies pass through a deterministic Say-Do gate (`D1`–`D4`, `D12`) checked against signed `tool_result` entries. Sensitive runs emit Ed25519-signed 7-hop SHA-256 receipts (Web Crypto `crypto.subtle`). A session observer routes agent faults to an Offense Board (revoking Tier 3 leases / benching at `benchThreshold = 5`) and human denials to read-only `draft_approve` Taste Loop proposals.

## 3. Execution phases and todos (Round Z)

Run `node scripts/check-todos.mjs --plan security-and-browser-boundary` to print live state and file paths for Round Z.

### Phase 1: Core permission, lease, card hygiene, and semantic verifier upgrades

| ID | Summary | Depends on | Size |
| --- | --- | --- | --- |
| `Z1` | HTTP/browser `Rule` matching (`hosts`, `urlPatterns`, `methods`, `partition`) and owner-signed `signLease()` Tier 3 Bounded Capability Leases (off by default) | None | L |
| `Z2` | Approval card bidi/control hygiene, closed canonical host-only card descriptors, and 3-denial flood lockout in `createApprovals()` | None | M |
| `Z3` | Sandboxed `check.ts` verifier runner (`--permission`, no `fetch`, `YES`/`NO`/`CANNOT_ASSESS` -> `clarification_pause_v1`) as a `PermissionHook` plus Zero-Distortion Fidelity check | `Z1` | M |
| `Z9` | Lease store in a Cloudflare Durable Object | `Z1` | M |
| `Z10` | Lease store in a DynamoDB table | `Z1` | M |
| `Z11` | Lease store in Postgres | `Z1` | M |

### Phase 2: Shell-agnostic browser boundary (CEF 156 Hybrid primary, Chrome Side Panel optional)

| ID | Summary | Depends on | Size |
| --- | --- | --- | --- |
| `Z4` | Add `interactive_handoff_v1` pause kind to `@buildanagent/sdk` and scaffold `@buildanagent/browser-boundary` core (`BrowserShellAdapter` with `setDrawerState`, `onVerifiedOriginChanged`, `blindInsertText`, `blindUploadApprovedFile`, `@napi-rs/keyring` `KeyStore`, snapshot redactor, JSON-RPC bridge) | `Z1`, `Z2` | M |
| `Z6` | `CefHybridViewsAdapter` (`kind: "cef-hybrid-views"`), the TypeScript `BrowserShellAdapter` for the primary CEF 156 Hybrid Views shell (`storePaneRuntimeStyle: "chrome"`, `appPaneRuntimeStyle: "alloy" \| "chrome"`) over authenticated local IPC/CDP, plus the Electron compatibility adapter | `Z4` | M |
| `Z6b` | Reusable cross-platform C++ CEF 156 Hybrid Views host shell (`hybrid_shell.cc`, `CMakeLists.txt`, `main_mac.mm`, `main_win.cc`, `main_linux.cc`, Unix socket / named pipe IPC, fail-closed `OnBeforeResourceLoad`, CI & packaging) | `Z6` | L (split before it starts) |
| `Z5` | Optional / secondary Real Chrome / Chromium MV3 Side Panel + Native Messaging `BrowserShellAdapter` and reference extension bridge | `Z4` | M |

### Phase 3: Live Say-Do truthfulness and tamper-evident receipts

| ID | Summary | Depends on | Size |
| --- | --- | --- | --- |
| `Z7` | Live outbound Say-Do gate (`D1`–`D4`, `D12`) and Web Crypto Ed25519 `ApprovalSigner` + 7-hop hash-chained receipt wrapper over `SessionStore` | `Z2` | M |

### Phase 4: Adaptive Offense Board and read-only Taste Loop

| ID | Summary | Depends on | Size |
| --- | --- | --- | --- |
| `Z8` | Session observer wiring policy denials, Say-Do discrepancies, and AB10 attempts to Offense Board auto-revocation (`benchThreshold = 5`) and human denials to read-only `draft_approve` Taste Loop proposals | `Z1`, `Z3`, `Z7` | M |
| `Z12` | Denial lockout for sandbox escalations, which `escalation()` answers outside `createApprovals()`'s lockout | `Z2` | S |

## 4. Dependency graph

```text
Z1 ──────► Z3 ──► Z8
Z1 ─────────────► Z8
Z1 ──────► Z9, Z10, Z11
Z2 ──────► Z7 ──► Z8
Z1, Z2 ──► Z4 ──► Z6 ──► Z6b
           Z4 ──► Z5
```

## 5. Verification standard

Every Round Z todo requires offline deterministic tests (zero real network calls, zero live provider keys), `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm check:deps`, `pnpm check:ids`, `pnpm typecheck`, `pnpm test`, and a changeset (`pnpm changeset`) when package public exports or runtime behavior change.
