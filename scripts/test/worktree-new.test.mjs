// Tests for scripts/worktree-new.sh: which branch names it accepts, and which commit the new worktree starts from.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT_FILES = [
  "scripts/worktree-new.sh",
  "scripts/worktree-write-request.mjs",
  "scripts/lib/worktree-locks.mjs",
  "scripts/lib/cli-flags.mjs",
];

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();

function commitFile(dir, name) {
  writeFileSync(join(dir, name), `${name}\n`);
  git(dir, "add", name);
  git(dir, "-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-q", "-m", `add ${name}`);
  return git(dir, "rev-parse", "HEAD");
}

/**
 * An `origin` repository and a checkout of it that, like a bare-repo layout, has no fetch refspec. The checkout holds
 * the scripts under test, and its origin/main is one commit behind origin's main.
 */
function staleCheckout(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "worktree-new-test-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = join(root, "origin");
  const checkout = join(root, "checkout");
  execFileSync("git", ["init", "-q", "-b", "main", origin]);
  commitFile(origin, "first.txt");
  execFileSync("git", ["clone", "-q", origin, checkout]);
  git(checkout, "config", "--unset-all", "remote.origin.fetch");
  for (const file of SCRIPT_FILES) {
    mkdirSync(join(checkout, file, ".."), { recursive: true });
    cpSync(join(REPO, file), join(checkout, file));
  }
  const newestOnOrigin = commitFile(origin, "second.txt");
  return { root, checkout, newestOnOrigin };
}

const worktreeNew = (checkout, ...args) =>
  spawnSync("bash", [join(checkout, "scripts/worktree-new.sh"), ...args], {
    cwd: checkout,
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: process.env.HOME, USER: "tester" },
  });

test("a todo branch, todo/<ID>-<slug>, gets a worktree", (t) => {
  const { root, checkout } = staleCheckout(t);
  const result = worktreeNew(checkout, "todo/B2a-login-form");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(join(root, "todo-B2a-login-form"), "rev-parse", "--abbrev-ref", "HEAD"), "todo/B2a-login-form");
});

test("a typed branch, <type>/<slug>, gets a worktree", (t) => {
  const { root, checkout } = staleCheckout(t);
  const result = worktreeNew(checkout, "docs/fix-links");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(join(root, "docs-fix-links"), "rev-parse", "--abbrev-ref", "HEAD"), "docs/fix-links");
});

test("a branch that is neither form is refused, and the message names both forms", (t) => {
  const { checkout } = staleCheckout(t);
  for (const branch of ["todo/b2a-login-form", "todo/B2a", "wip/thing", "Docs/Fix"]) {
    const result = worktreeNew(checkout, branch);
    assert.equal(result.status, 1, branch);
    assert.match(result.stderr, /todo\/<ID>-<kebab-slug>, or <type>\/<kebab-slug>/, branch);
  }
});

test("the worktree starts from origin's newest main even when the checkout has no fetch refspec", (t) => {
  const { root, checkout, newestOnOrigin } = staleCheckout(t);
  assert.notEqual(git(checkout, "rev-parse", "origin/main"), newestOnOrigin);
  const result = worktreeNew(checkout, "docs/fix-links");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(join(root, "docs-fix-links"), "rev-parse", "HEAD"), newestOnOrigin);
});
