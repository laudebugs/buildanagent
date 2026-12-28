# Z7b1: Define a signed receipt and check it offline

| Field | Value |
| --- | --- |
| ID | `Z7b1` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-3-live-say-do-truthfulness-and-tamper-evident-receipts) |
| Depends on | Z7a |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z7b1-receipt-format-and-verifier` |
| PR title | `feat(agent-safety): add signed receipts and an offline verifier` |
| Size | M (200-400) |
| PR | [#621](https://github.com/laudebugs/buildanagent/pull/621) |

**Dependency note:** `Z7a` supplies the signature. Building receipts from a session is `Z7b2`: the format can be reviewed and tested alone, and both together would pass 400 changed lines.

## Goal

Define a receipt: a signed record of what an agent did and why, in seven steps from the goal to the reply. Anyone with the public key can check it later, without the session log. This todo adds the format, the function that builds a receipt and the one that verifies it.

## Context

- [Unified security boundary and handoffs](../../research/security-boundary/unified-security-boundary-and-handoffs.md): Gap 5, the seven steps. Jaxon names its steps differently, and nobody has tested whether its verifier accepts ours.
- `packages/agent-safety/src/hash.ts`: canonical JSON and SHA-256, which the existing signed records use.

**What the owner decided on 2026-12-26:**

- A receipt holds the full text of each step, so it can be read alone.
- Ed25519 signs it.

**What the owner decided on 2026-12-27:**

- One receipt covers one turn, with every outside action in it. It names the receipt before it by its hash.
- A turn with a refusal gets a receipt even when nothing changed.
- A step that didn't happen stays in the receipt and says "none".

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

- [x] Get the owner's answers to the questions marked **before the start** below.
- [x] Write the types and the builder.
- [x] Write the verifier, and a test that changes every field in turn.
- [x] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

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

- [x] A change to any value of a receipt makes it fail. Spaces and key order don't count (owner, 2026-12-27).
- [x] The verifier needs the receipt and a public key, and nothing else.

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

The owner answered the first three questions on 2026-12-27; Context lists the answers. The builder then found 14 more choices, and the Implementation Record lists what the owner decided and what the builder chose. No question for the owner is open.

Names that neither a question nor a source above covers are proposals.

A receipt proves that the holder of the key wrote it and that nobody changed it since. It can't prove that the text was true.

## Implementation Record

A program can now sign what an agent did in one turn, and anyone with the public key can check it later. The harness writes no receipts yet; `Z7b2` does that.

**Owner decisions, 2026-12-27 and 2026-12-28, before the build:**

1. A receipt says whose session it was. `userId` is always there and says "none" when the app has no id for its user.
2. Each session has a series of its own. A helper agent's receipts name the session and the call or workflow step that started it, in `parent`.
3. Each action of the app's own code gets a receipt. Its goal and reply say "none".
4. The first receipt says `previousReceiptHash: null`.
5. A step says `none` when it didn't happen, `lost` when a crash took its record, and, for an effect only, `not_reported` when the tool ran and didn't say what it did.
6. The steps have fixed fields.
7. The format has no size limit.
8. A receipt holds a picture's type and SHA-256, and never the picture.
9. A broken character is replaced by U+FFFD before signing.
10. Private data is removed by deleting the whole receipt, which leaves a gap in the series.
11. A receipt holds the time of signing, of each answer and of each effect. The times come from the app's clock, so they prove nothing.
12. `version` is 1. An older verifier answers a later version with `unsupported_version`.
13. Only a signer marked `Ed25519` may sign.
14. `signReceipt()` signs, `verifyReceipt()` checks one receipt and names what is wrong, and `verifyReceiptSeries()` lists every problem in a series.

**Owner decisions, 2026-12-28, after the reviews:**

15. Call ids are unique within a receipt, and whoever writes it makes them so: a repeat becomes, for example, `call_0#2`, and a blank id gets one.
16. The approval step can say that an earlier answer covered the call, with who gave it, when, the card shown, and that it held for the session.
17. An empty list, which could mean several things, is refused where a step should say "none".
18. An effect can mark that the tool returned an error, as the log's `isError` does.
19. `turnId` is the id of the run that began the turn, also when the turn stopped for an answer and went on in another run.
20. A forked session starts a new series. The receipt doesn't say that the session was forked; the session log does.
21. The approval step can hold a lease and the person's later answers for the same call.
22. An earlier answer that allowed a command prefix names it in `commandPrefix`. The person may not have seen the command that ran.
23. The approval that a person gave for later calls also says how long it holds, and for which commands.
24. A changed reply is named, like every other changed step.

The docs name two limits: a series check can't count the receipts that a gap hides, and spaces and key order aren't covered.

**What was built:**

- `receipt-format.ts` holds the types and one set of rules for signing and checking, `receipt-json.ts` writes the text that is hashed, `receipt.ts` signs and checks one receipt, and `receipt-series.ts` checks a series. The todo planned one file.
- `lease.ts` and the receipt share a few small checks, now in `record-checks.ts`.
- The new error code `invalid_receipt` is in the SDK's copy of `errors.ts` too.
- `signPending()` had the same fault with a `now()` that returns no valid time, and now throws `invalid_pending`. It has its own commit and changeset.

**Choices by the builder, which the owner was not asked about:**

- A receipt's own fields are `version`, `receiptId`, `sessionId`, `turnId`, `userId`, `createdAt`, `previousReceiptHash`, `lastStepHash`, `keyId` and `signature`. For a call by the app's own code, `turnId` is the call's id.
- `receiptHash()` gives the hash that the next receipt names. The seven types `ReceiptFields`, `SignedReceipt`, `ReceiptStep`, `ReceiptCheck`, `ReceiptRejectionCause`, `ReceiptSeriesCheck` and `ReceiptSeriesProblem` came with the functions.
- `userId` is personal data, and the app chooses which id it gives. `by` can name a person, which is personal data.
- Any new field raises `version`.
- The verifier checks only the form of a time.
- `lastStepHash` is the hash of the reply. The signature covers it with the receipt's other own fields.
- An answer can hold for the run as well as for the session, because the session log stores both.
- `commandPrefix` without `heldFor` is refused, and so are both on a refusal, because the session log never stores them that way.
- An empty message is refused too. The error says to write `{ status: "none" }`, or to leave out a field that is optional.
- An earlier answer is an answer of the kind `earlier_approval`, with `heldFor`. So a call can also hold what the person answered later, such as a handoff.
- `isError` is `true` or left out, so there is one way to say that no error came back. An empty `result` stays allowed, because a tool can return nothing.
- A receipt has a JSON writer of its own, `receipt-json.ts`, which writes the same text as `canonicalJson()` without calling itself. The shared writer stays as it was for leases and approvals. A check that runs out of stack or memory throws a `RangeError`, because that says nothing about the receipt.
- A property name with a broken character always gets a number, such as `#1`, and a name without one never changes.
- The series check doesn't report two receipts with one `receiptId`. Only the key's holder can sign them, so the repeat hides nothing. Two that also name the same receipt before them are reported for that.
- The option `lastReceiptHash` was first called `lastHash`. The owner approved the option, not its name.
- `none`, `lost` and `not_reported` stand in a field `status`, in place of the step's content. `userId` uses the same form, `{ status: "none" }`, so a user whose id is the word "none" can't be mistaken for no user.
- `userId` follows the harness's `SessionKey`. The CLI and the stores use the same name, and the Postgres column is `user_id`. The `tenant` beside them is not the user.
- An effect can't say `lost`, because the outcome `unknown` already covers it.
- A policy item always holds `tool` and `input`, also when its decision is missing.
- An answer to a question may hold the question, and an answer to a handoff holds the site and the obstacle, because the owner wants a receipt that can be read alone.
- A receipt must be about at least one call, and every middle step names the same calls in the same order.
- The rules for a card and a handoff check only their fields and types. The stricter checks ran before a person saw them, and blanking a secret out could break those checks and cost a purchase its receipt.
- The signature covers the key id too, so nobody can rename the key when a verifier holds one key under two ids.
- When several steps changed, the verifier names the last of them, because only that one is certain.
- The series check reads the list in any order. A receipt with an unknown key leaves no gap when the next one names its hash.
- Five more type names are exported, because the seven above refer to them or they type the options: `ReceiptContent`, `ReceiptStepFields`, `SignReceiptOptions`, `VerifyReceiptOptions` and `VerifyReceiptSeriesOptions`.

**Tests:** 48 cases in `receipt.test.ts` and five in `receipt-json.test.ts`, which also run in workerd, and one for the example. One changes each value of a sample in turn, and one adds and removes values everywhere. Undoing each of the first build's 33 safeguards made a test fail. The cases added on 2026-12-28 ran before the fixes and failed, apart from one that guards behaviour that was already right: the key id is read once. One case adds an unknown field or entry at every level of a receipt. It was written after a review found that an entry without a name could stand after the seventh step. A pinned receipt holds the layout of version 1. The format gained `lastStepHash` before its first release, so the pinned values changed once. A separate program in Python computed the same hashes from the written layout, and Node's own `crypto` accepted the signature.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7b1`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7b1`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
