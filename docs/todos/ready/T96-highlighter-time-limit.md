# T96: Keep a slow machine from breaking the manual's highlighted code

| Field | Value |
| --- | --- |
| ID | `T96` |
| Status | `ready` |
| Plan | [Book plan: todos](../../plans/build-book.md) |
| Depends on | None |
| ADRs | None |
| Branch | `todo/T96-highlighter-time-limit` |
| PR title | `fix(manual): highlight code the same way on a slow machine` |
| Size | S |
| PR | — |

## Goal

Make the manual's code highlighter give the same result however busy the machine is. Today a stall of half a second while a line is highlighted can throw a `TypeError` that stops the build, or silently drop the line's syntax colours.

## Context

- `apps/manual/src/markdown/highlight.ts`: `highlightLines()` calls Shiki's `codeToTokens()` with `includeExplanation: "scopeName"` and sets no time limit.
- `@shikijs/primitive` 4.6.0, `_tokenizeWithTheme()` in `dist/index.mjs`: `tokenizeTimeLimit` defaults to 500 ms. With an explanation asked for, Shiki reads each line twice, first with `tokenizeLine()` for the scopes and then with `tokenizeLine2()` for the colours, and gives each read that limit. It never looks at the `stoppedEarly` mark on either result.
- **The crash:** when the first read stops early and the second finishes, Shiki looks for scopes past the end of the first result and throws. While building `Z1`, an agent saw this in `apps/manual/test/markdown.test.ts` under load, and reproduced it by moving the clock forward one second. With `tokenizeTimeLimit: 0` the error did not occur.
- **Wrong colours:** when a read stops early without a crash, the rest of the line loses its scopes. This follows from the source; nobody has seen it on a built page.
- `apps/manual/src/markdown/rehype-code-kinds.ts` and `remark-book-directives.ts` both highlight through this file.

## Scope

**In scope:**

- The time limit in `highlightLines()`, and a test that fails without the fix.

**Out of scope** (name the todo that covers it):

- A fix in Shiki itself. No todo covers it.

## Target files

| File | Change |
| --- | --- |
| `apps/manual/src/markdown/highlight.ts` | Apply the owner's choice of limit |
| `apps/manual/test/markdown.test.ts` | Highlight a line while the clock jumps |

## Steps

- [ ] Get the owner's answer to the open question below.
- [ ] Write a test that moves the clock forward during the first read of a line, and see it fail with the `TypeError`.
- [ ] Apply the chosen limit, and see the test pass.
- [ ] Check whether other calls to Shiki in `apps/` ask for an explanation with the default limit.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The clock jumps 1 s during the first read of a line | The same tokens as with no jump |
| The clock jumps 1 s during the second read | The same tokens as with no jump |

## Acceptance criteria

- [ ] A stall never changes or stops the highlighting of a listing.
- [ ] The built listings are otherwise unchanged.

## Tests

`apps/manual/test/markdown.test.ts`: one case for each row above, with a controlled clock and no real waiting.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm typecheck
pnpm test
```

## Docs to update

None.

## Risks and open questions

**Which limit should the highlighter use?** The owner decides before the work starts:

- **No limit** (`tokenizeTimeLimit: 0`): a stall can't affect the result. If a grammar ever loops on a line, the build hangs until CI stops it.
- **A longer limit**, such as 30 seconds: a line that loops ends in the same error or wrong colours, and only a very long stall can cause them by accident.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim T96`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish T96`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
