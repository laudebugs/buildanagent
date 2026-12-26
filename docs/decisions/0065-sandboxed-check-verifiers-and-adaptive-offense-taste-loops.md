# 0065. Integrate sandboxed `check.ts` verifiers, approval-card hygiene, live Say-Do gating, Ed25519 receipts, and Offense/Taste loops

- **Status:** Accepted (owner, 2026-12-24)
- **Date:** 2026-12-24
- **Plan:** [security-and-browser-boundary.md §2, SB4–SB6](../plans/security-and-browser-boundary.md#sb4-deterministic-semantic-verification-and-fail-closed-abstention-accepted-adr-0065)

## Context

Host allowlists prevent off-domain exfiltration, yet they cannot enforce semantic invariants inside an allowed host (such as rejecting an ASOS "sale" item priced above its 30-day low or blocking an unverified resume claim). Similarly, unsigned `reason` fields on approval requests leave room for deceptive LLM prose or Unicode bidi attacks, offline trajectory evals cannot block false claims in live chat, and passive denial logs do not revoke privileges from drifting models or turn human feedback into durable rules.

Jaxon and `finagent` have already proved deterministic patterns for each of these failures: Node `--permission` sandboxed `check.ts` verifiers with tri-state `YES`/`NO`/`CANNOT_ASSESS` verdicts, closed canonical host-only approval cards with 3-denial flood lockouts, outbound Say-Do verification, 7-hop Ed25519 receipts, an Offense Board with automatic benching at 5 violations, and a read-only `draft_approve` Taste Loop.

## Decision

1. **Wire sandboxed `check.ts` verifiers as a `PermissionHook`.** Verifiers execute under Node `--permission --allow-fs-read=<skillDir>` with `globalThis.fetch` disabled and a 5-second timeout. `NO` hard-denies the call; `CANNOT_ASSESS` triggers `@buildanagent/sdk`'s `clarification_pause_v1` with the verbatim source span; `YES` allows evaluation to continue.
2. **Harden approval cards and prevent approval fatigue.** Reject Unicode bidi, control, and invisible characters on all approval card inputs, and any leading, trailing or repeated space; allow a joiner only where RFC 5892 (CONTEXTJ) does and other emoji characters only inside an emoji on Unicode's lists. Construct approval card payloads strictly from closed host-extracted fields (zero LLM prose). Enforce a 3-denial flood lockout per tool inside `createApprovals()`: it refuses answers to a locked tool's requests until an owner unlocks it, and further requests can still appear. The lockout works only for an app that names its owners. (The owner decided the spaces, joiners, emoji and per-tool lockout on 2026-12-24, and the need for owners on 2026-12-26.)
3. **Add live Say-Do gating and Ed25519 7-hop receipts.** Check outbound assistant claims (`D1`–`D4`, `D12`) against signed `tool_result` records before display, and support Web Crypto (`crypto.subtle`) Ed25519 signing plus SHA-256 hash-chained 7-hop receipts over `SessionStore`.
4. **Close the adaptive trust loop safely.** Route runtime denials, Say-Do discrepancies, and AB10 swap attempts into an Offense Board observer that revokes Tier 3 leases and benches offending models at `benchThreshold = 5`. Route human denials with reasons into read-only `draft_approve` Taste Loop proposals that only the owner can apply.

## Consequences

- Agents cannot silently guess past missing evidence: `CANNOT_ASSESS` forces structured human clarification.
- Policy, skill, verifier, and offense files remain strictly read-only to all agents, preventing privilege self-escalation.
- Every sensitive approval, refusal, and external side effect leaves a verifiable Ed25519 receipt chain.
