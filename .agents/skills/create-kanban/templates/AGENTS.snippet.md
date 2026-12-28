<!--
Instructions for the session that installs this text (delete this comment when you paste it):
- Replace every {{...}} placeholder: {{MAIN_BRANCH}} the main branch name, {{CLAIM_PREFIX}} the claim branch prefix (default todo/),
  {{EXAMPLE_ID}} an id from the first track (T3), {{WHO_MERGES}} "the manager (<name>)" or "whoever merges", and the commands
  (node scripts/... lines) in the project's run-command style (npm run board, make board, ...).
- Keep every <...> as written: <ID>, <slug>, <name>[<session id>] are for the reader of the agreement.
- Keep the "Git layout" subsection only for a bare repository with worktrees.
-->
## Working from the todos

The work is tracked as one file per todo in `docs/todos/{ready,ongoing,done}/`. The folder is the state. The board
(`docs/todos/board.html`, built by `node scripts/build-todo-board.mjs`) shows every todo, who has claimed it, what blocks it, and
the questions that wait for the owner. New todos start from `docs/todos/TEMPLATE.md`; `docs/todos/board.config.json` holds the
settings (id prefixes, tracks, main branch, claim branch prefix, theme).

1. **Create the todo on `{{MAIN_BRANCH}}` first.** A todo exists for the board only once its file is committed on `{{MAIN_BRANCH}}`; a claim branch for a todo that `{{MAIN_BRANCH}}` does not have is not shown.
2. **Pick** the next todo in `ready/` whose **Depends on** are all in `done/`. Skip a todo whose **Claimed by** row names someone else.
3. **One todo is one branch**, named `{{CLAIM_PREFIX}}<ID>-<slug>` (for example `{{CLAIM_PREFIX}}{{EXAMPLE_ID}}-add-login`), branched from `{{MAIN_BRANCH}}`.
4. **Claim it in the first commit** of the branch: move the file `ready/` -> `ongoing/`, set Status to `ongoing`, and set **Claimed by** to `<name>[<session id>]`. The board reads the claim from the branch, so work in progress shows before the merge.
5. **Release it in the last commit:** set Status to `done`, move the file `ongoing/` -> `done/`, and reset **Claimed by** to `None`. Tick the tasks and the acceptance criteria, and fill in Outcome.
6. After any move, run `node scripts/build-todo-index.mjs`. It regenerates the index in `docs/todos/README.md` and rewrites links to todo files (also in other Markdown files under `docs/` and in the root `*.md` files; `--dry-run` lists them) so they point at the todo's current folder. `node scripts/build-todo-index.mjs --check` must pass before you commit.
7. **After each merge, {{WHO_MERGES}} regenerates the board** (`node scripts/build-todo-board.mjs`, or leaves `node scripts/watch-todo-board.mjs` running). `board.html` and `board-notes.json` are gitignored.
8. **Let the rules decide.** When the written rules leave a question open, choose, record the question, options, choice and reason in the plan or an ADR, and carry on. Ask the owner only at the agent's safety limits: spending money, sending email or messages, creating accounts, credentials or secrets, accepting terms, or changing permission settings. Add each such ask as an entry in `docs/todos/owner-decisions.json` with options and a recommendation, name the todos it affects, and carry on with other todos. When the owner answers (on the board or in the file), record it there: set `answer`, `status` and `answeredOn`.

### Git layout (include only when the repository is a bare repository with worktrees)

- Do each todo in its own worktree, branched from `{{MAIN_BRANCH}}`. Edit, test and commit there. The `{{MAIN_BRANCH}}` worktree exists to receive finished work, so you enter it only to commit a merge.
- Name the worktree after its task as a slug (`<ID>-<slug>`). From the bare repository root, create worktree and branch together: `git worktree add -b {{CLAIM_PREFIX}}<ID>-<slug> <ID>-<slug> {{MAIN_BRANCH}}`.
- Commit as you go on the branch. When the checks pass, run `git merge --squash <branch>` in the `{{MAIN_BRANCH}}` worktree and commit. Then run the board script there, so the board reads the merged state.
