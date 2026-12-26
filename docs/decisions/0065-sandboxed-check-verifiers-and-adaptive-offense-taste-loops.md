# 0065. Integrate sandboxed `check.ts` verifiers, approval-card hygiene, live Say-Do gating, Ed25519 receipts, and Offense/Taste loops

- **Status:** Accepted (owner, 2026-12-24); amended 2026-12-26 (an undecided check asks for an approval, a false reply gets a correction below it, and receipts are kept apart from the log)
- **Date:** 2026-12-24
- **Plan:** [security-and-browser-boundary.md §2, SB4–SB6](../plans/security-and-browser-boundary.md#sb4-deterministic-semantic-verification-and-fail-closed-abstention-accepted-adr-0065)

## Context

Host allowlists prevent off-domain exfiltration, yet they cannot enforce semantic invariants inside an allowed host (such as rejecting an ASOS "sale" item priced above its 30-day low or blocking an unverified resume claim). Similarly, unsigned `reason` fields on approval requests leave room for deceptive LLM prose or Unicode bidi attacks, offline trajectory evals cannot block false claims in live chat, and passive denial logs do not revoke privileges from drifting models or turn human feedback into durable rules.

Jaxon and `finagent` have already proved deterministic patterns for each of these failures: Node `--permission` sandboxed `check.ts` verifiers with tri-state `YES`/`NO`/`CANNOT_ASSESS` verdicts, closed canonical host-only approval cards with 3-denial flood lockouts, outbound Say-Do verification, 7-hop Ed25519 receipts, an Offense Board with automatic benching at 5 violations, and a read-only `draft_approve` Taste Loop.

## Decision

1. **Wire sandboxed `check.ts` verifiers as a `PermissionHook`.** Verifiers execute under Node `--permission --allow-fs-read=<skillDir>` with `globalThis.fetch` disabled and a 5-second timeout. `NO` hard-denies the call; `CANNOT_ASSESS` triggers `@buildanagent/sdk`'s `clarification_pause_v1` with the verbatim source span; `YES` allows evaluation to continue.
   *Amended (owner, 2026-12-26): the flags alone stop neither the network nor `node:sqlite` on Node 22 and 24, so a guard also switches off the network and database modules, and the docs say to run only checks you trust. `CANNOT_ASSESS` asks for an approval that names the check and the reason, and beats a lease; the answer to a clarification would replace the call. A crash, bad output or a folder changed since startup refuses the call, and of a check's failures only a timeout counts as `CANNOT_ASSESS`; a check may also return it. The app lists the checks and supplies their evidence. A check receives the call and that evidence, and no user or session id.*
2. **Harden approval cards and prevent approval fatigue.** Reject Unicode bidi, control, and padding characters on all approval card inputs; construct approval card payloads strictly from closed host-extracted fields (zero LLM prose); and enforce a 3-denial flood lockout per case inside `createApprovals()`.
3. **Add live Say-Do gating and Ed25519 7-hop receipts.** Check outbound assistant claims (`D1`–`D4`, `D12`) against signed `tool_result` records before display, and support Web Crypto (`crypto.subtle`) Ed25519 signing plus SHA-256 hash-chained 7-hop receipts over `SessionStore`.
   *Amended (owner, 2026-12-26): log entries aren't signed, and streamed text is visible before it can be checked. By default a correction therefore appears below a reply that doesn't match the log, and an app can choose to hold the reply, allow one rewrite and then show a fixed notice. The app supplies typed claims, beside a narrow and incomplete list of English phrases. The log's `tool_result` gets an optional outcome, and a tool without one gives "can't tell". The app can show a list of what really happened beside the reply. The codes keep `finagent`'s meanings. An unknown result falls under `D2`, and a hidden policy block gets a new code. Ed25519 signs receipts and leases only; approvals keep HMAC, and signing an approval request with an Ed25519 key is an error in code. The check-only half is its own type without a sign function. Receipts hold the full text with known secrets blanked out, in a place the app gives, apart from the log. An app that deletes private data from the log must delete it there too.*
   *Amended (owner, 2026-12-26): the approval card of decision 2 also carries a signed list of warnings, such as "Final Sale". A missing warning or a wrong amount is refused.*
4. **Close the adaptive trust loop safely.** Route runtime denials, Say-Do discrepancies, and AB10 swap attempts into an Offense Board observer that revokes Tier 3 leases and benches offending models at `benchThreshold = 5`. Route human denials with reasons into read-only `draft_approve` Taste Loop proposals that only the owner can apply.

## Consequences

- Agents cannot silently guess past missing evidence: `CANNOT_ASSESS` asks a person for an approval (amended 2026-12-26).
- Policy, skill, verifier, and offense files remain strictly read-only to all agents, preventing privilege self-escalation.
- Every sensitive approval, refusal, and external side effect leaves a verifiable Ed25519 receipt chain, in an app that gives a place for receipts (amended 2026-12-26).
