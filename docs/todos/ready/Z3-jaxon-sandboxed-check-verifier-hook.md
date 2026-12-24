# Z3: Wire Jaxon sandboxed `check.ts` verifiers and Fidelity audit into the permission pipeline

| Field | Value |
| --- | --- |
| ID | `Z3` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z1 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z3-jaxon-sandboxed-check-verifier-hook` |
| PR title | `feat(harness): wire sandboxed check.ts verifiers and CANNOT_ASSESS routing` |
| Size | M |
| PR | — |

## Goal

Run deterministic domain verifiers (`check.ts`) inside an OS-sandboxed Node child process (`--permission --allow-fs-read=<skillDir>`, `globalThis.fetch` disabled, 5-second timeout) as a `PermissionHook` in `@buildanagent/harness`. Map tri-state verdicts (`YES`, `NO`, `CANNOT_ASSESS`) fail-closed so `NO` hard-denies the call and `CANNOT_ASSESS` triggers `@buildanagent/sdk`'s `clarification_pause_v1` with the verbatim source span, paired with a deterministic Zero-Distortion Fidelity check before approval cards render.

## Context

- [Unified security boundary and handoffs](../../research/security-boundary/unified-security-boundary-and-handoffs.md): Gap 2 (Jaxon `check-runner.ts`, `verdict.ts`, `tamer.ts` patterns).
- [ADR 0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md): defines tri-state fail-closed abstention and non-overridable checks.
- `packages/harness/src/permissions/pipeline.ts` and `leases.ts` (from `Z1`): hook evaluation order and `requireCheckPass[]` lease enforcement.
- `packages/sdk/src/capabilities.ts`: existing `clarification_pause_v1` pause contract.

## Scope

**In scope:**

- Implement `runSandboxedCheck()` in `packages/harness/src/permissions/node.ts`, the Node-only `@buildanagent/harness/permissions/node` entry (the pattern of `memory/node.ts` and `@buildanagent/harness/memory/node`), executing a verifier module under `node --permission --allow-fs-read=<verifierDir>` with `globalThis.fetch` stripped, symlink escape rejection (`realpathSync` containment check), and strict 5,000 ms timeout.
- Implement `createVerifierHook()` in `packages/harness/src/permissions/verifier-hook.ts`, which stays portable by taking the runner as an option, mapping `NO` -> `{ decision: "deny", rule: "check:<id>" }`, `CANNOT_ASSESS` -> structured clarification pause trigger with verbatim span citation, and `YES` -> pass-through (feeding required check IDs into `Z1`'s `LeaseEvaluator`).
- Add deterministic numeric/unit/caveat fidelity helper (`checkProposalFidelity()`) in `packages/harness/src/permissions/fidelity.ts` to catch dropped caveats (such as `"Final Sale"`) or altered prices before approval cards render.
- Ship 3 offline fixture verifiers in tests (`no-fake-sale-30d`, `cart-budget-cap`, `resume-fact-citations-required`).

**Out of scope** (name the todo that covers it):

- Routing `NO` verdicts into Offense Board auto-benching (`Z8`).

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/permissions/node.ts` | (new) Node-only entry: Node `--permission` sandboxed `check.ts` runner with symlink containment and 5s timeout |
| `packages/harness/package.json` | Add the `./permissions/node` entry to `exports` and `publishConfig.exports` |
| `packages/gateway/test/portability.test.ts` | List `permissions/node.ts` in `nodeOnlyFiles` |
| `packages/harness/src/permissions/verifier-hook.ts` | (new) `PermissionHook` adapter routing `YES`/`NO`/`CANNOT_ASSESS` |
| `packages/harness/src/permissions/fidelity.ts` | (new) Deterministic numeric/unit/caveat parity check for proposals |
| `packages/harness/src/permissions/leases.ts` | Consume verified `YES` check IDs for `requireCheckPass[]` |
| `packages/harness/src/index.ts` | Export the verifier hook and fidelity helper (the runner is exported only from `./permissions/node`) |
| `packages/harness/test/permissions/check-runner.test.ts` | (new) Sandbox escape, timeout, tri-state, and fidelity tests |

## Steps

- [ ] Implement `packages/harness/src/permissions/node.ts` using `execFile` from `node:child_process` with `--permission --allow-fs-read=<resolvedDir>`, rejecting symlinks outside `<resolvedDir>`, disabling `fetch`, and parsing strict JSON `{ verdict: "YES" | "NO" | "CANNOT_ASSESS", reason, span? }`.
- [ ] Implement `verifier-hook.ts` with no `node:*` import (the caller passes `runSandboxedCheck` in), so the portable `./permissions` entry never imports `node.ts`, and so malformed output, non-zero exit, or timeout always fails closed as `CANNOT_ASSESS` or `NO` (never `YES`).
- [ ] Connect verified `YES` check IDs into `LeaseEvaluator` so `requireCheckPass[]` succeeds only when every named check returned `YES` in the current evaluation.
- [ ] Implement `fidelity.ts` to verify numbers, currencies, units, and required caveat tokens appear verbatim between raw evidence and proposal.
- [ ] Add fixture tests for `no-fake-sale-30d`, `cart-budget-cap`, `resume-fact-citations-required`, network/fs escape attempts, and timeout enforcement.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Verifier attempts `fs.readFileSync("/etc/passwd")` or symlink escape | Blocked by `--permission` / containment check; fails closed |
| Verifier attempts `fetch("https://example.com")` | Blocked (`fetch` removed); fails closed |
| Verifier hangs longer than 5,000 ms | Killed on timeout; fails closed (`CANNOT_ASSESS` with timeout reason) |
| Verifier returns `CANNOT_ASSESS` with verbatim DOM question | Hook emits clarification pause metadata instead of guessing |
| Verifier returns `NO` while Tier 3 lease would allow tool | Hard deny (`hooks` always run before leases) |
| Proposal drops `"Final Sale"` or alters `$89.99` to `$79.99` | `checkProposalFidelity()` rejects with exact mismatch report |

## Acceptance criteria

- [ ] Sandboxed verifiers cannot read outside their directory, write files, or access the network.
- [ ] Any missing, malformed, or timed-out check fails closed.
- [ ] `Z1` Tier 3 leases requiring `requireCheckPass[]` pass only when every required verifier returns `YES`.

## Tests

- `packages/harness/test/permissions/check-runner.test.ts` (minimum 12 cases covering `YES`/`NO`/`CANNOT_ASSESS`, fs/network escape attempts, symlink escape, timeout, malformed stdout, lease integration, and fidelity mismatches).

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
- `biome.json` (add `packages/harness/src/permissions/node.ts` to the `noRestrictedGlobals` exclusions only if it uses `process` or `Buffer` directly; keep pure helpers separate).

## Risks and open questions

- Confirm Node 22+ `--permission` flag syntax (`--permission` vs `--experimental-permission` depending on `.nvmrc` version) and test against the repo's exact `.nvmrc` Node version.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z3`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z3`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
