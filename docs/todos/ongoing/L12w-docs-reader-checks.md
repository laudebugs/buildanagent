# L12w: Reader-facing checks on package READMEs, metadata and examples

| Field | Value |
| --- | --- |
| ID | `L12w` |
| Status | `ongoing` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) (the L12 docs redesign) |
| Round / milestone | Round L (publish and docs, accepted 2026-12-01) |
| Depends on | None |
| Size | M (a few hours) |

## Goal

Check the text and metadata that readers see before they reach a docs page. Today the content test checks the docs pages, but no program checks a package's README for banned words or internal ids, no `package.json` has `keywords` or `bugs`, and nothing finds an example that no page shows. Following the order Lamina PDF used, this todo first counts the violations of each rule, then fixes them, and only then turns each rule strict.

## Context

- [L12, sub-todo L12w](L12-docs-redesign.md): the gap, the "Done when" and "Enforced by" this todo follows.
- [docs-writing.md](../../guidelines/docs-writing.md) and [examples.md](../../guidelines/examples.md): the rules to enforce.
- `apps/docs/test/content.test.ts`: the docs pages' rules, which this todo moves into one shared module so the READMEs reuse them.
- `scripts/package-docs.mjs`: the README checks that each published package's `test` already runs.

## Scope

**In scope**

- One shared rule module, `scripts/reader-rules.mjs`, that the content test and the README check both import.
- README rules in `scripts/package-docs.mjs`: banned words, internal ids and the sentence limit.
- `keywords` and `bugs` on the six published packages, a check on descriptions, and a changeset.
- A docs test for examples: shown or listed with a reason, at most 100 lines, public entry points only.

**Out of scope**

- The paragraph limit on READMEs: the count below shows it does not fit.
- Rewriting the README sections that only run long; L12v and the package pages cover them.

## Tasks

- [ ] Claim the todo and record the violation counts below.
- [ ] Extract the rule code and reuse it in both checks.
- [ ] Fix the README violations, then make the README rules strict; regenerate each changed package's `llms.txt`.
- [ ] Add `keywords` and `bugs`, shorten the three long page descriptions, add the metadata check and the changeset.
- [ ] Fix the examples (three are over 100 lines), list the examples no page shows, then add the example test.
- [ ] Update L12 and the plan; move this file to `done/`.

## Acceptance criteria

- [ ] Each published package's README passes the banned-word, internal-id and sentence rules.
- [ ] Every published package has `keywords` and `bugs`; no description holds an internal id; page descriptions stay within 160 characters.
- [ ] Every file in `packages/*/examples/` is shown on a page or listed with a reason, stays within 100 lines and imports only public entry points.
- [ ] Each rule fails on a violation, shown by a test.

## Violation counts

Measured on `main` at `df036e52`, before any fix.

| Rule | Before | After |
| --- | --- | --- |
| README lines with a banned word | 13 (agent-safety 2, gateway 2, harness 7, sdk 2) | |
| README lines with an internal id | 7, all harness | |
| README sentences over 40 words | 86 (agent-safety 8, gateway 3, harness 65, protocol 1, sdk 9) | |
| README paragraphs over 100 words | 170, up to 313 words | not enforced |
| Published packages without `keywords` or `bugs` | 6 of 6 | |
| `package.json` descriptions with an internal id | 0 | |
| Page descriptions over 160 characters | 3 of 35 | |
| Examples no page shows | 14 of 84 | |
| Examples over 100 lines | 3 | |
| Examples importing a non-public entry point | 0 | |

The paragraph limit stays out: 170 README paragraphs break it, and a README is a reference that readers scan, so a limit would force splits that hurt it.

## Tests

`packages/*/test/docs-check.test.ts` already run `scripts/package-docs.mjs`; its own unit tests gain cases for the new rules. `apps/docs/test/examples.test.ts` is new. The content test keeps passing on the shared module.

## Docs to update

L12's split table and a "L12w progress" paragraph, and the plan's L12 text.

## Risks and open questions

- Splitting 86 sentences edits prose in packages that publish; each change keeps its meaning and the code blocks stay as they are.
- A listed example is a real gap: the reason says where its test lives.

## Definition of done

- [x] Claimed: the first commit made this file under `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed
