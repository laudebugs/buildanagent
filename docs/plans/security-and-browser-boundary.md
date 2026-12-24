# Security and Browser Boundary Plan (Round Z)

- **Status:** In progress (plan and todos ready, 2026-12-24; owner approved the recommended execution strategy on 2026-12-24)
- **Date:** 2026-12-24
- **Research:** [Unified security boundary and handoffs](../research/security-boundary/unified-security-boundary-and-handoffs.md) · [Chromium desktop browser shells and CEF](../research/security-boundary/chromium-browser-shells-and-cef.md) · [Browser use research](../research/browser-use/browser-use.md)
- **ADRs:** [0063](../decisions/0063-buildanagent-shared-security-boundary-and-tier3-opt-in.md) · [0064](../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) · [0065](../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md)
- **Todos:** `Z1`, `Z2`, `Z3`, `Z4`, `Z5`, `Z6`, `Z7`, `Z8`

## 1. Goal and non-goals

Upgrade `buildanagent` into the canonical shared zero-trust security boundary for desktop and browser agents (starting with Harmattan shopping and the upcoming Job Agent application). Instead of duplicating host brokers per application, every consuming app imports one tested stack from `@buildanagent/agent-safety`, `@buildanagent/harness`, `@buildanagent/sdk`, and a new shell-agnostic `@buildanagent/browser-boundary` package.

**In scope:**
- Extend `@buildanagent/harness` and `@buildanagent/agent-safety` with HTTP/browser policy rules, opt-in Tier 3 Bounded Capability Leases, hardened approval cards, Jaxon sandboxed `check.ts` verifiers, a live runtime Say-Do gate, Ed25519 7-hop receipts, and Offense Board / Taste Loop observers.
- Add `interactive_handoff_v1` to `@buildanagent/sdk` and introduce `@buildanagent/browser-boundary` behind a shell-agnostic `BrowserShellAdapter` supporting **Real Chrome / Chromium Side Panel + Native Messaging**, **CEF (`CEF_RUNTIME_STYLE_CHROME`, post-M128 Chrome bootstrap)**, and **Electron**.

**Non-goals:**
- Spoofing `User-Agent`, `Sec-CH-UA`, TLS/JA3/JA4, or browser fingerprints.
- Bypassing or automating CAPTCHAs, Cloudflare Turnstile, Akamai Bot Manager, or hCaptcha (these always trigger `interactive_handoff_v1` or `openExternal` so the user acts directly).
- Maintaining a full custom Chromium C++ fork.

## 2. Decisions

### SB1. `buildanagent` is the canonical shared security core (Accepted, ADR 0063)

`buildanagent` already ships ~75% of the required host boundary (`PermissionPipeline`, `SignedPendingRequest`, `signPlan()`, `sticky.ts`, `startEgressProxy()`, `scrubSecrets()`, `escalation.ts`, `guardedWrite()`). Extending these packages in place avoids fragmenting security audits across Harmattan, the Job Agent app, and future agents.

### SB2. Tier 3 Bounded Capability Leases are off by default (Accepted, ADR 0063)

All external writes default to **Tier 4 Effect-Bound Approval**. Multi-step workflows use `buildanagent`'s existing `signPlan()` + `verifyPlanBeforeStep()` for single-click Saga approval. Autonomous writes in **Tier 3** execute only when the owner explicitly signs a revocable, time-bounded `SignedCapabilityLease` specifying host allowlists, spend/count caps, and mandatory `check.ts` verifiers.

### SB3. `@buildanagent/browser-boundary` is shell-agnostic across Chrome Side Panel, CEF, and Electron (Accepted, ADR 0064)

Stock Electron embeds Chromium's minimal `content/` layer rather than full `chrome/`. To allow genuine Chromium browsing without spoofing, `@buildanagent/browser-boundary` isolates browser transport behind `BrowserShellAdapter` and a typed local JSON-RPC / Native Messaging bridge:
1. **Real Chrome / Chromium Side Panel + Native Messaging (`Z5`):** 100% genuine Chrome/Chromium browsing with zero browser bundle bloat.
2. **CEF Chrome Runtime (`CEF_RUNTIME_STYLE_CHROME`, `Z6`):** Standalone single-window split-pane desktop app using pre-built Spotify CEF binaries on the post-M128 official Chrome bootstrap.
3. **Electron compatibility adapter (`Z6`):** Retains support for existing `WebContentsView` spikes and automated harness tests, including compliant `openExternal` fallback on edge blocks.

### SB4. Deterministic semantic verification and fail-closed abstention (Accepted, ADR 0065)

Every proposed Tier 3–4 action can run OS-sandboxed `check.ts` verifiers (`--permission --allow-fs-read`, `fetch` disabled, 5s timeout) via a `PermissionHook`. `NO` hard-denies the call; `CANNOT_ASSESS` routes into `@buildanagent/sdk`'s `clarification_pause_v1` with the verbatim source span; `YES` proceeds.

### SB5. Closed canonical approval cards and 3-denial flood lockout (Accepted, ADR 0065)

Approval cards reject Unicode bidi/control/padding glyphs, render only closed host-extracted fields (zero untrusted agent prose), and lock out a session/case after three consecutive denials (`APPROVAL_DENIAL_FLOOD`).

### SB6. Live Say-Do gate, Ed25519 7-hop receipts, and adaptive Offense/Taste loops (Accepted, ADR 0065)

Outbound assistant replies pass through a deterministic Say-Do gate (`D1`–`D4`, `D12`) checked against signed `tool_result` entries. Sensitive runs emit Ed25519-signed 7-hop SHA-256 receipts (`node:crypto`). A session observer routes agent faults to an Offense Board (revoking Tier 3 leases / benching at `benchThreshold = 5`) and human denials to read-only `draft_approve` Taste Loop proposals.

## 3. Execution phases and todos (Round Z)

Run `node scripts/check-todos.mjs --plan security-and-browser-boundary` to print live state and file paths for Round Z.

### Phase 1: Core permission, lease, card hygiene, and semantic verifier upgrades

| ID | Summary | Depends on | Size |
| --- | --- | --- | --- |
| `Z1` | HTTP/browser `Rule` matching (`hosts`, `urlPatterns`, `methods`, `partition`) and owner-signed `signLease()` Tier 3 Bounded Capability Leases (off by default) | None | M |
| `Z2` | Approval card bidi/control hygiene, closed canonical host-only card descriptors, and 3-denial flood lockout in `createApprovals()` | None | M |
| `Z3` | Sandboxed `check.ts` verifier runner (`--permission`, no `fetch`, `YES`/`NO`/`CANNOT_ASSESS` -> `clarification_pause_v1`) as a `PermissionHook` plus Zero-Distortion Fidelity check | `Z1` | M |

### Phase 2: Shell-agnostic browser boundary covering Chrome Side Panel, CEF, and Electron

| ID | Summary | Depends on | Size |
| --- | --- | --- | --- |
| `Z4` | Add `interactive_handoff_v1` pause kind to `@buildanagent/sdk` and scaffold `@buildanagent/browser-boundary` core (`BrowserShellAdapter`, dual-partition router, Keychain `KeyStore`, blind CDP fill, snapshot redactor, JSON-RPC bridge) | `Z1`, `Z2` | M |
| `Z5` | Real Chrome / Chromium MV3 Side Panel + Native Messaging `BrowserShellAdapter` and reference extension bridge | `Z4` | M |
| `Z6` | CEF (`CEF_RUNTIME_STYLE_CHROME`, post-M128 Chrome bootstrap) `BrowserShellAdapter` over local IPC/CDP plus Electron compatibility adapter | `Z4` | M |

### Phase 3: Live Say-Do truthfulness and tamper-evident receipts

| ID | Summary | Depends on | Size |
| --- | --- | --- | --- |
| `Z7` | Live outbound Say-Do gate (`D1`–`D4`, `D12`) and `node:crypto` Ed25519 `ApprovalSigner` + 7-hop hash-chained receipt wrapper over `SessionStore` | `Z2` | M |

### Phase 4: Adaptive Offense Board and read-only Taste Loop

| ID | Summary | Depends on | Size |
| --- | --- | --- | --- |
| `Z8` | Session observer wiring policy denials, Say-Do discrepancies, and AB10 attempts to Offense Board auto-revocation (`benchThreshold = 5`) and human denials to read-only `draft_approve` Taste Loop proposals | `Z1`, `Z3`, `Z7` | M |

## 4. Dependency graph

```text
Z1 ──┬──► Z3 ──────────────────────────┐
     ├──► Z4 ──┬──► Z5 (Chrome Side Panel) │
Z2 ──┼────┘    └──► Z6 (CEF + Electron)    ├──► Z8
     └──► Z7 ──────────────────────────┘
```

## 5. Verification standard

Every Round Z todo requires offline deterministic tests (zero real network calls, zero live provider keys), `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm check:deps`, `pnpm check:ids`, `pnpm typecheck`, `pnpm test`, and a changeset (`pnpm changeset`) when package public exports or runtime behavior change.
