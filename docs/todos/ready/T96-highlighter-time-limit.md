# T96: Keep a slow machine from breaking the manual's highlighted code

| Field | Value |
| --- | --- |
| ID | `T96` |
| Status | `ready` |
| Plan | [Book plan §5](../../plans/build-book.md#5-round-t-and-its-todos) |
| Depends on | None |
| ADRs | None |
| Branch | `todo/T96-highlighter-time-limit` |
| PR title | `fix(manual): highlight code the same way on a slow machine` |
| Size | S |
| PR | — |

## Goal

Stop a busy machine from changing how the manual's code is highlighted. Today a stall of half a second while a line is highlighted can throw a `TypeError` that stops the build, or silently drop or change a listing's syntax colours.

## Context

- `apps/manual/src/markdown/highlight.ts`: `highlightLines()` calls Shiki's `codeToTokens()` with `includeExplanation: "scopeName"` and passes no `tokenizeTimeLimit`, so Shiki's default applies.
- `@shikijs/primitive` 4.6.0 (as of December 2026), `_tokenizeWithTheme()` in `dist/index.mjs`: `tokenizeTimeLimit` defaults to 500 ms. With an explanation asked for, Shiki reads each line twice, first with `tokenizeLine()` for the scopes and then with `tokenizeLine2()` for the colours, and gives each read that limit. It never looks at the `stoppedEarly` mark on either result.
- **The crash:** when the first read stops early and the second finishes, Shiki looks for scopes past the end of the first result and throws. While building `Z1`, an agent saw this in `apps/manual/test/markdown.test.ts` under load, and reproduced it by moving the clock forward one second. With `tokenizeTimeLimit: 0` the error did not occur.
- **Wrong colours:** some stalls change the scopes without an error. A script with a controlled clock reproduces the three cases below, though nobody has seen them on a built page. For the first two it moves the clock forward one second once, at one chosen clock read, and tries each read in turn. For the third it moves the clock at every read.
  - **The second read stalls:** the stalled line stays correct, but the lines after it can be wrong, because Shiki carries the unfinished state forward. After a stall on `const a = add(1, 2);`, the `const` on the next line became a function name.
  - **The first read stalls before any token:** a line with a single token, such as `// a comment`, loses its scopes. Most other lines throw the `TypeError`.
  - **Both reads stall on every line:** the whole listing comes out plain.
- `apps/manual/src/markdown/rehype-code-kinds.ts` and `remark-book-directives.ts` both highlight through this file. `apps/site/astro.config.mjs` imports `rehypeCodeKinds`, so the bug and the fix reach the site too.
- The docs site, `apps/docs`, highlights through `@expressive-code/plugin-shiki`, which calls Shiki's `codeToTokensBase()` without an explanation and passes no `tokenizeTimeLimit`. The docs site can't hit this crash, but according to the plugin's source it can still lose or change colours. No other code in `apps/`, `packages/` or `scripts/` calls Shiki's tokenizer directly.

## Scope

**In scope:**

- The time limit in `highlightLines()`, and a test that fails without the fix.

**Out of scope** (name the todo that covers it):

- A fix in Shiki itself. No todo covers it.
- The docs site's highlighting, unless the owner adds it (see the open questions). No todo covers it.

## Target files

| File | Change |
| --- | --- |
| `apps/manual/src/markdown/highlight.ts` | Apply the owner's choice of limit |
| `apps/manual/test/markdown.test.ts` | Highlight listings while the clock jumps |

## Steps

- [ ] Get the owner's answers to the open questions below.
- [ ] Build the manual and the site, and keep a copy of both `dist/` folders to compare with.
- [ ] Write a test for each edge case below. See the first fail with the `TypeError` and the other three with changed tokens.
- [ ] Apply the chosen limit, and see the tests pass.
- [ ] Build the manual and the site again, and compare the highlighted HTML with the copies.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The clock jumps 1 s partway through the first read of a line with several tokens | The same tokens as with no jump |
| The clock jumps 1 s during the first read of `// a comment`, before any token | The same tokens as with no jump |
| Two lines: the clock jumps 1 s partway through the first line's second read, inside an open construct such as a call's arguments | The same tokens as with no jump, above all on the second line |
| The clock jumps 1 s at every clock read, on any listing | The same tokens as with no jump |

## Acceptance criteria

- [ ] A 1-second stall in either read, on any line, leaves the tokens unchanged. If the owner picks no limit, so does a stall of any length.
- [ ] The highlighted HTML of the manual and the site is the same before and after the fix.

## Tests

`apps/manual/test/markdown.test.ts`: one case for each row above, with a controlled clock and no real waiting. Replace `Date.now` with a function that adds 1,000 ms from a chosen call onwards. A jump from many of the calls changes nothing, so try each call in turn to find one that fails before the fix. In December 2026 a jump from these calls failed, counted within one highlight:

| Sample | Calls that fail |
| --- | --- |
| `const total = add(1, 2);` | 2 to 20: the `TypeError` |
| `// a comment` | 2: the scopes are lost; 3: the `TypeError` |
| `const a = add(1, 2);`, then `const b = 3;` | 30 to 38 of 66: the second line changes; 2 to 20 and 44 to 53: the `TypeError` |

The numbers depend on the grammar's version. A one-line sample can't test the second read, because only later lines change.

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

The owner answers both questions before the work starts.

**Which limit should the highlighter use?** Shiki checks its limit only between matches, so no limit, however short, can interrupt one slow regular expression. Its grammar engine also has a guard of its own against a grammar that loops without moving forward.

- **No limit** (`tokenizeTimeLimit: 0`): a stall can't affect the result. If a grammar still loops on a line, the manual's and the site's build workflows stop after 15 minutes, `ci.yml` stops after 20, and a local build hangs until someone stops it.
- **A longer limit**, such as 30 seconds: a line that loops ends in the `TypeError` or wrong colours, and only a stall longer than the limit can cause either by accident.

**Should this todo cover the docs site too?** The options are to include the docs site here, to give it a todo of its own, or to leave it as it is. The same default limit applies there, through a plugin we don't own. By the plugin's source, a Shiki transformer with a `preprocess` hook, set in `apps/docs/astro.config.mjs`, could change the limit; nobody has tried it. If the owner includes the docs site, add that file to the target files and `apps/docs` to the before-and-after comparison, and add a test that a stall leaves the docs site's colours unchanged.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim T96`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish T96`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
