---
name: create-kanban
description: Set up a kanban / todo board (a work tracker) in any git project, with todos as Markdown files in ready/ongoing/done folders, claims shown from branches, owner decisions with answer boxes, a dependency graph, a time slider over the main branch's history, a watch mode, and a look that follows the project's own design system (colours in light and dark, fonts, components). Use when the user wants a kanban or todo board or work tracker for a project, wants to follow work in progress (who has claimed what, on which branch), or wants todos as files with claims and owner decisions.
version: 1.4.0
updated: 2026-12-08
---

# create-kanban (version 1.4.0, 2026-12-08)

Installs a work tracker into the current git project. It is plain files plus Node scripts (Node 18 or newer, no packages, no network):

- `docs/todos/{ready,ongoing,done}/<ID>-<slug>.md`: one file per todo. The folder is the state.
- `scripts/build-todo-index.mjs`: regenerates the index in `docs/todos/README.md`, rewrites links to todo files, and `--check`s the todos.
- `scripts/build-todo-board.mjs`: writes `docs/todos/board.html`, one self-contained page (tabs: Questions for you, Todo board, Relationships; a detail panel per todo; claims overlaid from branches; a time slider over the main branch), styled from the project's own design.
- `scripts/watch-todo-board.mjs`: rebuilds the page when todos, claim branches or the owner's decisions change; the open page reloads itself.
- `scripts/check-board-page.mjs`: checks that a generated page parses (no browser needed).
- `docs/todos/board.config.json`: the one file with every project-specific setting, the design mapping included.

`$SK` below is the folder this SKILL.md is in: `~/.claude/skills/create-kanban` for a global install, or `.claude/skills/create-kanban` in a project that ships the skill. Its folders: `scripts/` (with `lib/`), `templates/` (TEMPLATE.md, README.todos.md, board.config.json, owner-decisions.example.json, board-notes.example.json, AGENTS.snippet.md, sample-todos/), and [reference.md](reference.md) (file formats, every config key, the design discovery rules, CLI options, URL hashes, how claims and history are read).

Follow the steps in order. Do not skip step 7 (verify): a board that was never opened is not finished.

## 1. Look at the project first

Run these in the project root; they set the defaults for step 3.

```bash
git rev-parse --is-inside-work-tree            # must print true; if not, ask whether to run `git init`
git rev-parse --is-bare-repository             # true only inside a bare repo (install in a worktree instead)
git worktree list                              # a "(bare)" line or several lines: bare repo with worktrees
git symbolic-ref --short HEAD                  # the current or unborn branch name (works before the first commit)
git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null   # the remote's default branch, when there is a remote
git branch -a | head -20; git config init.defaultBranch
git rev-parse --is-shallow-repository          # true: the history slider will be hidden (say so)
ls; ls docs docs/todos 2>/dev/null             # an existing docs/todos? then ask before touching it
ls package.json Makefile AGENTS.md CLAUDE.md .gitignore 2>/dev/null
node --version                                 # 18 or newer
```

- **Main branch name** (a detached HEAD, or no commit yet, leaves `git branch --show-current` empty): use, in this order, the remote's
  default branch, the branch named `main`, `master`, `trunk` or `develop` that exists, `git symbolic-ref --short HEAD` (the unborn
  branch of a new repository), then `init.defaultBranch`. Propose the result in step 3; do not guess silently.
- The scripts sit in `<project root>/scripts/` and the todos in `<project root>/docs/todos/`. The root is the top of the git
  repository (in a bare layout: the top of the worktree). A project that is only a subfolder of a bigger repository gets a board
  without claims and history (a warning says so).
- If `docs/todos/` already holds todo files, stop and ask: adopt it (add only config, scripts and ignore lines) or use another folder.

## 2. Discover the project's design (do this before asking about colours)

The board must look like the product it tracks. Derive the theme from the project; do not ask for colours you can read.

1. **Search in this order** (details and commands in [reference.md](reference.md#design-discovery)): CSS custom-property files
   (`tokens.css`, `theme.css`, `variables.css`, `:root` blocks); Tailwind or other config (`tailwind.config.*`, `theme.json`);
   SCSS and Material theme files; design-token JSON; `docs/design`, design-guidelines folders; `AGENTS.md` / `CLAUDE.md` design rules;
   the app's global stylesheet and `index.html` font links; a component library's theme (Material, Radix, shadcn, Bootstrap, MUI).
2. **Colours, per mode.** Read primary, accent (secondary), surface (page background), card (raised surface), text, success, error, and
   border/muted if defined, for light and for dark when the project defines both (`prefers-color-scheme`, `.dark`, `[data-theme]`,
   `light-dark()`, Tailwind `dark:`, separate token files). Map them onto the 8 base tokens per mode: `primary`, `onPrimary`,
   `accent`, `success`, `error`, `surface`, `card`, `text`.
   - Both modes exist: ship both. The board follows the system setting and shows a Light / Dark / System switch whose choice is kept under `storageKey`. If the project switches by a class or attribute, copy that convention into `theme.modeSwitch`.
   - One mode only: ship only that mode (`"dark": null`, or `"light": null` for a dark-only product). Do not invent the other. Say so.
   - Both modes but one incomplete: leave the missing keys out; the build derives them from the other mode and adjusts for contrast. List those in the table.
3. **Fonts.** Read body, heading and mono families, with their sizes, line heights and letter spacing. Map the weights onto
   `theme.type.weightBody` and `theme.type.weightHeading`: a design whose headings are 500 needs `"weightHeading": "500"`, because
   the default 700 looks heavier beside it.
   - **The project ships the font files** (`.woff2`, `.woff`, `.ttf`, `.otf`): reference them in `theme.fonts.files` by a path
     inside the project. The page gets an `@font-face` with a URL relative to `board.html`.
   - **The design names a font, but the project ships no files:** say so, then ask the owner whether to fetch them, naming each
     family, its source, its licence and its download size. Fetch nothing until the owner says yes. Prefer Fontsource
     (`npm pack @fontsource/<family>`), whose fonts are open-licensed. Copy only the weights and subsets the design uses, as WOFF2.
     Save them in the folder the app serves its fonts from (for example `public/fonts/`), so the board and the app share one copy.
     Put each family's licence file beside them.
   - **A font under the ITF Free Font License,** which Fontshare uses: that licence forbids subsetting or converting the font and
     committing it to a public repository. Tell the owner these limits before fetching one.
   - **The owner declines, or no open-licensed copy exists:** use the nearest system stack and say so.

   Never link a hosted font stylesheet (for example a Google Fonts `<link>`) unless the owner asks for one after hearing the cost
   below: every viewer's browser would then contact that host.
4. **Components.** Read how the project styles buttons (height, padding, radius, weight, size), chips and pills, cards (radius, border,
   shadow, padding), inputs, tabs, focus ring, side panels, plus corner radius and density. Look at one or two real components or the
   library's theme. Map them onto `theme.components`, `theme.radius`, `theme.density`, `theme.type`. Keys and defaults: reference.md.
5. **Show the mapping once**, as one short table, and ask only about values that are missing or ambiguous:

   | Token | Light | Dark | Where it came from |
   |---|---|---|---|
   | primary | `#0b57d0` | `#3b5bdb` | `src/styles/tokens.css` `--color-primary` |
   | font body | Acme Sans (local file) | same | `public/fonts/AcmeSans.ttf` |
   | button | 40px high, 6px radius | same | `components.css` `.btn` |

   Include every colour, font and component token you set, a row for each gap you filled by a derived value, and "default" for
   what you left alone.
6. **Contrast.** The build checks every pair the page uses in each mode (text 4.5:1; marks, borders and the focus ring 3:1; click
   targets at least 24px) and corrects a failing one, with a line in the page's warning banner. After the first build, open the folded banner and read those
   lines, tell the owner which colours were corrected and to what, and offer to put the corrected values in the config.
7. If the project has no design system at all (no tokens, no stylesheet worth reading), keep the neutral default theme and say so.

## 3. Ask the few questions that need an answer

One message, each question with a default, so "yes, defaults" is a complete answer. Do not ask what steps 1 and 2 answered.

| # | Question | Default |
|---|---|---|
| 1 | Project name (board header and title) | the repository folder name, in readable form |
| 2 | Todo id prefixes and their tracks (a track is a group with its own progress bar and filter) | `T` Engineering, `D` Design. Ids look like `T1`, `T2a`, `D3` |
| 3 | Main branch | what step 1 found |
| 4 | Layout: plain repository, or bare repository with worktrees | what step 1 found |
| 5 | Branch prefix for claims. Todo `T3` is worked on branch `<prefix>T3-<slug>` | `todo/` |
| 6 | Use owner decisions? (decisions only the owner can make, with options and a recommendation, answered on the board) | yes |
| 7 | The design mapping from step 2: correct anything? | as discovered |
| 8 | Who is the "manager" (regenerates the board after merges, records the owner's answers)? | nobody (optional) |

Also settle without asking unless unclear: `ownerLabel` ("the owner"; ask only if they call that person something else),
`sessionNames` (parallel Claude sessions or people; default empty), the run-command style (step 5).

If the user asks for a web font, tell them first: `theme.fontStylesheet` makes every viewer's browser contact that host, which leaks the viewer's IP address and the page's referrer to it. Offer a local font file or a system stack instead.

**Prefix rules.** A prefix is letters only. Ids are case-sensitive: with tracks `T` and `D` the ids are `T1` and `D3`, and a lower-case
prefix such as `t` gives ids `t1` (allowed, but then every file name, link and claim branch uses lower case: `todo/t3-x`). Several
letters are fine (`IC`, `DOC`). `idPattern` is derived from the prefixes; set it by hand only for another shape such as `PROJ-12`
(no capturing groups; see reference.md). `storageKey` is `<project-slug>-board-answers-v1`; it keeps the owner's answers and the colour-mode choice apart from other boards opened from files.

## 4. Install the files

From the project root:

```bash
SK=~/.claude/skills/create-kanban   # or the folder this SKILL.md is in
mkdir -p scripts/lib docs/todos/ready docs/todos/ongoing docs/todos/done
cp "$SK"/scripts/*.mjs scripts/
cp "$SK"/scripts/lib/* scripts/lib/
touch docs/todos/ready/.gitkeep docs/todos/ongoing/.gitkeep docs/todos/done/.gitkeep
cp "$SK"/templates/TEMPLATE.md docs/todos/TEMPLATE.md
cp "$SK"/templates/README.todos.md docs/todos/README.md     # if docs/todos/README.md exists: add the two markers by hand instead
cp "$SK"/templates/board.config.json docs/todos/board.config.json
printf '{\n  "managerNotes": [],\n  "ownerTodos": []\n}\n' > docs/todos/board-notes.json
```

Then:

1. **Write `docs/todos/board.config.json`** from steps 2 and 3 (Edit the file; keep valid JSON). Keys: `projectName`, `tracks`, `mainBranch`, `claimBranchPrefix`, `ownerLabel`, `ownerDecisions`, `managerName`, `sessionNames`, `storageKey`, `theme`. Leave `idPattern` out unless the id shape is custom.
2. **Owner decisions.** Yes: step 6 creates `owner-decisions.json` together with the samples. No: set `"ownerDecisions": false` (the Questions tab disappears) and create nothing.
3. **Ignore the generated files.** Append to `.gitignore` (create it; skip lines already there):
   ```
   docs/todos/board.html
   docs/todos/board.live.js
   docs/todos/board-notes.json
   ```
   Tracked: the todos, `board.config.json`, `owner-decisions.json`, `README.md`, `TEMPLATE.md`, the scripts.
4. **`board-notes.json` holds `ownerTodos`**: the ids of todos that wait for a person to act (sign off, buy, decide), not for other todos. They appear in the "Needs the owner" column. Edit the list by hand (`"ownerTodos": ["T4", "D2"]`) whenever the owner's to-do list changes. The file is gitignored, so it exists only on this machine and is lost on a fresh clone: tell the user, and offer to track it instead (delete its line from `.gitignore`, then commit it) when more than one person regenerates the board.
5. Outside the two `<!-- todo-index:... -->` markers, `docs/todos/README.md` is the user's. The index script rewrites links to todo files there and in other Markdown files too (`--dry-run` lists what it would change); the template says so.

## 5. Run commands

Add short commands in the style the project already uses; do not add a second style.

**package.json** (a `scripts` section exists; keep valid JSON; pnpm and yarn read the same keys):

```json
"todos": "node scripts/build-todo-index.mjs",
"todos:check": "node scripts/build-todo-index.mjs --check",
"board": "node scripts/build-todo-board.mjs",
"board:watch": "node scripts/watch-todo-board.mjs"
```

**Makefile** (one exists, and no package.json scripts): add with a real tab before each command, and list the names in `.PHONY`:

```make
todos:
	node scripts/build-todo-index.mjs
todos-check:
	node scripts/build-todo-index.mjs --check
board:
	node scripts/build-todo-board.mjs
board-watch:
	node scripts/watch-todo-board.mjs
```

**Neither:** the plain `node scripts/...` commands are the interface; write them in the AGENTS.md text. For a non-Node project the scripts still need Node, only for the tracker; say so. Offer (do not add unasked) a CI step that runs `node scripts/build-todo-index.mjs --check`.

## 6. Working agreement, samples, first build

**Working agreement.** Append `$SK/templates/AGENTS.snippet.md` to the project's `AGENTS.md` if it exists, else `CLAUDE.md`, else create `AGENTS.md`. The snippet marks its placeholders: replace every `{{...}}` and leave every `<...>`
(those are for the reader of the agreement). Keep the "Git layout" subsection only for a bare repository with worktrees. If the project already has a Git section, merge, do not duplicate.

**Until this step's samples are copied, the board has 0 todos.** The commands below create three sample todos (labelled "Sample",
so the board is not empty) and the sample owner decision. They use ids `T1`, `T2` (depends on T1) and `D1` (depends on T2), and are
renamed to the configured prefixes by the commands themselves. Set `P1` to the prefix of the first track and `P2` to the prefix of the
second (the first again when there is only one track):

```bash
P1=T; P2=D                                   # replace with the configured prefixes
if [ "$P1" = "$P2" ]; then N3=3; else N3=1; fi
ren() { sed -e 's/T1/@A@/g' -e 's/T2/@B@/g' -e 's/D1/@C@/g' -e "s/@A@/${P1}1/g" -e "s/@B@/${P1}2/g" -e "s/@C@/${P2}${N3}/g"; }
for state in done ongoing ready; do
  for f in "$SK"/templates/sample-todos/$state/*.md; do
    ren < "$f" > "docs/todos/$state/$(basename "$f" | ren)"
  done
done
# with owner decisions only:
ren < "$SK"/templates/owner-decisions.example.json > docs/todos/owner-decisions.json
```

(`sed -e` with these expressions behaves the same on macOS and Linux; on Windows run it in Git Bash.) The renaming covers the file names,
the ID row, the links to other todos (folder and file name), the headings, the Goal/Context/Tasks text, the SAMPLE comment, and the
decision's `affects` list and text. The samples: one todo in `done/`, one in `ongoing/` claimed by "Sample", one in `ready/` that waits on it.

**Now build and check.** Only after the samples exist:

```bash
node scripts/build-todo-index.mjs            # expect "3 todos, no problems, 1 file(s) changed"
node scripts/build-todo-index.mjs --check    # expect "3 todos, no problems" and exit status 0
node scripts/build-todo-board.mjs            # expect "Wrote .../docs/todos/board.html: 3 todos (1 done, 1 in progress, 0 owner, 0 ready, 1 waiting)"
```

## 7. Open the board and verify it

1. Open it: `open docs/todos/board.html` (macOS), `xdg-open` (Linux), `start` (Windows). Use the server instead in two cases:
   `theme.fonts.files` point outside `docs/todos`, or your browser tool will not open `file:` pages. Then run
   `node scripts/watch-todo-board.mjs --serve` and open the URL it prints. The server serves the project folder, so the font paths
   resolve. Give the user the URL.
2. Check the page parses, without a browser or shell quoting: `node scripts/check-board-page.mjs` (expect "page scripts: 3 checked, syntax ok").
3. Check what it shows: three todos (1 done, 1 in progress, 1 waiting); an arrow T1 to T2 to D1 on the Relationships tab; the Questions tab shows `Q-001` (with owner decisions); the claimed sample shows "Sample".
4. **Compare the look with the project.** Open the page and the project's own UI (a running app, a screenshot, or its stylesheet) and compare the page colours, button and chip shapes, card edges, input height and text sizes. With a browser tool, take screenshots in light and dark (emulate `prefers-color-scheme`), and click the Light / Dark / System switch. Without a browser tool, say so and compare the computed values from the config against the project's tokens. Report any difference you cannot remove (for example an icon set the board cannot use: it draws its own inline icons).
5. **Check that each font loaded,** not only that the CSS names it. After `await document.fonts.ready`, run `[...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family)`. Compare the list with the families in `theme.fonts` (body, heading, mono) and `theme.fonts.files`. A missing family fell back to the system stack, so check its path. Without a browser tool, tell the user this check was not run.
6. Open the warning banner at the top of the page (it is folded; its title gives the count). Contrast corrections: report them (step 2.6). A banner about the time slider is expected until the history is long enough (below). Any other warning is a setup problem to fix now.
7. **The time slider needs at least two steps.** A step is a commit on the main branch that changed the todos (or the decisions), and the live state counts as the last step. So commit the setup, then make a second commit that changes a todo (move one, edit a title), and the slider appears. One commit shows it only when the working tree differs from it (an uncommitted edit, or a claim on a branch).
8. Ask before committing. Stage named files, never `git add -A`: `docs/todos/`, `scripts/`, the ignore file, the run-command file, the AGENTS.md/CLAUDE.md change. Tell the user how to remove the samples: delete the three `*-sample-*.md` files and `Q-001`, then run `node scripts/build-todo-index.mjs`.

## 8. Following work in progress

Tell the user:

- **Claims come from branches.** A branch `<claimBranchPrefix><ID>-<slug>` (for example `todo/T3-add-login`), local or remote-tracking, whose copy of the todo file is in `ongoing/` with **Claimed by** filled in, makes the todo "In progress" even while main still has it in `ready/`. The card and the panel show the claimant (the name before `[session id]`), the branch, the claim date and the last commit. A branch whose file is in `done/` shows "finished, awaiting merge". Two claimants on branches of one todo show "claimed twice". **The todo file must already be committed on the main branch** before a claim branch can show it: a branch for a todo that main does not know is reported in the warning banner and `--check`, and shown nowhere else. Create todos on main first, then branch.
- **Filters on the Todo board.** A Columns row shows or hides each column (In progress, Needs the owner, Ready, Waiting, Done; "All" shows them all again), kept in that browser under `<storageKey>-columns`. A Track row and a search box narrow the todos inside the shown columns. Each track's progress card filters too: click its name to show only that track, and click it again to show all.
- **Time slider.** Above the Todo board and Relationships tabs: one step for each main-branch commit that changed the board; Back, Forward, Play (three speeds), a strip with the done count over time, "Back to now". Old steps show the files of main only; claims on branches show at Now. The step is in the URL: `#board&t=<short sha>`.
- **Watch mode.** `node scripts/watch-todo-board.mjs` (or `board:watch` / `board-watch`) polls every 3 seconds and rebuilds when a todo file, a claim branch, the main branch, HEAD, `owner-decisions.json`, `board-notes.json` or the config changes. It prints the board URL; the open page reloads itself. With `--serve [port]` it also serves the project folder at `http://127.0.0.1:8765/` (or the port given) to this computer only; hidden files and folders such as `.env` and `.git` are never served. Stop with Ctrl+C. Without it, rebuild by hand after each merge.
- **Colour mode.** With both modes the page has a Light / Dark / System switch, remembered in that browser.
- **Owner decisions.** Open ones appear in "Questions for you" with option buttons, a note box and "Copy my answers"; the owner pastes the copy to the manager (or edits `owner-decisions.json`), who records `answer`, `status: "answered"` and `answeredOn`.
- **Deep links:** `#todo=T3`, `#board`, `#graph`, `#questions`, plus `&t=<sha>` (reference.md).
- **Build in the main branch's checkout.** The board warns when the todo files come from another branch or a detached HEAD. In a bare-repository layout run the scripts in the main worktree: branches are shared, so no fetch is needed. In a plain clone with a remote, `git fetch` first to see claims pushed from other machines.

## 9. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Banner: "The history of main is incomplete or unreadable (a shallow clone ...)", no slider | `git rev-parse --is-shallow-repository` prints `true`. Run `git fetch --unshallow`. The rest of the board works. |
| Banner: "The repository has no commits yet" / "The branch X was not found" | Commit once, or set `mainBranch` to the real name (`master`, `trunk`). |
| No slider and no banner | Fewer than two steps (see 7.7). Commit another change to a todo. |
| A claim does not show | The branch is named `<claimBranchPrefix><ID>-<slug>` with an id that matches `idPattern` (case-sensitive: `todo/t3-x` does not match `T3`); the todo file exists on main; the file on the branch is in `ongoing/` (or `done/`) with **Claimed by** set. Check `git for-each-ref refs/heads/ refs/remotes/` and `git ls-tree -r --name-only <branch> docs/todos/`. Another machine's branch counts after `git fetch`. |
| "no ID in the table", "the ID X does not match idPattern", "file name does not start with X-" | The `ID` row must hold the id, the file must be `<ID>-<slug>.md`, and the id must match the config. A todo the board cannot read is skipped, with a warning. |
| `Status is "ready" but the folder is ongoing` | The Status row differs from the folder. The folder wins on the board; `--check` fails until you fix the row. |
| "the Depends on cell holds text that is not todo ids" | Only links and bare ids separated by commas, semicolons, slashes, spaces or "and" are read. Put prose elsewhere. |
| "depends on X, which has no todo file", "dependency cycle: A -> B -> A" | Fix the **Depends on** cell. Both are `--check` failures and board warnings. |
| "decision Q-1 affects X, which has no todo file" | A warning: fix the `affects` list in `owner-decisions.json`. |
| The board is stale | `board.html` is a snapshot: rebuild it or run the watcher. A page built without `--live` never reloads itself. |
| "claimed twice" | Two sessions have claimed one todo. Decide who keeps it. A resumed session with the same name does not count twice. |
| Typed answers or the colour-mode choice vanished | They live in that browser's localStorage under `storageKey`. Another browser or a cleared profile starts empty. |
| `--check` says a link "should be ../done/..." | A todo moved. Run `node scripts/build-todo-index.mjs` (`--dry-run` first to see which files change). |
| `--out` is refused | The page and its sidecar must stay inside the project. |
| The page is blank | Run `node scripts/check-board-page.mjs`, then look at the browser console and report the error. |

## Notes for the future session

- Do not edit the generated `board.html` or the block between the index markers. Edit the sources.
- Project settings go in `board.config.json`; do not edit the scripts for them. To update a project's copy to a newer skill version, re-copy `scripts/` (step 4) and re-run the checks.
- Never commit `board.html`, `board.live.js` or (unless the user chose to) `board-notes.json`.
- Keep answers to the user short: the path to the board, what the samples are, the design table, any warning.
