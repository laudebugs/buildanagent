# Z17: Send each provider call ids that it accepts

| Field | Value |
| --- | --- |
| ID | `Z17` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z16 |
| ADRs | None |
| Branch | `todo/Z17-call-ids-each-provider-accepts` |
| PR title | `fix(gateway): send each provider call ids that it accepts` |
| Size | M (200–500 changed lines) |
| PR | — |

## Goal

A conversation can hold a tool call id that the next provider refuses, and then no further request works. This happens when an app changes providers in the middle of a conversation, or sets call ids of its own. This todo has the gateway rewrite such an id into a form that the provider accepts.

## Context

- `Z16` found the fault and didn't cause it. The SDK now makes ids that every rule below allows. Any other id reaches the gateway as the first provider wrote it.
- `transformMessages()` in `packages/gateway/src/transform-messages.ts` uses one rule for every provider: 1 to 64 letters, digits, `_` or `-`. An id that repeats gets `_2` at its end.
- The providers' own rules differ:
  - **Anthropic** allows letters, digits, `_` and `-`, as its API reference says.
  - **Mistral** allows exactly nine letters or digits. The validator in its `mistral-common` package says so. An id from Anthropic or OpenAI breaks this rule, and so does `call_1_2`.
  - **OpenAI** allows 40 characters. That number comes only from error messages that people reported, not from its documentation.
  - **Google's** OpenAI-compatible endpoint has no rule that we found.
- `packages/gateway/src/adapters/openai-chat/compat.ts` holds the quirks of compatible servers, per adapter or per model.

## Scope

**In scope:**

- Ids in the requests that the gateway sends, for calls and for their results.

**Out of scope:**

- Ids in the transcript and the log. They stay as they are, because results and approvals go by them.

## Target files

| File | Change |
| --- | --- |
| `packages/gateway/src/transform-messages.ts` | Rewrite an id by the provider's rule |
| `packages/gateway/src/adapters/openai-chat/compat.ts` | The rule of a compatible server, if the owner wants it there |
| `packages/gateway/test/transform-messages.test.ts` | Tests |

## Steps

- [ ] Get the owner's answers to the questions below.
- [ ] Check each provider's rule again at its source.
- [ ] Write a failing test for each edge case.
- [ ] Build the choice.
- [ ] Update the docs and TSDoc, and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A conversation with Anthropic goes on with Mistral | Each id has nine letters or digits |
| An id of 60 characters goes to OpenAI | It has at most 40 |
| Two long ids differ only at the end | They stay different |
| The same transcript is sent twice | It gets the same ids, so a prompt cache still matches |
| An id already fits the rule | It doesn't change |

## Acceptance criteria

- [ ] Each result still answers its own call.
- [ ] Running the pass on its own output changes nothing.

## Tests

One test for each edge case, over the mock transport.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/gateway/README.md` and its `llms.txt` (`--write`).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

For the owner:

- Should every provider get ids of nine letters or digits, or only the ones that need them? One form for all is simpler. It also changes ids that work today, which makes a request harder to compare with the log.
- How does the gateway know that a compatible server is Mistral? It could go by the address, or the app could say so with a compat setting.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z17`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z17`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
