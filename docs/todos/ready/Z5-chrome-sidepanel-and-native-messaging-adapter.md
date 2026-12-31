# Z5: Build optional Real Chrome Side Panel and Native Messaging adapter for `@buildanagent/browser-boundary`

| Field | Value |
| --- | --- |
| ID | `Z5` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4b7, Z4b8, Z4c2 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z5-chrome-sidepanel-and-native-messaging-adapter` |
| PR title | `feat(browser-boundary): add Chrome Side Panel and Native Messaging adapter` |
| Size | M |
| PR | — |

**Dependency note:** `Z4` was split on 2026-12-26. The adapter must pass the whole conformance suite: `Z4b1` starts it, `Z4b2` adds the broker, `Z4b3` adds passwords and frames, `Z4b7` adds handoffs, and `Z4c2` adds uploads. `Z4b4` and `Z4b8` add clicking, scrolling and typing.

## Goal

Implement the **Real Chrome / Chromium Side Panel + Native Messaging** `BrowserShellAdapter` in `@buildanagent/browser-boundary` so users browse retail, banking, and job sites in their actual installed Chrome or Chromium browser with 100% native compatibility, zero browser bundle bloat, and zero header/fingerprint spoofing while the local host process enforces the full blind security boundary.

## Context

- [Chromium desktop browser shells and CEF](../../research/security-boundary/chromium-browser-shells-and-cef.md): Shell B (optional / secondary zero-bundle architecture: `chrome.sidePanel` + length-prefixed Native Messaging JSON-RPC).
- [ADR 0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md): secondary zero-bundle shell alongside the primary C++ CEF 156 Hybrid Views shell (`Z6`, `Z6b`).
- `packages/browser-boundary/src/adapter.ts` and `broker.ts` (from `Z4b1`, `Z4b2`, `Z4b3`, `Z4b7` and `Z4c2`): `BrowserShellAdapter` contract and broker conformance suite.
- Frames (from `Z4b3`): a snapshot names the site of every frame around an element, as the browser itself reports it. A fill compares all of them at the moment it types. The adapter's own tests must show how it binds the typing to the page and the frame it compared, because the suite can pass by luck of timing. CDP's `Input.insertText` types into whatever has the focus, and a page can move the focus after the check. The owner decided on 2026-12-28 that the shell sets the value of the field it checked, in one step with the check. Builder's note: send the page `input` and `change` events afterwards, so that it notices the change. A page can change a password as it is typed, as `maxlength` does. The owner decided on 2026-12-28 that the shell compares the field with the password after it has typed. If they differ, it empties the field and reports an error. The contract also says that the error holds neither the password nor its length.

## Scope

**In scope:**

- Implement Chrome Native Messaging framing (`uint32LE` length-prefixed UTF-8 JSON with 1 MB hard message ceiling) in `packages/browser-boundary/src/shells/chrome-native-messaging.ts`.
- Implement `ChromeSidePanelAdapter` (`kind: "chrome-sidepanel"`) in `packages/browser-boundary/src/shells/chrome-sidepanel.ts` implementing the full `BrowserShellAdapter` contract: active-tab navigation within allowlisted hosts, `setDrawerState` (toggling/opening side-panel view), host-pushed `onVerifiedOriginChanged` from Chrome `tabs.onUpdated` (a report of every load, a reload of the same address included, before the call that caused it resolves or rejects), redacted accessibility snapshot capture, Trusted Side Panel approval cards (closed canonical fields), `blindUploadApprovedFile` (the broker's private copy, sent via `chrome.debugger` CDP `DOM.setFileInputFiles`), the obstacle field in the result of `navigate()`, `interactive_handoff_v1` user takeover prompts, and cookie-name-only `readSessionReadySignal()`.
- Provide a minimal reference MV3 extension manifest and side-panel bridge template (`packages/browser-boundary/examples/chrome-sidepanel/`) plus Native Messaging host manifest generator (macOS/Linux/Windows paths).
- Run the shared `BrowserShellAdapter` conformance test suite against `ChromeSidePanelAdapter` over an in-memory duplex stream.

**Out of scope** (name the todo that covers it):

- Primary CEF 156 Hybrid Views adapter (`Z6`) and reusable cross-platform C++ CEF host shell (`Z6b`).
- Retail-specific DOM scrapers (belong in consuming apps such as Harmattan).

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/shells/chrome-native-messaging.ts` | (new) Length-prefixed Native Messaging transport with 1 MB ceiling and framing validation |
| `packages/browser-boundary/src/shells/chrome-sidepanel.ts` | (new) `ChromeSidePanelAdapter` implementing `BrowserShellAdapter` |
| `packages/browser-boundary/src/shells/native-manifest.ts` | (new) Helper generating Chrome Native Messaging host manifest scoped to exact extension IDs |
| `packages/browser-boundary/src/index.ts` | Export Chrome Side Panel adapter and manifest helper |
| `packages/browser-boundary/test/chrome-sidepanel.test.ts` | (new) Offline framing, extension-ID allowlist, and broker conformance tests |

## Steps

- [ ] Implement `chrome-native-messaging.ts` with strict `uint32LE` header parsing, maximum frame cap (`1_048_576` bytes), request correlation IDs, and timeout cancellation.
- [ ] Implement `ChromeSidePanelAdapter` mapping every `BrowserShellAdapter` method over Native Messaging RPC while stripping cookie values and refusing `chrome://` or `file://` navigation.
- [ ] Implement `native-manifest.ts` requiring explicit `allowed_origins` (`chrome-extension://<id>/`) and refusing wildcard or empty origin lists.
- [ ] Run the full `BrowserBroker` conformance tests against `ChromeSidePanelAdapter` using a scripted in-memory Native Messaging peer.
- [ ] Add a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| Frame header claiming `> 1_048_576` bytes or `0` bytes | Rejected immediately before buffer allocation |
| Extension attempts to navigate to `chrome://settings`, `file:///etc/passwd`, or `javascript:` | Refused with `disallowed_scheme` |
| Native manifest generator called with empty or non-`chrome-extension://` `allowed_origins` | Throws validation error |
| Native Messaging peer disconnects mid-`interactive_handoff_v1` | Resolves as aborted/cancelled (never auto-approved) |
| Extension response includes extra `cookieValues` or raw `Authorization` header | Stripped and logged as redaction violation before reaching planner |

## Acceptance criteria

- [ ] `ChromeSidePanelAdapter` passes 100% of the shared `BrowserBroker` conformance suite offline.
- [ ] Native Messaging framing rejects oversized/truncated frames without throwing unhandled errors.
- [ ] Zero User-Agent, `Sec-CH-UA`, or anti-bot spoofing exists anywhere in the adapter or extension bridge.

## Tests

- `packages/browser-boundary/test/chrome-sidepanel.test.ts` (minimum 10 cases covering framing limits, partial chunks, disallowed schemes, manifest origin validation, disconnect fail-closed, and shared broker conformance).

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

- `packages/browser-boundary/README.md` (document Chrome Side Panel setup and Native Messaging registration).

## Risks and open questions

- Chrome MV3 service workers suspend after ~30s idle; Native Messaging ports keep the worker alive during active runs, and the adapter must handle transparent reconnect on idle wake without re-executing in-flight writes.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z5`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z5`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request, with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes
