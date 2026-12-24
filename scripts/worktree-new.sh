#!/usr/bin/env bash
# Create a todo's worktree next to the repo, branched from origin/main, and register its owner session.
#   scripts/worktree-new.sh todo/B2a-login-form [--session <session-id>]
#   scripts/worktree-new.sh docs/fix-links     [--session <session-id>]
# Folder name = branch name with "/" replaced by "-". Works in a bare-repo layout
# (run from <name>.git/main) and in a normal clone. Never touches your current branch.
set -euo pipefail

usage="usage: worktree-new.sh (todo/<ID>-<slug> | <type>/<slug>) [--session <id>]"
branch="${1:?$usage}"
shift

session_id="${AGENT_SESSION_ID:-}"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --session)
      session_id="${2:?--session requires a value}"
      shift 2
      ;;
    *)
      echo "unknown option: $1" >&2
      echo "$usage" >&2
      exit 2
      ;;
  esac
done

# A todo's branch is todo/<ID>-<slug> with the ID as the todo file spells it, such as todo/B2a-login-form (AGENTS.md,
# "Git"). Work without a todo is <type>/<slug>, such as docs/fix-links.
todo_branch_re='^todo/[A-Z][0-9]+[a-z]?[0-9]?(-[a-z0-9]+)+$'
typed_branch_re='^(feat|fix|docs|refactor|test|perf|build|ci|chore|spike)/[a-z0-9]+(-[a-z0-9]+)*$'
if [[ ! "$branch" =~ $todo_branch_re && ! "$branch" =~ $typed_branch_re ]]; then
  echo "branch must be todo/<ID>-<kebab-slug>, or <type>/<kebab-slug> with type one of: feat fix docs refactor test perf build ci chore spike" >&2
  exit 1
fi

top="$(git rev-parse --show-toplevel)"
if ! command -v node >/dev/null 2>&1 || [ ! -f "$top/scripts/worktree-write-request.mjs" ]; then
  echo "worktree-new: node and scripts/worktree-write-request.mjs are required to register worktree ownership" >&2
  exit 1
fi

# Name both ends of the fetch: a bare-repo layout has no fetch refspec, so "git fetch origin main" would move only
# FETCH_HEAD and the worktree would branch from a stale origin/main.
git -C "$top" fetch --quiet origin '+refs/heads/main:refs/remotes/origin/main'
dest="$(dirname "$top")/${branch//\//-}"
git -C "$top" worktree add -b "$branch" "$dest" origin/main

if [ -z "$session_id" ]; then
  session_id="${USER:-agent}@${branch}"
fi

node "$top/scripts/worktree-write-request.mjs" \
  --register \
  --repo "$top" \
  --worktree "$dest" \
  --branch "$branch" \
  --owner "$session_id"

echo "worktree ready: $dest (owner: $session_id)"
echo "next: cd \"$dest\" and install dependencies there (they are per worktree)"
