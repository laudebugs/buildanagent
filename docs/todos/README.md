# Todos

The work board. **One todo is one pull request**, squash-merged into `main` ([AGENTS.md, Git](../../AGENTS.md#git)). The folder is the state.

| Folder | Meaning |
| --- | --- |
| [`ready/`](ready/) | Not started. Work may begin only if every `Depends on` is in `done/`. |
| [`ongoing/`](ongoing/) | Claimed. A PR is open, or required acceptance is still outstanding. |
| [`done/`](done/) | Delivered and verified for the stated scope. Keep results and limits; do not reuse old results as proof of new checks. |

## The folder is the state and the PR is the lock

- File: `<ID>-<kebab-slug>.md`. Copy [TEMPLATE.md](TEMPLATE.md). IDs are a letter per plan or round plus a number (`B4`); split with a suffix (`B4a`, `B4b`, or `L12g1`).
- The `Status` field must equal the folder. An **On hold** or **Deferred** banner at the top of a todo overrides `Depends on`: leave the todo alone until the owner lifts the hold, even when every dependency is done. A folder name never clears a gate.
- **Claim by PR and lock helper.** Run `node scripts/todo-claim.mjs claim <ID>` (which checks other worktrees, branches, and the atomic lock log under `.git/worktree-locks.jsonl` before moving `ready/` -> `ongoing/` and setting `Status` to `ongoing`), commit, and open a draft PR. Your last work commit moves the file `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish <ID>`) and adds an **Implementation Record**.
- `Depends on` is the only record of ordering, written as comma-separated bare IDs (`B1, N1`) or `None`. There is no `Blocks` row.
- **The board is derived.** `pnpm todos` (`node scripts/check-todos.mjs --board`) prints it. Never commit a static board: it would change in every PR that moves a todo and make open PRs conflict.
- **Plans name their todos by ID**, such as `` `B4` ``, never by a link into `ready/`, `ongoing/` or `done/`, for the same reason. A todo's plan is the first plan its `Plan` row links. `node scripts/check-todos.mjs --plan <slug>` prints one plan's todos with their state and file.
- `pnpm check:todos` (`node scripts/check-todos.mjs`) fails on: status not matching folder, duplicate ID, unknown dependency, a cycle, a done todo that depends on an unfinished one, a `Blocks` row, or a plan that links into a state folder.
- If work stops, close the PR. The todo stays in `ready/` on `main`.
- Todos must be low-level enough to execute: exact paths, signatures, edge cases, and the literal verification commands.

## IDs

`S` [SDK references](../plans/sdk-references.md), `C` [SDK comparison](../plans/sdk-comparison.md), `K` [agent skills](../plans/agent-skills.md), `G` [build guides](../plans/build-guides.md), `P` [implementation plans](../plans/implementation-plans.md), `H` and `R` [build guides](../plans/build-guides.md) (Hacker News research and re-verification), `X` [CI](../plans/ci.md), `B` [build our SDK](../plans/build-sdk.md), `N` [build our harness](../plans/build-harness.md), `A` [build our agent](../plans/build-agent.md) (the triage agent, deferred by [ADR 0032](../decisions/0032-personal-coding-agent-first.md)), `W` [build the coding agent](../plans/build-coding-agent.md), `F` [build the agent platform](../plans/build-agent-platform.md), `E` [close the SDK gaps](../plans/close-sdk-gaps.md), `U` [agent UI research](../plans/build-guides.md#4d-research-how-agent-uis-are-built-u1-added-2026-11-18), `T` [the textbook](../plans/build-book.md) (the book at `apps/manual`; its research todos are U18–U21), `Q` [code quality](../guidelines/README.md#known-gaps) (the checks the guidelines require), `L` [publish and docs](../plans/publish-and-docs.md) (npm releases and the two Cloudflare sites), `Z` [security and browser boundary](../plans/security-and-browser-boundary.md) (shared zero-trust runtime: HTTP/browser policy rules, bounded capability leases, Jaxon sandboxed verifiers, shell-agnostic browser boundary with CEF 156 Hybrid Views as primary desktop shell plus Electron and optional Chrome Side Panel adapters, Say-Do gate, Ed25519 receipts, and Offense/Taste loops). A letter suffix (`S3a`, `S3b`) splits a round into todos.
