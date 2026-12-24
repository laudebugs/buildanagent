#!/usr/bin/env bash
# Create a todo's worktree next to the repo, branched from origin/main, and register its owner session.
#   scripts/worktree-new.sh feat/b2a-login-form [--session <session-id>]
# Folder name = branch name with "/" replaced by "-". Works in a bare-repo layout
# (run from <name>.git/main) and in a normal clone. Never touches your current branch.
set -euo pipefail

branch="${1:?usage: worktree-new.sh <type>/<short-description> [--session <id>]}"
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
      echo "usage: worktree-new.sh <type>/<short-description> [--session <id>]" >&2
      exit 2
      ;;
  esac
done

branch_re='^(feat|fix|docs|refactor|test|perf|build|ci|chore|spike)/[a-z0-9]+(-[a-z0-9]+)*$'
if [[ ! "$branch" =~ $branch_re ]]; then
  echo "branch must be <type>/<kebab-description>; type is one of: feat fix docs refactor test perf build ci chore spike" >&2
  exit 1
fi

top="$(git rev-parse --show-toplevel)"
if ! command -v node >/dev/null 2>&1 || [ ! -f "$top/scripts/worktree-write-request.mjs" ]; then
  echo "worktree-new: node and scripts/worktree-write-request.mjs are required to register worktree ownership" >&2
  exit 1
fi

git -C "$top" fetch origin main --quiet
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
