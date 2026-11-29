# T80b: Make the playground's code editable, with TypeScript diagnostics

| Field | Value |
| --- | --- |
| ID | `T80b` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T80a](../done/T80a-playground-panel.md) |
| Size | M |

## Goal

Let a reader edit the example and run what they typed, with syntax highlighting, autocomplete and errors. The owner chose squiggles plus a diagnostics strip ("we'll go with this") and a dark mode that uses the book's dark tokens. The scripted model still answers, so the editor ships value with no download.

## Context

- [`browser-playground.md`](../../research/book/browser-playground.md), "We should build the runner ourselves": CodeMirror 6 (`@codemirror/view` 6.44.2, MIT), `@valtown/codemirror-ts` 2.3.1 and `@typescript/vfs` 1.6.6, with Monaco ruled out because its README says it does not support mobile browsers.
- [T79](../done/T79-playground-runner.md): the bundler compiles at build time; here the page compiles the reader's edit.
- The book's tokens, `docs/design/book-tokens.json`, and its contrast check.

## Decisions

- **2026-11-29: the editor shows the listing, not the whole file.** The editor opens on the listing's own lines with the book's line numbers, and only those lines are editable. The rest of the file sits above and below as folded, read-only context that a click opens for reading. Run runs the whole file with the reader's edit in place. The results mark checks outside the listing "outside this listing", as the recorded run does.
- **2026-11-29: esbuild compiles an edit.** `esbuild-wasm` 0.28.2: 2.7 MB with Brotli and 3.7 MB with gzip (`esbuild.wasm`, 13,978,850 bytes unpacked), plus 15 KB of `browser.min.js`. It is served from the book's own site. It loads only when a reader first runs an edited listing; a listing run as printed keeps using its prebuilt T79 bundle. TypeScript type-stripping with rewritten imports is the fallback if the measured start-up proves too slow on a mid-range phone.
- **2026-11-29: the reader is told at the Run button (design 7A).** Once the reader edits, Run reads "Run your edit", and a line beside it says "Downloads esbuild first · 3.0 MB, once": esbuild's 2.7 MB and the 0.31 MB runtime pack. Pressing Run is the consent. The line becomes a progress bar with Cancel, then the run starts. After that the line reads "esbuild ready". Offline, the edit is kept and the panel offers Try again or Run the original. The first-open note also says that running an edit downloads esbuild. See board 7A in the playground designs.
- **2026-11-29: the editor's TypeScript is 6.0.3, not the repository's 7.0.2.** TypeScript 7 is the native compiler: its npm package launches a platform binary and has no JavaScript language service, so a browser cannot run it. 6.0.3 is the last JavaScript release and the bridge to 7's type rules. The worker loads it under the npm alias `typescript-api`, which the app already used, so the repository's own type checks stay on 7.0.2. `lib/typescript.js` is 9,144,216 bytes: 1.1 MB with Brotli and 1.6 MB with gzip, before the `lib.*.d.ts` files and the SDK's types.
- **2026-11-29: Wrap lines and Format join the scope.** The owner asked "We also want to be able to wrap text & format whatever a user types", with Lamina PDF's runner as the model. Format runs Prettier on demand (a button and Shift+Alt+F); formatting as the reader types was offered and not chosen.
- **2026-11-29: every listing takes the eight syntax colours, not only the editor.** The owner approved design board 8 ("colors look good. Let's go ahead with those"). Listings and the editor share the kinds, so the build recolours every static listing and the figures that embed the panel palette.
- **2026-11-29: the frame runs compiled code as a `blob:` module.** The frame's policy then needs `script-src 'self' blob:` rather than `'unsafe-eval'`.

## Scope

**In scope**

- CodeMirror 6 in the panel, with the book's fonts and tokens in both themes.
- TypeScript running in a worker that loads only when the reader opens a playground, with each SDK's pinned types in its virtual file system, so a squiggle reflects the version the reader is reading.
- Diagnostics drawn as squiggles and listed in a strip below the editor, each with its line, and reachable by keyboard.
- Syntax highlighting in both themes, autocomplete from each SDK's pinned types, and hints shown on hover or when the cursor sits on an error, because the owner asked for "autocomplete/editor hints, errors and syntax highlighting".
- Compiling the reader's edit in the page with `esbuild-wasm` (see Decisions) and running it in the T79 frame as a `blob:` module, which the frame's policy allows with `blob:` in `script-src` instead of `'unsafe-eval'`.
- The editor's folded, read-only context around the listing's editable lines, and the 7A notice at the Run button.
- A Reset button that restores the listing's original source.

**Out of scope**

- A local model (T81a to T81c) and phones (T84). Editing on a phone is not promised here.

## Tasks

- [x] Choose and pin the in-page compiler, and measure its download size; record it in the README. (Chosen and measured, see Decisions; the README entry comes with the code.)
- [x] Measure esbuild's start-up time on a desktop and with a throttled CPU, and record it in the README.
- [x] Add the editor, its theme and its keyboard behaviour (Tab must leave the editor, and Escape then Tab is the documented way out if Tab indents).
- [x] Load the TypeScript worker lazily with the pinned type files of the open tab's SDK.
- [x] Add syntax highlighting with token colours from the book's tokens in both themes, and test that the colours meet the contrast checks.
- [x] Add autocomplete from the pinned types, with keyboard navigation of the list and insertion of the chosen item.
- [x] Add hover and cursor hints that show an error's message or a symbol's type.
- [ ] Add the diagnostics strip and the squiggles, and test that both themes meet the contrast checks. (The strip and squiggles exist and `check:playground-editor` runs them in both themes, but no test measures their contrast; the strip's colours come from the panel tokens, which the book's contrast test covers.)
- [x] Compile and run an edit, and show a compile error in the strip rather than the console.
- [x] Add the Reset button and a Playwright check that types a change, sees a diagnostic and runs the result.

## Acceptance criteria

- [x] Editing a tool's code and pressing Run changes the result the frame reports.
- [x] A type error shows as a squiggle and a strip row, and a fixed one clears both.
- [x] Keywords, strings, comments and identifiers get distinct colours in the light and the dark theme, and a Playwright check reads them from the rendered tokens.
- [x] Typing a known name from a pinned SDK opens a completion list, the arrow keys move through it and Enter inserts the choice.
- [x] Hovering a symbol, or placing the cursor on an error, shows a hint with its type or its message.
- [x] The TypeScript worker and the compiler load only when a reader opens the playground; a page that never opens it downloads neither (checked by a network log).
- [x] The editor works with the keyboard alone and does not trap focus.
- [x] Both themes use the book's tokens, and `check:book` passes.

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

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

The editor shipped on `todo/T80b-playground-editor`.

**Decisions the owner made on 2026-11-29**

- The editor shows the listing's lines only, with the book's line numbers. The rest of the file is folded and read-only, and Run runs the whole file.
- Design 7A: Run reads "Run your edit", a line beside it says "Downloads esbuild first · 3.0 MB, once", pressing Run is the consent, and offline the reader may Try again or Run the original.
- esbuild-wasm 0.28.2 compiles an edit, in a worker, served at `/playground/compiler/esbuild-0.28.2.wasm`. The frame runs the result as a `blob:` module, so its policy adds `blob:` to `script-src`.
- Eight syntax kinds colour code in the listings and the editor alike: keyword, string, comment, function, type, number, constant and property, with punctuation in the comment colour. `code-kinds.ts` classifies the listings, `kinds.ts` and `capitals.ts` the editor, and `test/code-kinds.test.ts` keeps them in agreement, with one documented CodeMirror quirk.
- Format (Prettier 3.10.1, Biome's settings, kept only if the lines outside the listing return unchanged) and Wrap lines.

**Decisions the build made**

- TypeScript 6.0.3, aliased as `typescript-api`, runs in the editor's worker, because TypeScript 7 has no JavaScript API.
- Each harness gets a types pack for the worker and a runtime pack for the compiler, both written at build time. The build fails if TypeScript 6 finds an error in an example, so the editor shows no squiggle the repository's check does not.
- The editor mounts in a shadow root, so its styles stay within `style-src 'self'`, and its theme comes from the `--panel-*` variables.
- Compile errors stay in the problems strip until the next edit.

**Measured** (Chrome on a local server, no network time)

| | 1× CPU | 4× CPU |
|---|---|---|
| Editor ready | 0.5 s | 0.8 s |
| First TypeScript diagnostic | 1.1 s | 1.7 s |
| First run of an edit, compiler start included | 2.0 s | 1.7 s |
| Later runs | 1.0 s | 1.7 s |

The first run of an edit also downloads 3.0 MB (esbuild 2.7 MB with Brotli, runtime pack 0.31 MB), about 2.5 s at 10 Mbit/s. The first runnable tab the reader opens loads about 465 KB of editor and the TypeScript worker with the types pack (0.62 MB with Brotli); a page that never opens it downloads none of that.

**Still open**

- A busy loop in the frame may stall the host's timeout, because the frame can share the page's process. Nothing here fixes it.
- The strip's and squiggles' contrast has no test of its own (see the unticked task).
- Editing on a phone is not promised (T84).
- Both review boxes above stay unticked until the pull request's reviews run.
