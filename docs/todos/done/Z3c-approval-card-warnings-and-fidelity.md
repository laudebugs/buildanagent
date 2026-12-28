# Z3c: Put a seller's warnings on the approval card and check them against the source

| Field | Value |
| --- | --- |
| ID | `Z3c` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z2 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z3c-approval-card-warnings-and-fidelity` |
| PR title | `feat(agent-safety): add warnings to the approval card and check them against the source` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z2` built the approval card. This todo is a pull request of its own, and needs neither `Z3a` nor `Z3b`.

## Goal

Make sure a person never approves a purchase without seeing "Final Sale". Today's card has no place for a warning, and it stores an amount as `89.99` with a separate `USD`, so the text "$89.99" could never match it word for word. The card gets a signed list of warnings, and a helper refuses a card that leaves one out or shows another price.

## Context

- `packages/agent-safety/src/card-hygiene.ts` (from `Z2`): the closed list of card fields, the character check and the card's hash.
- `packages/sdk/src/vendor/agent-safety/`: a copy that a test keeps equal, so both change together.
- `approvalCardHash()` in that file hashes the fields a card has, as canonical JSON. A field that is left out changes no hash, and a list keeps its order.
- `packages/cli/src/ask.ts`: the CLI's question. It prints no card today.
- `Z2`, decision 21: an error in the app's `approvalCard` function already denies the call, so the helper can run there.

**What the owner decided on 2026-12-26:**

- The card carries a list of warnings, and the signature covers it. A missing warning or a wrong amount is refused.
- This is a pull request of its own.
- A card holds at most 10 warnings, of 200 characters each. A card with more is refused.

## Scope

**In scope:**

- Add an optional `warnings` list to the card, checked like every other text on it and covered by `cardHash`.
- Add a helper that compares a card with the source: every warning is present, and the amount and the currency match as a number and a code.
- Leave out the field when a card has no warnings, so its hash stays as it is. The same warnings in another order are another card. Both follow from how the hash is made.
- Refuse a card with more than 10 warnings, or one of over 200 characters.
- Carry the warnings in the protocol's schemas, and print them in the CLI's question.

**Out of scope** (name the todo that covers it):

- Finding the warnings on a page. The app reads them from its source.
- Judging whether a price is fair (`Z3a`, `Z3b`).
- Units and quantities: the card has no field for them. An app can judge them with a check.

## Target files

| File | Change |
| --- | --- |
| `packages/agent-safety/src/card-hygiene.ts` and its copy in `packages/sdk/src/vendor/` | The `warnings` field and its hash |
| `packages/agent-safety/src/card-fidelity.ts` | (new) The comparison with the source |
| `packages/agent-safety/src/index.ts` | Export the comparison |
| `packages/protocol/scripts/session-entry-schema.ts`, `packages/protocol/schema/session-entry.schema.json`, `packages/protocol/schema/protocol.schema.json` | The new field in both schemas |
| `packages/harness/src/server/protocol.schema.json` | Copy of the protocol's schema |
| `packages/cli/src/ask.ts`, `packages/cli/src/render.ts` | Print the warnings before the question |
| `packages/agent-safety/test/card-hygiene.test.ts`, `packages/agent-safety/test/card-fidelity.test.ts` (new), `packages/harness/test/session/approval-cards.test.ts` | Tests |

## Steps

- [x] Add the field, with a test that a stored card without warnings keeps its hash.
- [x] Add the comparison helper.
- [x] Regenerate the schemas and print the warnings in the CLI.
- [x] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The source says "Final Sale" and the card has no warnings | Refused, and the error names the missing warning |
| The source costs 89.99 USD and the card says 79.99 USD | Refused |
| The source costs 89.90 USD and the card says 89.9 USD | Accepted: the amounts are equal |
| The source is in EUR and the card in USD | Refused |
| A card with 11 warnings, or one warning of 201 characters | Refused |
| A warning holds a character that turns text around | The card is refused, as for any other field |
| A warning is added to a card after the person approved it | The approval no longer fits (`card_mismatch`) |
| A request stored before this change is resumed | It still verifies |

## Acceptance criteria

- [x] A card without a warning the source holds never reaches a person when the app uses the helper.
- [x] The hash of a card without warnings is unchanged.
- [x] The CLI shows every warning before it asks.

## Tests

At least 11 cases across the card and the helper, and one session test in which a dropped warning denies the call.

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

- `packages/agent-safety/README.md`, `packages/sdk/README.md` and `packages/harness/README.md`: the card's fields.
- `llms.txt` files (`--write`).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

No question for the owner is open.

Names that neither a question nor a source above covers are proposals.

An older version refuses a card with the new field, because it knows only its own list of fields. Say so in the changeset.

## Implementation Record

An approval card now shows a seller's warnings, and a card that drops one or shows another price never reaches a person when the app calls the new helper.

**Owner decisions, 2026-12-26:**

1. A warning matches when its words match, whatever its capitals and extra spaces. Punctuation counts, so `Fee: 1.5%` and `Fee: 15%` differ. Two spellings of the same accented letter are the same, such as `é` stored as one character or as two.
2. A card may show warnings that the source lacks.
3. The helper is `assertCardMatchesSource(card, { amount, currency, warnings })`. It throws an error that says what is missing or different, and the call is then refused.
4. The error's code is `card_source_mismatch`.
5. The source always gives all three values, as text in the card's own form, such as `"89.90"` and `"USD"`. Something free costs `"0"`, and an empty list means that the app looked and found no warnings. A call without a price can't use the helper.
6. A card may hold the same warning twice, and each counts towards the 10.
7. A blank warning in the source refuses the call.
8. The CLI adds only the warnings to its question.
9. An older client asks without showing the warnings. The docs and the changeset say so.
10. The session log keeps `formatVersion` 1. The owner confirmed it after hearing that an older version opens such a log, ignores the warnings, and runs nothing when the card is approved.
11. The CLI escapes hidden characters in everything it prints. Emoji and Persian words that contain such characters keep their codes, as before.
12. The Turkish `i` is only documented: `ı` counts as `i`, and `İ` does not.
13. A malformed source throws `invalid_card`, and the type of the source is `CardSource`.
14. A warning that the source repeats needs to be on the card once.
15. An error quotes up to 10 missing warnings. The app sees that text, and the model doesn't.

**What was built:**

- `warnings` on `ApprovalCardFields`, frozen on the built card and left out when empty. A test pins the hash and the signature that a card without warnings had before this change.
- `card-fidelity.ts` with `assertCardMatchesSource()`. The message for a malformed source names the source.
- The error names every difference at once and quotes each warning and the source's amount up to 200 characters. Hidden characters appear as escapes.
- Capitals are compared in Unicode, so `Straße` matches `STRASSE`.
- The CLI prints one line for each warning, such as `Warning: Final Sale`, directly above `Allow?`. `visible()` now also escapes blank characters such as U+2800, with the same character class that the card uses.
- `session-format.md` now says when the version stays, what an older version does with a type or a field it doesn't know, and when the version goes up. It follows what `parseEntry()`, the schemas and the card's check do, and `Z2`'s decision 41. ADR 0018 has a dated note that points there.

**Found in review and fixed:**

- A turn's result reported a mismatch as `card_failed`. It now says `card_source_mismatch`.
- The error repeated the source's amount in full, so a very long one made a code call throw `entry_too_large`.
- U+FEFF, which is invisible, passed as a space, and the line break U+0085 did not.

**Changed from the target files:** `packages/cli/src/render.ts` needed no change, because the question is printed in `ask.ts`. `packages/cli/src/visible.ts` changed instead.

**Tests:** 5 for the card's warnings, 2 for the signed card, 19 for the helper, 1 more case in the SDK, 4 for the CLI, 1 for `parseEntry()` and 3 for a session turn, which run on both stores. In one of them a dropped warning denies the call and nobody is asked. Removing any of the new checks makes a test fail.

**Limits:**

- The app must read the warnings from its source. The helper can't tell that a page had one the app missed.
- Capitals follow no language's own rules. In Turkish, two different words can match, or a mere capital can refuse the call.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z3c`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z3c`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
