# Todos

Each unit of work is one Markdown file in one of three folders. The folder is the state of the todo.

| Folder | Meaning |
| --- | --- |
| `ready/` | Written down, not started. It is startable when every todo in its **Depends on** row is in `done/`. |
| `ongoing/` | Someone has claimed it and is working on it (or it waits for a person to act). |
| `done/` | Finished and merged into the main branch. |

## Rules

- New todos start from [TEMPLATE.md](TEMPLATE.md). The file name is `<ID>-<kebab-slug>.md`, and the ID must match `idPattern` in [board.config.json](board.config.json).
- The **Status** row of the table must equal the folder. `node scripts/build-todo-index.mjs --check` fails when it does not.
- **One todo is one branch**, named `<claimBranchPrefix><ID>-<slug>` (the default prefix is `todo/`), for example `todo/T3-add-login`.
- **Claim a todo in the first commit of its branch:** move the file from `ready/` to `ongoing/`, set Status to `ongoing`, and set **Claimed by** to `<name>[<session id>]`. Skip a todo whose **Claimed by** names someone else.
- **Release it in the last commit:** set Status to `done`, move the file to `done/`, and reset **Claimed by** to `None`.
- After every move, run `node scripts/build-todo-index.mjs`. It regenerates the index below, and it also rewrites links to todo files in the other Markdown files under `docs/` and in the root `*.md` files, so that each points at the todo's current folder. `node scripts/build-todo-index.mjs --dry-run` lists the files it would change without writing anything.
- The board is [board.html](board.html) (gitignored). Build it with `node scripts/build-todo-board.mjs`, or keep `node scripts/watch-todo-board.mjs` running so it follows the work.
- A decision that only the owner can make goes into [owner-decisions.json](owner-decisions.json), not into a chat. The board shows an answer box for every open one.

## Index

The block between the markers is generated. Do not edit it by hand; everything outside the markers is yours.

<!-- todo-index:start -->
<!-- todo-index:end -->
