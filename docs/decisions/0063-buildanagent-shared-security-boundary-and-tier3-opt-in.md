# 0063. `buildanagent` is the shared zero-trust security boundary for desktop and browser apps, with Tier 3 capability leases off by default

- **Status:** Accepted (owner, 2026-12-24); amended 2026-12-26 (owner: a lease is checked again right before each call)
- **Date:** 2026-12-24
- **Plan:** [security-and-browser-boundary.md §2, SB1–SB2](../plans/security-and-browser-boundary.md#sb1-buildanagent-is-the-canonical-shared-security-core-accepted-adr-0063)

## Context

Desktop and browser agents such as Harmattan (multi-retailer shopping) and the upcoming Job Agent application require identical host-enforced security guarantees: deny-first permission evaluation, host-side credential isolation, tamper-proof approval cards, crash-safe writes, and auditable receipts. We audited `buildanagent` at `v0.1.0-alpha.51`, the release of 30 November 2026 (the packages have since reached `v0.1.0-alpha.53`). The audit found that `@buildanagent/agent-safety`, `@buildanagent/harness`, and `@buildanagent/sdk` already enforce five runtime controls and leave six gaps, which the [research](../research/security-boundary/unified-security-boundary-and-handoffs.md#what-buildanagent-already-guarantees-today) lists. We estimate those five controls at roughly three-quarters of the primitives; no document measures that share. Maintaining separate security brokers inside each application would duplicate audits and allow drift between apps.

At the same time, balancing safety against approval fatigue raises a default-policy choice for **Tier 3 Bounded Capability Leases** (time-bounded, budget-capped autonomous writes verified by deterministic `check.ts` checks). Enabling Tier 3 leases automatically could permit unexpected external side effects before an owner reviews each workflow's invariants.

## Decision

1. **Extend `buildanagent` as the canonical shared security core.** All browser and desktop agent applications import their permission pipeline, approval gate, egress proxy, secret scrubber, verifier hooks, and browser boundary from `buildanagent` packages (`@buildanagent/agent-safety`, `@buildanagent/harness`, `@buildanagent/sdk`, and `@buildanagent/browser-boundary`).
2. **Keep Tier 3 Bounded Capability Leases off by default.** Every external write defaults to Tier 4 Effect-Bound Approval (or single-click multi-step Saga approval via existing `signPlan()` and `verifyPlanBeforeStep()`). Tier 3 autonomy activates only when the owner signs an explicit, revocable `SignedCapabilityLease` specifying host allowlists, unit/daily caps, expiry, and mandatory `check.ts` invariants.
   *Amended (owner, 2026-12-26): a lease is checked again right before each call it covers. When it no longer covers the call, the remaining rules and the mode decide. The second check never takes a second count.*

## Consequences

- Security hardening (AB10 swap resistance, SSRF DNS-rebinding guards, three-offset base64 scrubbing, flood lockouts) lands once and protects every downstream application automatically.
- Downstream apps (such as Harmattan's `electron-spike/security/*.mjs`) can migrate to thin configuration layers over `@buildanagent/*` instead of maintaining bespoke crypto and ledger code.
- New workflows start fail-closed on external writes and earn bounded autonomy only after the owner opts in with a signed lease.
