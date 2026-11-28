# T80b: Make the playground's code editable, with TypeScript diagnostics

| Field | Value |
| --- | --- |
| ID | `T80b` |
| Status | `ready` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T80a](../ongoing/T80a-playground-panel.md) |
| Size | M |

## Goal

Let a reader edit the example and run what they typed, with syntax highlighting, autocomplete and errors. The owner chose squiggles plus a diagnostics strip ("we'll go with this") and a dark mode that uses the book's dark tokens. The scripted model still answers, so the editor ships value with no download.

## Context

- [`browser-playground.md`](../../research/book/browser-playground.md), "We should build the runner ourselves": CodeMirror 6 (`@codemirror/view` 6.44.2, MIT), `@valtown/codemirror-ts` 2.3.1 and `@typescript/vfs` 1.6.6, with Monaco ruled out because its README says it does not support mobile browsers.
- [T79](../done/T79-playground-runner.md): the bundler compiles at build time; here the page compiles the reader's edit.
- The book's tokens, `docs/design/book-tokens.json`, and its contrast check.

## Scope

**In scope**

- CodeMirror 6 in the panel, with the book's fonts and tokens in both themes.
- TypeScript running in a worker that loads only when the reader opens a playground, with each SDK's pinned types in its virtual file system, so a squiggle reflects the version the reader is reading.
- Diagnostics drawn as squiggles and listed in a strip below the editor, each with its line, and reachable by keyboard.
- Syntax highlighting in both themes, autocomplete from each SDK's pinned types, and hints shown on hover or when the cursor sits on an error, because the owner asked for "autocomplete/editor hints, errors and syntax highlighting".
- Compiling the reader's edit in the page (esbuild's WebAssembly build or an equivalent, pinned and measured) and running it in the T79 frame. The frame's policy has no `'unsafe-eval'`, because T79's prebuilt bundles need none, so this todo adds it for the compiled code.
- A Reset button that restores the listing's original source.

**Out of scope**

- A local model (T81a to T81c) and phones (T84). Editing on a phone is not promised here.

## Tasks

- [ ] Choose and pin the in-page compiler, and measure its download size; record it in the README.
- [ ] Add the editor, its theme and its keyboard behaviour (Tab must leave the editor, and Escape then Tab is the documented way out if Tab indents).
- [ ] Load the TypeScript worker lazily with the pinned type files of the open tab's SDK.
- [ ] Add syntax highlighting with token colours from the book's tokens in both themes, and test that the colours meet the contrast checks.
- [ ] Add autocomplete from the pinned types, with keyboard navigation of the list and insertion of the chosen item.
- [ ] Add hover and cursor hints that show an error's message or a symbol's type.
- [ ] Add the diagnostics strip and the squiggles, and test that both themes meet the contrast checks.
- [ ] Compile and run an edit, and show a compile error in the strip rather than the console.
- [ ] Add the Reset button and a Playwright check that types a change, sees a diagnostic and runs the result.

## Acceptance criteria

- [ ] Editing a tool's code and pressing Run changes the result the frame reports.
- [ ] A type error shows as a squiggle and a strip row, and a fixed one clears both.
- [ ] Keywords, strings, comments and identifiers get distinct colours in the light and the dark theme, and a Playwright check reads them from the rendered tokens.
- [ ] Typing a known name from a pinned SDK opens a completion list, the arrow keys move through it and Enter inserts the choice.
- [ ] Hovering a symbol, or placing the cursor on an error, shows a hint with its type or its message.
- [ ] The TypeScript worker and the compiler load only when a reader opens the playground; a page that never opens it downloads neither (checked by a network log).
- [ ] The editor works with the keyboard alone and does not trap focus.
- [ ] Both themes use the book's tokens, and `check:book` passes.

## Tests

Vitest tests for the type-file loading and the Reset; a Playwright check, `check:playground-editor`, for typing, highlighting in both themes, completion, hints, diagnostics, running and the network log.

## Docs to update

`apps/manual/README.md`; `THIRD-PARTY-NOTICES.md` if a bundled dependency needs a notice.

## Risks and open questions

- The pinned type files may be large; if the first diagnostic takes too long, load only the open tab's SDK and its dependencies.
- The in-page compiler's size is unmeasured; the owner decides if it is too heavy.
- Autocomplete quality depends on the virtual file system holding the right files.
- The reader's code can call `__manualPlayground.check` itself or post its own messages, so the results the playground shows can be faked by the code being run. That is acceptable when the reader runs their own code.
- A busy loop in the frame may stall the host's timeout when the frame shares the page's process. This needs a remedy, such as running the code in a Worker inside the frame, or a frame with its own process.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
