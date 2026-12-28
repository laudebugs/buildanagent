# create-kanban reference

Contents: [todo file](#todo-file) | [index README](#index-readme) | [owner decisions](#owner-decisions) | [board notes](#board-notes) |
[config keys](#config-keys) | [theme keys](#theme-keys) | [design discovery](#design-discovery) | [scripts and options](#scripts-and-options) | [states and columns](#states-and-columns) |
[how claims are detected](#how-claims-are-detected) | [how the history is read](#how-the-history-is-read) | [URL hash](#url-hash) |
[checks](#checks) | [layouts](#layouts)

## Todo file

Path: `docs/todos/<state>/<ID>-<slug>.md`, with `<state>` one of `ready`, `ongoing`, `done`. The folder is the state. A `README.md` in a state folder is an index, not a todo: the board skips it without a warning.

```
# <ID>: <Title>

| Field | Value |
| --- | --- |
| ID | `T3` |
| Status | `ready` |
| Plan | link or None |
| Depends on | [T1](../done/T1-x.md), T2 |
| Size | M (a few hours) |
| Claimed by | None |

## Goal
...
```

- The first `# ` line is `# <ID>: <Title>`; the title is the text after the first colon.
- The table rows are found by name (`^| Name | value |`), one row per line. Read by the scripts: `ID`, `Status`, `Depends on`,
  `Size`, `Claimed by`, and (board only) `Plan`.
- `ID`: must match `idPattern`, and the file name must start with `<ID>-`. Backticks around the id are removed.
- `Status`: must equal the folder (`--check` fails otherwise; the board uses the folder).
- `Depends on`: ids are taken from Markdown links whose file name starts with an id, and from bare ids when the rest of the cell
  (links removed) is only ids separated by commas, semicolons, slashes, spaces or the word "and". Any other text in the cell (prose such as
  `T3 once the API is stable`) is not read; it is reported by `--check` and in the board's banner. The todo's own id is dropped; `None` gives no dependencies.
- `Size`: the first word is kept (`S`, `M`, `L` by convention).
- `Claimed by`: empty or `None` means unclaimed. Convention: `<name>[<session id>]`. The board shows the part before `[`.
- Sections shown in the detail panel, rendered as Markdown: `Goal`, `Context`, `Scope`, `Tasks`, `Acceptance criteria`, `Tests`,
  `Docs to update`, `Risks` (or `Risks and open questions`), `Outcome`, `Deviations and follow-ups`. Other `## ` sections are not
  shown (the template's `Definition of done` is left out on purpose). HTML comments are removed. Task lists (`- [ ]`, `- [x]`)
  get a progress bar. A link to another todo's file opens that todo's panel.
- The Markdown renderer is small and escapes everything: headings, lists, nested lists, fenced code, tables, block quotes,
  `code`, **bold**, *italic*, links (relative links and https links only).

## Index README

`docs/todos/README.md` is yours, except the block between `<!-- todo-index:start -->` and `<!-- todo-index:end -->`, which
`build-todo-index.mjs` regenerates: counts, "Startable now" (ready todos whose dependencies are all done), and one table per track
(`ID | Title | Depends on | Size | State | Startable`). A README without the markers gets the block appended on the next run; a
missing README is created.

## Owner decisions

`docs/todos/owner-decisions.json` (tracked; optional, see `ownerDecisions`):

```json
{ "about": "text", "updated": "2026-01-01", "decisions": [ { ...one object per decision... } ] }
```

| Field | Type | Meaning |
|---|---|---|
| `id` | string, required | Unique. Letters, digits, `.`, `_`, `-`. Never renumber. Example `Q-001`. |
| `question` | string, required | The decision, in one sentence. |
| `status` | `"open"` or `"answered"` | Anything else is shown as open, with a warning. |
| `asked`, `askedBy` | strings | Date and who asked. |
| `affects` | list of todo ids | The todos that wait on it. Each of those todos lists the decision in its panel. |
| `why` | string | Why the decision is needed. |
| `options` | list of strings | Shown as radio buttons. |
| `recommendation` | string | Shown with an "Agree with the recommendation" button. |
| `answer`, `answeredOn` | strings | Set together with `status: "answered"`. An answered decision without an answer gets a warning. |

Entries that lack an id or a question, have a bad id, or repeat an id are skipped with a warning on the page. The answer boxes
store the owner's input in the browser's localStorage (key `storageKey`); "Copy my answers" puts a text block on the clipboard:
`# My answers to the open decisions`, then `- <id>: <question>` and `  Answer: <option> - <note>` for each answered one.

## Board notes

`docs/todos/board-notes.json` (gitignored, optional): `{ "managerNotes": [text, ...], "ownerTodos": [todo id, ...] }`.

- `managerNotes`: shown in a card on the Todo board tab (`Notes` or `Notes from <managerName>`).
- `ownerTodos`: todos that wait on a person acting (not on other todos). Such a todo sits in the "Needs <ownerLabel>" column
  when it is ready (all dependencies done) or in `ongoing/` with nobody claiming it. Today's list applies to every step of the time slider.

## Config keys

File: `docs/todos/board.config.json`. A missing file gives the defaults and a banner warning. An unusable value falls back to its default with a warning.

| Key | Default | Meaning |
|---|---|---|
| `projectName` | `"Project"` | Page title and header. |
| `tracks` | `[]` | `[{ "prefix": "T", "label": "Engineering" }]`. Prefix: letters only. Order sets the order of groups, filters and ids. Prefixes found in todos but not listed are still shown, labelled with the prefix. |
| `idPattern` | built from `tracks`, else `[A-Z]{1,3}\d{1,3}[a-z]?` | Regular expression (as a string, so double the backslashes in JSON) for a whole id. **No capturing groups** (use `(?:...)`). The id's track is its leading letters. |
| `mainBranch` | `"main"` | The branch whose history feeds the slider and whose commit is shown. Falls back to `refs/remotes/origin/<mainBranch>` when there is no local branch. |
| `claimBranchPrefix` | `"todo/"` | A claim branch is `<prefix><ID>-<slug>`. |
| `states` | fixed | Always `ready`, `ongoing`, `done` (a key here is ignored). |
| `ownerLabel` | `"the owner"` | Used in "Needs <ownerLabel>" and "need <ownerLabel>". |
| `ownerDecisions` | `true` | `false` removes the Questions tab and the need for `owner-decisions.json`. |
| `managerName` | `""` | Optional. Shown as "Managed by", in "Paste it to ...", and in the notes card title. |
| `sessionNames` | `[]` | Optional names of people or Claude sessions. The Todo board tab gets one card for each, listing what they have claimed, plus "Others". Empty: one card "Claimed todos". Matching is by the name before `[` in **Claimed by**, case-insensitive. |
| `storageKey` | `<slug of projectName>-board-answers-v1` | localStorage key of the owner's typed answers. Make it unique per project. The colour mode and the hidden board columns are kept under `<storageKey>-mode` and `<storageKey>-columns`. |
| `theme` | neutral light and dark | The look of the page. See [theme keys](#theme-keys). |

Ids are case-sensitive. The default pattern needs capital letters; a track prefix is used exactly as written (`T` gives `T1`, `t` gives `t1`),
and a claim branch name must use the same case (`todo/T3-x`).

## Theme keys

`theme` in `board.config.json`. Every key is optional; a missing key keeps the default. Values are plain CSS (lengths, numbers, colours, `calc()`,
`var(--x)`); anything with quotes, braces or semicolons is rejected with a warning, and the default is used.

**Colours and modes**

| Key | Meaning |
|---|---|
| `light`, `dark` | An object of colours for each mode, or `null` to leave the mode out. Both present: the page follows `prefers-color-scheme` and shows a Light / Dark / System switch (kept in localStorage under `<storageKey>-mode`). One only: that mode only, no switch. |
| base keys | `primary` (links, buttons, in progress), `onPrimary` (text on a primary button), `accent` (needs the owner, warnings), `success` (done), `error`, `surface` (page background), `card` (cards, panel), `text`. #hex, rgb() or hsl() can be checked for contrast; other formats are used as given, with a note. |
| derived keys | `primaryContainer`, `secondaryContainer`, `successContainer`, `errorContainer`, `surfaceLow`, `surfaceHigh`, `surfaceHighest`, `onSurfaceVariant`, `outline`, `outlineVariant`, `onPrimaryContainer`, ... are derived with `color-mix()`. Give any of them to override the derived value. |
| `modeSwitch` | `{ "kind": "attribute" or "class", "name": "data-theme", "light": "light", "dark": "dark" }`. How the dark mode is switched on `<html>`: `html[data-theme="dark"]`, or `html.dark`. Default: attribute `data-board-mode`. |

A key missing in one mode is filled in: `primary`, `accent`, `success`, `error` from the other mode (then corrected for contrast); the rest from the neutral default of that mode. The console lists each such gap.

**Contrast.** For each mode the build checks, and if needed corrects (the config file is not changed; each correction is a line in the page's warning banner):
text against the surface, the card and every tinted container (4.5:1); `primary` as link text and as focus ring (4.5:1 and 3:1); `onPrimary` against `primary` (4.5:1, replaced by black or white);
`error` as text (4.5:1); muted text (4.5:1); borders of inputs (3:1); `success` and `accent` marks against the card and their container (3:1). Click targets (`components.button.height`,
`components.tab.height`, `components.input.height`) below 24px are raised to 24px. The default for buttons and tabs is 44px.

**Fonts**

| Key | Default | Meaning |
|---|---|---|
| `fonts.body`, `fonts.heading`, `fonts.mono` | system stacks | CSS font stacks. Letters, digits, spaces, commas, quotes, `.` and `-` only. Heading defaults to the body font. |
| `fonts.files` | `[]` | `[{ "family": "Acme Sans", "path": "public/fonts/acme.woff2", "weight": "400 700", "style": "normal" }]`. The file must exist inside the project (`.woff2`, `.woff`, `.ttf`, `.otf`). The page gets an `@font-face` with a URL relative to `board.html`. Nothing is fetched from a network. |
| `fonts.display` | `swap` | The `font-display` value of those faces. |
| `fontStylesheet` | `""` | An `https://` stylesheet URL. Set it only when the owner asks after hearing the cost: every viewer's browser then contacts that host (IP address and referrer leak). Prefer `fonts.files`. |

**Type, radius, density**

| Key | Default | Meaning |
|---|---|---|
| `type.base` | `16px` | Root font size; all sizes scale from it. |
| `type.lineHeight`, `type.letterSpacing` | `1.5`, `normal` | Body text. |
| `type.small`, `type.h1`, `type.h2`, `type.h3` | `.875rem`, `1.75rem`, `1.05rem`, `1rem` | Small text and the headings. |
| `type.weightBody`, `type.weightStrong`, `type.weightBold`, `type.weightHeading` | `400`, `600`, `700`, `700` | Body text, emphasis, ids in the graph, headings. |
| `radius` | `12px` | The base corner radius. Cards use 4/3 of it, chips and inputs 2/3, the panel 20px, buttons are pills when it is 10px or more, else this radius. |
| `density` | `default` | `compact` (0.92), `default` (1) or `comfortable` (1.08): scales the root size, so spacing and text scale together. There is no separate spacing key. |

**Components** (`theme.components.<name>.<key>`; a missing key keeps the default in brackets)

| Component | Keys |
|---|---|
| `button` | `height` (44px, a minimum height), `radius`, `paddingX` (1.25rem), `fontSize` (1rem; small buttons 0.875rem unless set), `weight` (600), `borderWidth` (1px) |
| `chip` (chips and filter pills) | `radius`, `height` (0), `paddingX` (.55rem), `fontSize` (.8125rem), `weight` |
| `card` (cards, columns, the graph frame) | `radius`, `border` (`1px solid var(--outline-variant)`), `shadow` (none), `padding` (.9rem 1.1rem) |
| `input` (search box, answer notes) | `height` (0, a minimum), `radius`, `border` (`1px solid var(--outline)`), `fontSize` (1rem), `paddingX` (.6rem) |
| `tab` | `style` (`underline` or `pill`), `height` (44px) |
| `focus` | `color` (`var(--primary)`), `width` (3px), `offset` (2px) |
| `panel` (the detail side panel) | `radius` (20px, used on phones), `shadow` |

Not configurable: the board draws its own small inline icons (state marks, arrows); it cannot load a project's icon set.
The page has print rules: light colours, no controls.

## Design discovery

How the installing session finds the project's design (SKILL.md step 2). Search in this order and stop reading a source when it has what you need;
record where each value came from.

1. **CSS custom properties.** `git ls-files | grep -i -E "(token|theme|variables|vars|colors?|palette)\.(css|scss|less)$"`, then
   `grep -rIn --include=*.css --include=*.scss -E "^\s*--[a-z0-9-]*(color|primary|accent|surface|bg|background|text|border|radius|font)" . | head -60`.
   Read the `:root` block for light and the dark overrides: `@media (prefers-color-scheme: dark)`, `.dark`, `[data-theme="dark"]`, `light-dark()`.
2. **Tailwind and similar.** `tailwind.config.*` (`theme.extend.colors`, `borderRadius`, `fontFamily`, `darkMode`: `class` or `media`), `theme.json`, `postcss` themes, `components.json` (shadcn) with its `globals.css` variables.
   Classes such as `h-9 px-4 rounded-md text-sm` resolve with Tailwind's scale: h-9 is 36px, px-4 16px, rounded-md 6px, text-sm 14px, rounded-xl 12px.
3. **SCSS and Material theme files.** `_theme-colors.scss`, `$primary` variables, `mat.define-theme`, `createTheme()` (MUI), Bootstrap `_variables.scss`.
4. **Design-token JSON.** `tokens.json`, Style Dictionary output, Figma token exports. Prefer the semantic layer (`color.action.primary`) over raw palettes.
5. **Design docs.** `docs/design*`, `design-guidelines`, a component inventory, Storybook stories.
6. **`AGENTS.md` / `CLAUDE.md`** design rules (a mandated radius, font, colour source).
7. **The app's global stylesheet and `index.html`**: font links, `@font-face`, base font size.
8. **One or two real components** (a button, a card, an input) to read heights, paddings, radius, weight, shadow and focus style, when no token covers them.

**Mapping rules**

- primary: the main action colour (buttons, links). accent: the second brand colour or the warning-like highlight. success and error: the status colours.
  surface: the page background. card: the raised surface (cards, dialogs). text: the body text colour. If the project names `muted` or `border`, set `onSurfaceVariant` or `outlineVariant`.
- Resolve `var()` chains and `rgb(var(--x))` triplets to a final colour. Write `#hex` where possible so the contrast check can run.
- Dark mode present in the project: write both objects. Absent: `"dark": null` and say so. Dark-only product: `"light": null`.
- Fonts: the first family of the project's stack is the target. A local file in the repository becomes `fonts.files`. A hosted font is fetched as files only on the owner's yes (SKILL.md step 2.3); otherwise it becomes the nearest system stack, and the table says "system stack instead of X".
- Components: read heights as fixed `height`/`min-height`; paddings as the horizontal padding; keep the project's radius even when it is 0 (a square-cornered product gets square buttons: set `button.radius` to `0`).
- Show the table (SKILL.md step 2.5): token, light, dark, source. Ask only about missing or ambiguous values.
- Verify (SKILL.md step 7.4): open the page beside the project's UI, in both modes when both exist; with a browser tool, compare computed styles of one button, chip, card and input, and report differences that stay (for example fixed line heights, icon sets).

## Scripts and options

All scripts find the project root as the parent of the folder they sit in (`scripts/..`), and read `docs/todos/board.config.json`.
They use only Node (18 or newer) and `git` (read-only commands). Exit status 0 is success; 1 is a failed check or a failed build;
2 is a usage error. `--out` (board and watch) must name a file inside the project; the sidecar `board.live.js` is written next to it.

| Command | What it does |
|---|---|
| `node scripts/build-todo-index.mjs` | Rewrites links to todo files so they name the todo's current folder, regenerates the README index block, and prints problems (exit 1 if any). |
| `node scripts/build-todo-index.mjs --check` | The same checks, writes nothing. Used before a commit or in CI. |
| `node scripts/build-todo-index.mjs --dry-run` | Writes nothing; lists the Markdown files (and the README) that a plain run would change, with the number of links. A plain run prints how many files it changed. It rewrites todo links in `docs/**/*.md` and the root `*.md`, not only in `docs/todos`. |
| `node scripts/check-board-page.mjs [FILE]` | Parses every inline script of a generated page and the data block. Portable; needs no browser. |
| `node scripts/build-todo-board.mjs [--out FILE] [--live]` | Writes the board page (default `docs/todos/board.html`). `--live` adds a poller and writes the sidecar `board.live.js` next to the page. |
| `node scripts/watch-todo-board.mjs [--interval N] [--out FILE] [--once] [--serve [PORT]]` | Builds once, prints the board URL, then polls every N seconds (default 3, minimum 1) and rebuilds on change. `--once` builds and exits. `--serve` also serves the project folder at `http://127.0.0.1:PORT/` (default 8765) to this computer only, and prints that URL instead of the `file://` one: use it when `theme.fonts.files` point outside `docs/todos`. It never serves hidden files or folders. It cannot be combined with `--once`. Ctrl+C stops it. |

Watch signature: the name, mtime and size of each todo file; mtime and size of `owner-decisions.json`, `board-notes.json`,
`board.config.json`; the object ids of every branch whose name starts with `claimBranchPrefix` right after `refs/heads/` or `refs/remotes/<remote>/`, and of the main branch;
and `HEAD`. A change is confirmed after 400 ms, so a two-step save builds once. Build errors are printed and the watcher keeps running.

**Reload.** A page built with `--live` loads `board.live.js` every 2 seconds by adding a script tag (a page opened from a file
cannot `fetch`); the sidecar sets `window.__boardBuild`. A different value means a newer build, and the page calls
`location.reload()`. It does not poll while the tab is hidden or the time slider is playing. The hash (tab, open todo, step) survives.

## States and columns

State comes from the folder, then the board refines it into five columns:

| Column | Rule |
|---|---|
| In progress | in `ongoing/` (or claimed on a branch) and not an unclaimed owner todo |
| Needs the owner | in `ownerTodos` and either ready to start or in `ongoing/` without a claimant |
| Ready to start | in `ready/` and every dependency is in `done/` |
| Waiting on others | in `ready/` with a dependency that is not done (or has no file) |
| Done | in `done/` |

## How claims are detected

1. Read the todo files on the checkout (normally the main branch's): folder = state.
2. List local branches and remote-tracking branches (`git for-each-ref refs/heads/ refs/remotes/`). Keep those named
   `<claimBranchPrefix><ID>-<anything>` (local names; for remote ones the `origin/` part is stripped), where `<ID>` matches `idPattern`.
   A branch that exists locally and remotely counts once, with the newer tip.
3. For each one, list `docs/todos/` in that branch (`git ls-tree`) and look for `ongoing/<ID>-*` or `done/<ID>-*`; read that file
   (`git show`) and take **Claimed by** from it.
4. A todo that is `ready` on the checkout and has an `ongoing` file on a claim branch is shown In progress ("on branch ...").
   A todo already in `done/` on the checkout is not touched. The claimant is the name before `[`; the card also shows the last commit
   subject and date of the newest claim branch. "Since": the commit that added the file to `ongoing/` on the main branch, else the
   first commit of the branch beyond the main branch.
5. A claim branch whose file is in `done/` with no claimant shows "finished, awaiting merge". Different claimants on several
   branches of one todo show "claimed twice".

Nothing is fetched, and nothing in the repository is modified. A branch that exists only on a remote you have not fetched is invisible.

## How the history is read

Needs a git repository that is not shallow, with the main branch (or `origin/<main>`) and a first-parent history.

1. `git log --first-parent --reverse <main> -- docs/todos/{ready,ongoing,done} docs/todos/owner-decisions.json` lists the
   candidate commits (squash and merge-commit workflows both work).
2. For each commit, `git grep` over the three folders reads only the table rows `ID`, `Depends on`, `Size`, `Claimed by` and the
   title line of each file; the same `parseTodo` turns them into todos. One `git cat-file --batch` reads `owner-decisions.json` at each commit (open and answered counts).
3. A commit becomes a step only when it changed what the board shows: the set of todos and their folders, a title, a size, a
   dependency cell, or the decision counts. The last step is always Now: the live board, including claims on branches. If the last commit already equals today's board it is the Now step.
4. In old steps a todo is in progress only when its file is in `ongoing/` (claims on branches are not in old commits), and today's `ownerTodos` list decides which todos wait on the owner.
5. A time-slider needs at least 2 steps. Hidden, with a banner warning, when: not a git repository; no commits; the main branch is
   missing; the repository is shallow; or the log cannot be listed. Commits that cannot be read are skipped, with a warning.
6. The page holds the history compactly: a table of every id that ever existed; for each step one letter per id (`d` done,
   `p` in progress, `o` needs the owner, `r` ready, `w` waiting, `-` not there), and a title, size or dependency list only where it changed.

## URL hash

| Hash | Opens |
|---|---|
| `#questions`, `#board`, `#graph` | the tab (`#questions` exists only when `ownerDecisions` is on) |
| `#todo=T3` | the detail panel of todo T3 on top of the current tab |
| `#board&t=abc1234`, `#graph&t=...`, `#questions&t=...`, `#todo=T3&t=...` | the same, at a past step |
| `#t=abc1234` | change the step, keep the tab |
| `t=now` or no `t` | Now |

`t` is the short commit id shown in the step label (4 to 7 leading characters). An unknown or ambiguous `t` shows Now with a note.
Stepping rewrites the current history entry, so Back does not walk through steps. Keyboard: tabs use Left, Right, Home, End; the
slider uses arrow keys, Home, End; graph boxes take focus (arrow keys move between neighbours, Enter selects, Enter again opens
details, Escape clears); Escape closes the panel; focus returns to what opened it.

## Checks

`build-todo-index.mjs --check` fails (exit 1) on: a file with no `ID` row; an id that does not match `idPattern`; a file name that
does not start with its id; a `Status` that differs from the folder; a duplicate id; a dependency on an id that has no file;
a Depends on cell with text that is not todo ids; a dependency cycle (each cycle is reported once as `A -> B -> A`); a link to a todo file that points at the wrong folder, or at a
todo that does not exist; a README index that is out of date or missing; a config file that is not valid. Warnings that do not fail the check (printed as `WARNING:`; the board shows them in its banner): a decision whose `affects` names a todo with no file, and a claim
branch whose todo has no file in this checkout (the todo must be committed on the main branch first). The board script
shows the file-level problems, the unknown dependencies and cycles as warnings in the page banner instead of failing.

Link rewriting covers `docs/**/*.md` and the root `*.md` files: inline links and reference definitions, not links inside fenced
code or inline code, and a link outside `docs/todos` only when its target path points into `docs/todos` or names a `todo(s)/` folder.

## Layouts

All git commands run in the project root and use shared repository data, so one code path serves:

- **Ordering of ids.** Ids sort by the position of their track in `tracks`, then by the last run of digits (so `PROJ-12` sorts as 12, not -12), then by text.
- **Plain clone**, one checkout: claims are branches in the same repository; the history is the main branch's.
- **Bare repository with worktrees** (`git worktree add -b todo/T3-x T3-x main`): run the scripts in the main worktree. Branches of
  every worktree are visible; no remote is needed.
- **No history** (new repository, shallow clone, branch missing): the board still builds; the slider is hidden with a warning; claims still work when branches exist.
- **Not supported:** a project that is only a subfolder of a larger repository (claims and history are off, with a warning).
