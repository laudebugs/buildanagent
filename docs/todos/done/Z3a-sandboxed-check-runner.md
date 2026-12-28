# Z3a: Run a check program in a restricted Node process

| Field | Value |
| --- | --- |
| ID | `Z3a` |
| Status | `done` |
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
| `packages/harness/src/permissions/check-entry.ts` | (new) The program that loads the check and reports its answer |
| `packages/harness/src/permissions/check-watcher.ts` | (new) The process that ends a check when its app is gone |
| `packages/harness/src/permissions/node.ts` | Re-export the runner |
| `packages/gateway/test/portability.test.ts` | List the new files `permissions/check-runner.ts`, `permissions/check-guard.ts`, `permissions/check-entry.ts` and `permissions/check-watcher.ts` in `nodeOnlyFiles` |
| `packages/harness/test/permissions/check-runner.test.ts` | (new) Verdicts, failures and escapes |
| `packages/harness/test/permissions/fixtures/checks/` | (new) `no-fake-sale-30d`, `cart-budget-cap`, `resume-fact-citations-required` and one check for each escape |

## Steps

- [x] Write the escape checks first, and see them succeed without the guard.
- [x] Write the guard and the runner, and make the escape checks fail.
- [x] Confirm that the built `dist/` guard loads, because the child process reads that file and not the source.
- [x] Add tests, TSDoc and a changeset (`pnpm changeset`).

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

- [x] Each escape in the table fails on the Node version in `.nvmrc` and on Node 24.
- [x] No failure of a check gives `YES`.
- [x] The README says that the wall stops accidents and not hostile code, and that a change before startup goes unnoticed.
- [x] The portable `./permissions` entry imports neither new file.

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

No question for the owner is open.

**What a prototype showed on 2026-12-26,** on Node 22.18.0, 22.19.0, 22.21.1, 24.19.0 and 25.2.1:

- `process.kill` can be switched off, by every way to reach it.
- A guard limited to the scope above leaves ways around it. The network stays open through `module.registerHooks()` and through `process.stdout.constructor`, which is a network socket when output is a pipe. `process._kill`, `process._debugProcess` and `os.setPriority()` still reach the app's process. `node:trace_events` writes a file on some versions, and a pipe's own handle creates one, in spite of the flags.
- A wider guard closed all of these on Node 22.18.0, 22.19.0, 24.19.0 and 25.2.1. A check can still forge its own verdict, because it shares a process with the code that reports it.
- Bun 1.4.4 ignores the flags without an error. Node 20 refuses them.

A check can change between the fingerprint and the start of the process, so the folder belongs where the agent can't write.

## Implementation Record

`createCheckRunner({ file, timeoutMs })` in `@buildanagent/harness/permissions/node` makes a runner for one check, and `run({ call, evidence }, { signal })` judges one call in a new Node process.

**Owner decisions, 2026-12-26,** beside those in Context:

1. The function is named `createCheckRunner()`. Its types are `CheckRunner`, `CheckRunnerOptions`, `CheckInput` and `CheckResult`, and a result's status is `verdict`, `broken` or `folder_changed`. Each check has a folder of its own. A bad path or a symbolic link throws `PermissionConfigError`.
2. A check sees only `TZ=UTC` and `LANG=en_US.UTF-8`, and an app can add nothing.
3. `timeoutMs` defaults to 5,000 and is at most 60,000.
4. A self-test when the runner is made tries the network, a file outside the folder and `process.kill`, and throws if any of them works.
5. The guard also switches off `module.registerHooks()`, the socket and the pipe behind `process.stderr`, `process._kill`, `process._debugProcess`, `os.setPriority()`, `node:trace_events` and Node's older names for the network modules.
6. A `span` must be word for word in one of the evidence's texts, or the check is broken.
7. The reason for a crash is a fixed sentence with the error's code, never the check's message. Without a code, it names JavaScript's built-in kind of error, such as `TypeError`.
8. What a check prints is dropped, and there is no setting for it.
9. An empty reason or `span` makes the check broken.
10. A folder put back as it was may run again. Links in it, or a `*` in its path, are refused at startup.
11. `run()` rejects only when the app aborts it.
12. A small watcher process ends a check when its app is gone, however the app ended.
13. `timeoutMs` covers the whole run, the reading of the folder included. When the time runs out there, the result is `CANNOT_ASSESS`.
14. A file named exactly `.DS_Store` is left out of the fingerprint, at any depth.
15. A folder that the computer can't read makes the check broken, not changed. Only a missing or replaced entry, or one that the runner refuses, counts as a change.
16. A `span` matches when both texts are the same after NFC normalisation.
17. An answer counts only when nothing in the check is still running. A forgotten step that fails, however late, makes the check broken, and a timer or a server left running leads to `CANNOT_ASSESS`.
18. A crash reason passes on any code of capitals, digits and underscores, the check's own included. The docs warn check authors about private data in one.
19. The runner supports Electron's main process.
20. Electron becomes a dev dependency with a CI job of its own, in a separate pull request after this one.
21. An Electron app whose `RunAsNode` fuse is off keeps being refused, with no option for another Node program.
22. The runner doesn't wait for work that doesn't keep Node running, such as a timer from `AbortSignal.timeout()` or after `unref()`. The README and the TSDoc say so, and that a check must await every step.

**What was built:**

- `check-runner.ts` starts the process, `check-guard.ts` loads first in it, and `check-entry.ts` calls the check. Input and report each have a pipe of their own.
- The self-test tries to load `node:net` and opens no connection.
- A run is killed on an abort and on a timeout. `check-watcher.ts` kills it when the app is gone, which it learns from the end of a pipe. It adds about 5 ms to a run, and about 13 ms to each of 20 runs at once.
- A guard's refusal has the code `ERR_ACCESS_DENIED`, as Node's own has.
- `check-programs.ts` says how to start Node. In Electron it sets `ELECTRON_RUN_AS_NODE`, which the guard removes again, and passes the programs as text, because a restricted process can't load them from `app.asar`.

**Electron, measured with 45.8.2 (Node 24.24.0) on macOS:**

- Without the variable, `process.execPath` starts a second copy of the app. With the `RunAsNode` fuse off, the variable is ignored and the same happens, so the runner asks Electron's inner module `electron_common_features` first. It throws when the fuse is off or the module doesn't say.
- Electron's `fs` read any app's `.asar` archive despite `--permission`, and `process._linkedBinding` led to the network and to `shell.openExternal`. The guard switches both off, and the self-test tries to read one harness file, which lies in the archive of a packaged app, and expects a refusal.
- All 93 escape attempts were refused, in an unpacked app and in a packaged one. An endless check ended after its app was killed.
- Since 2026-12-27 a CI job of its own repeats these measurements on Linux in real apps ([CI plan §3i](../../plans/ci.md#3i-the-check-runner-is-tested-in-a-real-electron-app-added-2026-12-27)), as decision 20 asks. The fixtures gained an attempt that reads a file in another app's archive, so they now hold 94.
- `utilityProcess` is no substitute when the fuse is off: it ignored `--permission` and `--import` in `execArgv`.

**Found in review and fixed:**

- An error in work that a check didn't wait for was lost, so a crashing check could give `YES`. The answer now waits until nothing in the process is still running.
- With no file descriptor left, `run()` rejected with a raw error. It now gives a result.
- An unreadable or huge file made `createCheckRunner()` throw a raw error. Files are now hashed piece by piece, and an error is wrapped with its cause.
- A new empty folder went unnoticed.
- A check's own `unhandledRejection` listener turned a late failure into `YES`. The check now runs with `--unhandled-rejections=strict`.
- An error on a pipe to the check or its watcher could be thrown into the app, because only the input pipe had a listener, and only once the watcher had started. Every pipe now has one from its start. Linux gives such an error when a process ends with unread data.
- A check's own `uncaughtException` listener hid a failure after the answer. The process now ends with an error.
- `v8.setHeapSnapshotNearHeapLimit()` wrote a file despite the flags, so the guard switches it off.
- A folder without read permission gave `folder_changed`. It now makes the check broken.
- The watcher stopped at the check's `close` and not at its `exit`, when the process id is already free.
- A `*` in the harness's own path opened files outside the check's folder, so it is refused.

**Tested:** 58 cases in `check-runner.test.ts` and 8 in `check-programs.test.ts`. The earlier 45 also ran on Node 22.19.0, 24.19.0 and 25.2.1 on macOS, and on Linux in CI. One case runs every escape attempt behind the wall and again in plain Node, where they get through. The built package was tried by hand, and Bun 1.4.4 was refused at startup. Windows is untested.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z3a`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z3a`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
