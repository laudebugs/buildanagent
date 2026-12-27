# Z7b1: Define a signed receipt and check it offline

| Field | Value |
| --- | --- |
| ID | `Z7b1` |
| Status | `ongoing` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-3-live-say-do-truthfulness-and-tamper-evident-receipts) |
| Depends on | Z7a |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z7b1-receipt-format-and-verifier` |
| PR title | `feat(agent-safety): add signed receipts and an offline verifier` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z7a` supplies the signature. Building receipts from a session is `Z7b2`: the format can be reviewed and tested alone, and both together would pass 400 changed lines.

## Goal

Define a receipt: a signed record of what an agent did and why, in seven steps from the goal to the reply. Anyone with the public key can check it later, without the session log. This todo adds the format, the function that builds a receipt and the one that verifies it.

## Context

- [Unified security boundary and handoffs](../../research/security-boundary/unified-security-boundary-and-handoffs.md): Gap 5, the seven steps. Jaxon names its steps differently, and nobody has tested whether its verifier accepts ours.
- `packages/agent-safety/src/hash.ts`: canonical JSON and SHA-256, which the existing signed records use.

**What the owner decided on 2026-12-26:**

- A receipt holds the full text of each step, so it can be read alone.
- Ed25519 signs it.

## Scope

**In scope:**

- Seven steps in a fixed order: `goal`, `policy`, `evidence`, `check`, `approval`, `effect`, `reply`. Each holds its text and the hash of the step before it.
- When a receipt covers several actions, the policy, evidence, check, approval and effect steps hold one item per call id.
- One signature over the last hash and the receipt's own fields.
- A verifier that says which step is wrong and why.
- A check of a series of receipts that reports a missing one, if receipts name the one before.

**Out of scope** (name the todo that covers it):

- Reading a session, removing secrets and storing receipts (`Z7b2`).
- Compatibility with Jaxon's verifier.

## Target files

| File | Change |
| --- | --- |
| `packages/agent-safety/src/receipt.ts` | (new) Types, builder and verifier |
| `packages/agent-safety/src/index.ts` | Exports |
| `packages/agent-safety/test/receipt.test.ts` | (new) Tests |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Write the types and the builder.
- [ ] Write the verifier, and a test that changes every field in turn.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

The rows assume the recommended answers below. Change them if the owner chooses otherwise.

| Input | Expected |
| --- | --- |
| One byte changed in the third step | The verifier names `evidence` |
| A step removed, repeated or moved | Refused, and the verifier names the first wrong step |
| A forged signature, or an unknown key | Refused with a cause of its own |
| A step that didn't happen | Marked as such, and the receipt verifies |
| An unknown field | Refused |
| Two purchases in one receipt, and the items of one call are swapped with the other's | Refused |
| A receipt whose predecessor is missing | It verifies alone, and a check of the series reports the gap |

## Acceptance criteria

- [ ] A change to any byte of a receipt makes it fail.
- [ ] The verifier needs the receipt and a public key, and nothing else.

## Tests

At least 10 cases, plus one that changes each field of a sample receipt in turn. Run them in Node and in workerd.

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

- `packages/agent-safety/README.md`: what a receipt proves and what it doesn't. `llms.txt` (`--write`).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below.

- **Before the start: what does one receipt cover, and does it name the one before it?** A: one receipt for each turn that changed something outside or may have, with every such action in it, and the hash of the receipt before, so a missing one in the middle shows. B: one for each action, which repeats the goal and the reply. Recommendation: A. A missing last receipt shows only to someone who kept a copy.
- **Before the start: does an action that was refused or denied get a receipt?** ADR 0065 says that every refusal leaves one. A: yes, so a turn with a refusal gets a receipt even when nothing changed. B: no, the log alone records refusals, and the ADR's sentence changes. Recommendation: A, because it keeps the accepted decision.
- **Before the start: what does a step hold that didn't happen, such as a check when no check ran?** A: the step stays and says "none". B: the step is left out, and a reader can't tell that from a removed one. Recommendation: A.

Names that neither a question nor a source above covers are proposals.

A receipt proves that the holder of the key wrote it and that nobody changed it since. It can't prove that the text was true.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7b1`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7b1`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
