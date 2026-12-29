# Z18: Split calls that a server sends without an index

| Field | Value |
| --- | --- |
| ID | `Z18` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z16 |
| ADRs | None |
| Branch | `todo/Z18-split-calls-sent-without-index` |
| PR title | `fix(gateway): split calls that a server sends without an index` |
| Size | S (under 200 changed lines) |
| PR | — |

## Goal

Some OpenAI-compatible servers leave out the `index` of a tool call. If such a server also gives two calls one id, or no id, the gateway joins them into one call with a broken input. This todo has the gateway notice that. The model or the app then learns of both calls, and neither runs with a wrong input.

## Context

- `Z16` found the fault and didn't cause it. A probe on 2026-12-28 streamed two calls with one id and no `index`. The adapter returned one call, and its input was the two inputs one after the other, such as `{}{}`.
- `packages/gateway/src/adapters/openai-chat/response.ts`: a call without an `index` counts as index 0, and a new id starts a new call. With the same id or none, nothing shows where the second call starts.
- OpenAI sends an `index` with every call, so its own API isn't affected.
- A guess is risky. If the gateway splits one call in two by mistake, a tool may run twice.

## Scope

**In scope:**

- Two calls in one message without an `index`, with one id or with none.

**Out of scope:**

- Servers that send an `index`. `Z16` tells their calls apart.

## Target files

| File | Change |
| --- | --- |
| `packages/gateway/src/adapters/openai-chat/response.ts` | What the owner chooses below |
| `packages/gateway/test/openai-chat.test.ts` | Tests |

## Steps

- [ ] Get the owner's answer to the question below.
- [ ] Look up which servers leave out `index`, and record what they send.
- [ ] Write a failing test for each edge case.
- [ ] Build the choice.
- [ ] Update the docs and TSDoc, and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Two whole calls, each in a chunk of its own, with one id | What the owner chooses |
| Two whole calls in one chunk, with one id | The same |
| One call in several chunks, each with the id again | One call |
| One call in several chunks, with the id only in the first | One call |
| Two calls with different ids | Two calls, as before |

## Acceptance criteria

- [ ] No tool runs with the inputs of two calls joined.
- [ ] One call never becomes two.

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

- `packages/gateway/README.md`, in the part on compatible servers.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

For the owner: what should happen when a second call may have started, but the server doesn't say so?

- **Split only where it is certain**, for example when a chunk names the tool again after the first input is complete JSON. Everything else stays one call, whose broken input the model reads as an error.
- **Never split**, and give the model an error that says what the server left out. That is the safest, but such a server can then never make two calls at once.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z18`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z18`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
