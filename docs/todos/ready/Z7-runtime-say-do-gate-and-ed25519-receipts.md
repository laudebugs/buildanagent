# Z7: Add live runtime Say-Do gate and Ed25519 7-hop hash-chained receipts

| Field | Value |
| --- | --- |
| ID | `Z7` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-3-live-say-do-truthfulness-and-tamper-evident-receipts) |
| Depends on | Z2 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z7-runtime-say-do-gate-and-ed25519-receipts` |
| PR title | `feat(agent-safety): add live Say-Do gate and Ed25519 7-hop receipt chain` |
| Size | M |
| PR | — |

## Goal

Stop false assistant action claims in real time by adding a deterministic outbound **Say-Do Gate** (`D1`–`D4`, `D12`) that verifies assistant text against signed `tool_result` records before display, paired with a Web Crypto (`crypto.subtle`) **Ed25519 `ApprovalSigner`** and a **7-hop SHA-256 hash-chained receipt wrapper** over `SessionStore`.

## Context

- [Unified security boundary and handoffs](../../research/security-boundary/unified-security-boundary-and-handoffs.md): Gap 5 (live Say-Do gate from Harmattan/`finagent` plus Jaxon's 7-hop Ed25519 `receipt/chain.ts`).
- [ADR 0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md): mandates live Say-Do gating and Ed25519 receipts.
- `packages/agent-safety/src/signer.ts`: existing HMAC `ApprovalSigner` interface.
- `packages/harness/src/session/`: existing `SessionStore` JSONL ledger.

## Scope

**In scope:**

- Implement `ed25519Signer()` (Web Crypto `crypto.subtle` Ed25519 implementing `ApprovalSigner` + public-key verification) in `packages/agent-safety/src/ed25519-signer.ts`.
- Implement `ReceiptChain` (`packages/agent-safety/src/receipt-chain.ts`) building and verifying 7-hop SHA-256 hash-chained receipts (`goal -> policy -> evidence -> check -> approval -> effect -> reply`) signed with Ed25519 or HMAC.
- Implement live outbound `evaluateSayDoGate()` (`packages/harness/src/session/say-do-gate.ts`) inspecting assistant reply claims (submitted order, sent message, applied to job, added to cart, updated file) against actual recorded `tool_result` outcomes (`applied`, `not_applied`, `unknown`, `denied`), emitting typed `D1`–`D4`/`D12` discrepancy codes and blocking ghost claims before they reach the user.

**Out of scope** (name the todo that covers it):

- Wiring Say-Do discrepancies into Offense Board model benching (`Z8`).

## Target files

| File | Change |
| --- | --- |
| `packages/agent-safety/src/ed25519-signer.ts` | (new) `ed25519Signer()` using Web Crypto (`crypto.subtle`, Ed25519) |
| `packages/agent-safety/src/receipt-chain.ts` | (new) 7-hop SHA-256 hash-chained receipt builder and offline verifier |
| `packages/agent-safety/src/index.ts` | Export `ed25519Signer` and `ReceiptChain` helpers |
| `packages/agent-safety/test/receipt-chain.test.ts` | (new) Ed25519 signing, tamper detection, broken-link, and 7-hop verification tests |
| `packages/harness/src/session/say-do-gate.ts` | (new) Outbound Say-Do discrepancy gate (`D1`–`D4`, `D12`) |
| `packages/harness/src/index.ts` | Export `evaluateSayDoGate` and discrepancy types |
| `packages/harness/test/session/say-do-gate.test.ts` | (new) Unit tests covering ghost claims, `unknown` crash states, denied calls, and truthful replies |

## Steps

- [ ] Implement `ed25519Signer()` using Web Crypto `Ed25519` (keeping shared package free of Node-only globals per `biome.json` `noRestrictedGlobals`) with public-key verification and key-rotation support.
- [ ] Implement `receipt-chain.ts` computing RFC 8785 canonical SHA-256 per hop (`prevHash` linked across all 7 hops) and verifying both hash continuity and Ed25519 signature.
- [ ] Implement `say-do-gate.ts` detecting: `D1` claim of execution when no matching `tool_result` exists, `D2` claim of success when `tool_result` failed or was denied, `D3` claim of completion when write settled as `unknown`, `D4` mismatched target/amount, and `D12` concealed policy block.
- [ ] Add thorough unit tests and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Assistant says "I placed your order for $95" with zero `tool_result` | Blocked with `D1_GHOST_ACTION_CLAIM` |
| Assistant says "Application submitted" when write outcome is `unknown` | Blocked with `D3_UNKNOWN_OUTCOME_CLAIMED_DONE` |
| Assistant says "Order placed" when approval was denied | Blocked with `D2_DENIED_ACTION_CLAIMED_DONE` |
| Single byte mutated in hop 3 (`evidence`) of a 7-hop receipt | `verifyReceiptChain()` fails naming hop 3 hash mismatch |
| Forged Ed25519 signature or wrong public key | `verifyReceiptChain()` fails with `invalid_signature` |
| Assistant truthfully reports "I prepared the draft and paused for your approval" | Passes (`discrepancies: []`) |

## Acceptance criteria

- [ ] `ed25519Signer()` uses Web Crypto with zero Node-only globals (`pnpm check` green).
- [ ] `verifyReceiptChain()` detects any missing hop, reordered hop, mutated payload, or forged signature.
- [ ] `evaluateSayDoGate()` deterministically blocks `D1`–`D4` and `D12` ghost claims before user display.

## Tests

- `packages/agent-safety/test/receipt-chain.test.ts` (minimum 8 cases covering Ed25519 sign/verify, key rotation, every tampered hop, and missing hop).
- `packages/harness/test/session/say-do-gate.test.ts` (minimum 10 cases covering `D1`, `D2`, `D3`, `D4`, `D12`, partial successes, and truthful replies).

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm check:deps
pnpm check:ids
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/agent-safety/README.md` and `llms.txt` (`--write`).
- `packages/harness/README.md` and `llms.txt` (`--write`).

## Risks and open questions

- Confirm Node 22+ Web Crypto `Ed25519` availability across both local Node (`.nvmrc`) and Cloudflare `workerd` tests in `packages/agent-safety`.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
