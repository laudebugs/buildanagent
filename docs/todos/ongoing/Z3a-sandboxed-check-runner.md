# Z3a: Run a check program in a restricted Node process

| Field | Value |
| --- | --- |
| ID | `Z3a` |
| Status | `ongoing` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z1 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z3a-sandboxed-check-runner` |
| PR title | `feat(harness): add a restricted runner for check programs` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z1` created the Node-only entry `@buildanagent/harness/permissions/node`, where the runner is exported.

## Goal

Run a check, a small program that judges one call, in a separate Node process with no network, no database and no files outside its own folder. The runner returns `YES`, `NO` or `CANNOT_ASSESS` with a reason, and says when the check itself is broken. This todo delivers the runner and its escape tests; `Z3b` connects it to the permission pipeline.

## Context

- [Unified security boundary and handoffs](../../research/security-boundary/unified-security-boundary-and-handoffs.md): Gap 2, the idea and its source.
- Jaxon, `packages/core/src/skills/check-runner.ts` at `3a98e04`: the process runner this one follows, with an allowlisted environment, JSON on standard input and a kill on timeout.
- [Node 22 permissions](https://raw.githubusercontent.com/nodejs/node/v22.x/doc/api/permissions.md): the flags, and the statement that they do not protect against malicious code.
- `packages/harness/src/permissions/node.ts`: only a re-export, so the runner gets a file of its own.

**What the owner decided on 2026-12-26:**

- The wall is Node's `--permission` flags, plus a small guard that switches off the network and database modules before the check loads. The docs say to run only checks you trust.
- The app supplies the facts a check judges. A check receives the call (its tool and input) and the app's evidence, and no user or session id.
- A check is a module that exports a function named `check`, which receives `{ call: { tool, input }, evidence }`.
- A check returns `{ verdict, reason, span? }`, where `span` is a quotation from the evidence. It gets at most 1 MiB of input and returns at most 64 KiB.
- A check can't send signals: the guard switches `process.kill` off.
- Of a check's failures, only a timeout counts as `CANNOT_ASSESS`; a check may also return that verdict itself. A crash, bad output or a folder that changed since startup means the check is broken, and `Z3b` refuses the call. The docs say that a change made before startup goes unnoticed.

## Scope

**In scope:**

- Start `node --permission` with read access to the check's folder and the guard file only, an empty environment apart from an allowlist, and a 5-second limit.
- Load a guard with `--import` that refuses the network modules (`net`, `http`, `https`, `http2`, `tls`, `dgram`, `dns`), `sqlite` and `inspector`, by `import`, `require`, `process.getBuiltinModule` and `process.binding`, removes `fetch`, `WebSocket` and `EventSource`, and switches `process.kill` off.
- Fingerprint every file in the check's folder at startup, refuse a folder that holds a symbolic link, and compare the fingerprint before each run.
- Return the verdict over a channel of its own, so a check that prints to the console can't spoil it.

**Out of scope** (name the todo that covers it):

- The permission hook, the list of checks and the lease connection (`Z3b`).
- The fidelity check of an approval card (`Z3c`).
- A wall against hostile code. Such a check needs an operating-system sandbox, which the owner did not choose.

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/permissions/check-runner.ts` | (new) Node-only runner, folder fingerprint and timeout |
| `packages/harness/src/permissions/check-guard.ts` | (new) The guard loaded before the check |
| `packages/harness/src/permissions/node.ts` | Re-export the runner |
| `packages/gateway/test/portability.test.ts` | List the two new files as `permissions/check-runner.ts` and `permissions/check-guard.ts` in `nodeOnlyFiles` |
| `packages/harness/test/permissions/check-runner.test.ts` | (new) Verdicts, failures and escapes |
| `packages/harness/test/permissions/fixtures/checks/` | (new) `no-fake-sale-30d`, `cart-budget-cap`, `resume-fact-citations-required` and one check for each escape |

## Steps

- [ ] Write the escape checks first, and see them succeed without the guard.
- [ ] Write the guard and the runner, and make the escape checks fail.
- [ ] Confirm that the built `dist/` guard loads, because the child process reads that file and not the source.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A check reads a file outside its folder, writes a file, or starts a process or a worker | The operation fails with `ERR_ACCESS_DENIED` |
| A check imports a network module, `node:dns` or `node:sqlite`, in each of the ways above | The import is refused |
| A check calls `fetch()` | It is undefined |
| A check calls `process.kill()`, on the app's process or any other | Refused |
| A check gets more than 1 MiB of input or returns more than 64 KiB | The result says the check is broken |
| A check looks for the user or the session in its input | It finds only the call's tool and input and the app's evidence |
| A check returns `CANNOT_ASSESS` itself | The result is that verdict, with its reason |
| A check that catches the error of a refused operation and returns a verdict | The verdict counts, because the check did not get out |
| A check runs longer than 5 seconds | The process is killed and the result is `CANNOT_ASSESS`, with the timeout as the reason |
| A check throws, exits early, or returns something other than the three verdicts | The result says the check is broken |
| A file in the folder is changed, added or removed after startup | The result says the folder changed, and the check doesn't start |
| The folder holds a symbolic link | The runner refuses the folder at startup |
| A check prints text to standard output | The verdict is unaffected |
| The app's environment holds a secret | The check can't see it |
| A check in TypeScript inside `node_modules` | Node refuses it, so the check is broken; the docs ask for JavaScript there |

## Acceptance criteria

- [ ] Each escape in the table fails on the Node version in `.nvmrc` and on Node 24.
- [ ] No failure of a check gives `YES`.
- [ ] The README says that the wall stops accidents and not hostile code, and that a change before startup goes unnoticed.
- [ ] The portable `./permissions` entry imports neither new file.

## Tests

At least 20 cases in `check-runner.test.ts`: the three verdicts, every row above and a run of each fixture check. They start real Node processes and make no network call.

## Verification

```sh
pnpm check
pnpm check:todos
pnpm check:links
pnpm check:deps
pnpm check:ids
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/harness/README.md` and `llms.txt` (`--write`).
- `biome.json`, only if a new file uses `process` or `Buffer` directly.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

**The owner still has to decide,** before the build: the runner's public names, options and result; its environment; the time limit; what happens on a runtime where the wall doesn't hold; and what the guard switches off beyond the scope above.

**What a prototype showed on 2026-12-26,** on Node 22.18.0, 22.19.0, 22.21.1, 24.19.0 and 25.2.1:

- `process.kill` can be switched off, by every way to reach it.
- A guard limited to the scope above leaves ways around it. The network stays open through `module.registerHooks()` and through `process.stdout.constructor`, which is a network socket when output is a pipe. `process._kill`, `process._debugProcess` and `os.setPriority()` still reach the app's process. `node:trace_events` writes a file on some versions, and a pipe's own handle creates one, in spite of the flags.
- A wider guard closed all of these on Node 22.18.0, 22.19.0, 24.19.0 and 25.2.1. A check can still forge its own verdict, because it shares a process with the code that reports it.
- Bun 1.4.4 ignores the flags without an error. Node 20 refuses them.

A check can change between the fingerprint and the start of the process, so the folder belongs where the agent can't write.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z3a`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z3a`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
