# Z4: Add `interactive_handoff_v1` pause kind and scaffold shell-agnostic `@buildanagent/browser-boundary` core

| Field | Value |
| --- | --- |
| ID | `Z4` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-covering-chrome-side-panel-cef-and-electron) |
| Depends on | Z1, Z2 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4-interactive-handoff-pause-and-browser-boundary-core` |
| PR title | `feat(browser-boundary): add interactive_handoff_v1 pause and shell-agnostic broker core` |
| Size | M |
| PR | — |

## Goal

Add the **`interactive_handoff_v1`** pause kind to `@buildanagent/sdk` (for login, 2FA/OTP, passkeys, payment, and anti-bot challenges) and scaffold the new **`@buildanagent/browser-boundary`** workspace package containing the shell-agnostic `BrowserShellAdapter` contract, dual-partition router (`public` vs `auth`), OS-vault `KeyStore` adapter, blind CDP `Input.insertText` coordinator, `scrubSecrets()` snapshot redactor, and local JSON-RPC bridge protocol.

## Context

- [Chromium desktop browser shells and CEF](../../research/security-boundary/chromium-browser-shells-and-cef.md): defines `BrowserShellAdapter` so Chrome Side Panel (`Z5`), CEF `CEF_RUNTIME_STYLE_CHROME` (`Z6`), and Electron (`Z6`) share one security broker with zero spoofing.
- [ADR 0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md): prohibits UA/fingerprint spoofing and requires `interactive_handoff_v1` / `openExternal` for auth and anti-bot challenges.
- `packages/sdk/src/capabilities.ts` and `pauses.ts`: existing `approval_pause_v1` and `clarification_pause_v1` contracts.
- `packages/harness/src/credentials/egress-proxy.ts` and `scrub.ts`: host proxy and three-offset base64 scrubber to reuse directly.

## Scope

**In scope:**

- Add `interactive_handoff_v1` pause capability and typed payload (`reason: "login" | "mfa" | "payment" | "captcha" | "oauth" | "edge_block"`, `host`, `partition: "auth"`, `fallbackExternalUrl?`) to `@buildanagent/sdk`.
- Scaffold `packages/browser-boundary/` (`package.json`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `test/setup.ts`, `README.md`, `src/index.ts`) registered in `pnpm-workspace.yaml` and `.dependency-cruiser.json`.
- Implement `BrowserShellAdapter` interface, `BrowserBroker` (routing requests through `PermissionPipeline` + `Z1` HTTP rules + `Z2` closed cards), `redactBrowserSnapshot()` (built on `@buildanagent/harness` `scrubSecrets()`), `blindFillCredential()` (resolving secret handle via `KeyStore` strictly inside host memory and zeroing buffers), and typed loopback/stdio JSON-RPC bridge messages for out-of-process shells.
- Provide an in-memory `FakeBrowserShellAdapter` for deterministic offline conformance tests.

**Out of scope** (name the todo that covers it):

- Chrome MV3 Side Panel + Native Messaging shell implementation (`Z5`).
- CEF `CEF_RUNTIME_STYLE_CHROME` and Electron shell adapters (`Z6`).

## Target files

| File | Change |
| --- | --- |
| `packages/sdk/src/capabilities.ts` | Register `interactive_handoff_v1` pause kind |
| `packages/sdk/src/pauses.ts` | Support signing/resuming `interactive_handoff_v1` pauses |
| `packages/browser-boundary/package.json` | (new) `@buildanagent/browser-boundary` package manifest |
| `packages/browser-boundary/src/adapter.ts` | (new) Shell-agnostic `BrowserShellAdapter` interface and JSON-RPC wire types |
| `packages/browser-boundary/src/broker.ts` | (new) `BrowserBroker` enforcing egress allowlists, partition isolation, and `interactive_handoff_v1` |
| `packages/browser-boundary/src/redactor.ts` | (new) Snapshot redactor delegating to `scrubSecrets()` and stripping password/cookie fields |
| `packages/browser-boundary/src/testing/fake-shell.ts` | (new) Deterministic `FakeBrowserShellAdapter` for offline conformance suites |
| `packages/browser-boundary/test/broker.test.ts` | (new) Offline conformance suite verifying broker guarantees across partitions |

## Steps

- [ ] Add `interactive_handoff_v1` to `@buildanagent/sdk` (`capabilities.ts`, `pauses.ts`, `defaults.ts` hash if needed) and unit tests.
- [ ] Scaffold `packages/browser-boundary/` matching existing workspace package layout (`source` export condition per ADR 0050, `test/setup.ts` blocking non-loopback `fetch`, TSDoc on all exports).
- [ ] Implement `adapter.ts`, `broker.ts`, `redactor.ts`, and `testing/fake-shell.ts`, ensuring zero browser globals (`window`, `document`) and zero Electron/CEF/Chrome imports inside the core broker.
- [ ] Enforce that `readSessionReadySignal()` returns only `{ authenticated: boolean, cookieNames: readonly string[] }` and rejects any payload carrying cookie values or tokens.
- [ ] Enforce automatic `interactive_handoff_v1` escalation whenever a shell reports `status: 403` edge challenge, login wall, CAPTCHA/Turnstile/hCaptcha, or payment form.
- [ ] Run full conformance tests and add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Navigation to non-allowlisted host in `public` partition | Blocked with `EGRESS_HOST_BLOCKED`; shell `navigate()` never called |
| `blindInsertText()` requested on a host that does not match the secret's bound origin | Rejected with `SECRET_HOST_MISMATCH`; secret never resolved |
| Accessibility snapshot containing secret value, URL-encoded secret, or base64-encoded secret | Redacted cleanly via `scrubSecrets()` before returning to planner |
| `readSessionReadySignal()` accidentally returns a `cookieValues` field | Stripped/rejected by broker runtime validation |
| Shell reports `HTTP 403` / Akamai / Turnstile / hCaptcha page | Broker emits `interactive_handoff_v1` pause (never retries or spoofs headers) |
| Agent attempts to read DOM while `interactive_handoff_v1` is active | Blocked until human resolves handoff |

## Acceptance criteria

- [ ] `@buildanagent/browser-boundary` builds, typechecks, lints, and passes `pnpm check:deps` and `pnpm check:unused`.
- [ ] `BrowserBroker` enforces partition isolation, blind fill origin binding, snapshot scrubbing, and `interactive_handoff_v1` pausing with zero shell-specific dependencies.

## Tests

- `packages/sdk/test/interactive-handoff.test.ts` (minimum 5 cases covering pause emission, signing, and resume).
- `packages/browser-boundary/test/broker.test.ts` (minimum 12 cases covering allowlists, origin mismatch, 3-offset base64 snapshot scrubbing, blind fill isolation, 403/CAPTCHA handoff, and paused-DOM lockout).

## Verification

```sh
pnpm build
pnpm check
pnpm check:todos
pnpm check:links
pnpm check:deps
pnpm check:unused
pnpm check:ids
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/browser-boundary/README.md` and `llms.txt`.
- `AGENTS.md` (add `browser-boundary/` to Layout) and `.dependency-cruiser.json` / `knip.jsonc`.

## Risks and open questions

- Confirm whether `@buildanagent/browser-boundary` joins the fixed publish group immediately or starts private until `Z5` and `Z6` land (default: private until `Z5` and `Z6` conformance passes).

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
