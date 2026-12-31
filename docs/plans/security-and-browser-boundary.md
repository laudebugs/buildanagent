# Security and Browser Boundary Plan (Round Z)

- **Status:** In progress (plan and todos ready, 2026-12-24; updated after verified CEF 156 macOS ARM64 spike). `Z1` is done: web rules, signed leases and a local file store for lease counts and revocations. `Z2` is done: approval cards that hold only checked host fields, and the lockout after three denials. `Z13` is done: a lease is checked again right before each call it covers. `Z3a` is done: a runner for check programs in a restricted Node process. `Z3b` is done: `createChecks()` lets checks judge a call before it runs, and a check that can't decide asks a person. `Z14` is done: a call that a person approved is decided again right before it runs, and it uses up nothing of a lease's daily limit. `Z7a` is done: an Ed25519 signer for leases, which receipts will use too, and a half that can only check. `Z3c` is done: warnings on the approval card, and a check of the card against its source. `Z4a1` is done: a signed handoff request. `Z4a2` is done: a tool in an SDK run pauses with one, and the app's `checkHandoff` function says what happened. `Z4a3` is done: a harness session waits for one, a client gets `handoff/request`, and the CLI asks at the terminal. `Z4a4` is done: the app's `onHandoffEnd` function hears how each handoff ended. `Z4b1` is done: the contract for browser shells, a fake shell and a conformance suite, in a package that `Z4b5` publishes. `Z4b2` is done: the broker, which opens only listed sites and removes known secrets from snapshots. `Z4b3` is done: the broker fills in a password without showing it, only on its exact site, also in frames. `Z4b7` is done: at an obstacle the agent hands the page to a person, the profile is locked until they answer, and the broker checks a sign-in. `Z7c1` is done: the logged `tool_result` holds what the call did, when that is known. `Z7c2` is done: a comparison of a reply's claims with the session's log and its helpers' logs, which nothing calls yet. `Z7b1` is done: a signed receipt and its offline checks. `Z7b2` is done: the harness writes receipts for a session's turns, code calls and reruns into a store that the app gives. `Z4b4` is done: a shell can click, scroll and type ordinary text, and the fake shell and the suite cover it. No agent can use that before `Z4b8`. `Z4c1` is done: a password store on the system keychain. Listing its entries is `Z4c3`, and a store that asks for a fingerprint every time is `Z4c4`; the owner added both on 2026-12-28. Lease stores for the cloud are `Z9`, `Z10` and `Z11`. On 2026-12-26 the owner settled the main choices in `Z3`, `Z4` and `Z7`, which were then split into 18 todos, and added `Z13`. On 2026-12-27 the owner added `Z7c5` and `Z4b4`, and split the publishing of the browser package off as `Z4b5`. On 2026-12-28 the owner added `Z14`, a second decision after a blocking approval, and `Z4b6`, ready-made browser tools. On the same day `Z4b3` was split, and `Z4b7` took the handoff at an obstacle. `Z15`, added for a fault found while `Z14` was built, will end an aborted run whose gate never answers. `Z16`, added for a fault found while `Z7b2` was built, is done: every tool call of a session has its own id, so no write is skipped as a repeat of an earlier one. `Z17` and `Z18`, added for faults found while `Z16` was built, will send each provider call ids that it accepts, and split calls that a server sends without an index. `Z19`, which the owner asked for, is the next Z todo. After a crash, a timeout or another failure after the request was sent, or an abort, it will keep a write with an unknown outcome from going out twice. The split todos list the choices that are still open.
- **Date:** 2026-12-24
- **Research:** [Unified security boundary and handoffs](../research/security-boundary/unified-security-boundary-and-handoffs.md) · [Chromium desktop browser shells and CEF](../research/security-boundary/chromium-browser-shells-and-cef.md) · [Browser use research](../research/browser-use/browser-use.md)
- **ADRs:** [0063](../decisions/0063-buildanagent-shared-security-boundary-and-tier3-opt-in.md) · [0064](../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) · [0065](../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) · [0066](../decisions/0066-publish-browser-boundary-as-seventh-package.md)
- **Todos:** `Z1`, `Z2`, `Z13`, `Z14`, `Z15`, `Z16`, `Z17`, `Z18`, `Z19`, `Z3a`, `Z3b`, `Z3c`, `Z4a1`, `Z4a2`, `Z4a3`, `Z4a4`, `Z4b1`, `Z4b2`, `Z4b3`, `Z4b4`, `Z4b5`, `Z4b6`, `Z4b7`, `Z4b8`, `Z4b9`, `Z4c1`, `Z4c2`, `Z4c3`, `Z4c4`, `Z6`, `Z6b`, `Z5`, `Z7a`, `Z7b1`, `Z7b2`, `Z7c1`, `Z7c2`, `Z7c3`, `Z7c4`, `Z7c5`, `Z8`, `Z9`, `Z10`, `Z11`, `Z12`

## 1. Goal and non-goals

Upgrade `buildanagent` into the canonical shared zero-trust security boundary for desktop and browser agents (starting with Harmattan shopping and the upcoming Job Agent + Resume Builder application). Instead of duplicating host brokers or native C++ CEF shells per application, every consuming app imports one tested stack from `@buildanagent/agent-safety`, `@buildanagent/harness`, `@buildanagent/sdk`, `@buildanagent/browser-boundary`, and a reusable cross-platform C++ CEF 156 Hybrid Views host shell.

**In scope:**
- Extend `@buildanagent/harness` and `@buildanagent/agent-safety` with HTTP/browser policy rules, opt-in Tier 3 Bounded Capability Leases, hardened approval cards, restricted `check.ts` verifiers after Jaxon's, a live Say-Do comparison of replies with the log, Ed25519 7-hop receipts, and Offense Board / Taste Loop observers.
- Add `interactive_handoff_v1` to `@buildanagent/sdk` and introduce `@buildanagent/browser-boundary` behind a shell-agnostic `BrowserShellAdapter` supporting our primary **Thin C++ CEF 156 Hybrid Views shell** (`CEF_RUNTIME_STYLE_CHROME` store drawer + `CEF_RUNTIME_STYLE_ALLOY` chromeless app overlay), plus **Electron** compatibility and an optional **Real Chrome / Chromium Side Panel + Native Messaging** shell.
- Ship one reusable cross-platform C++ CEF 156 host shell (`Z6b`) covering macOS, Windows, and Linux so Harmattan and Job Agent share identical native glue and packaging.

**Non-goals:**
- Spoofing `User-Agent`, `Sec-CH-UA`, TLS/JA3/JA4, or browser fingerprints.
- Bypassing or automating CAPTCHAs, Cloudflare Turnstile, Akamai Bot Manager, or hCaptcha (a shell that recognises one names it, and `interactive_handoff_v1` or `openExternal` lets the user act directly; a plain 403 stops the agent).
- Maintaining a full custom Chromium C++ fork.

## 2. Decisions

### SB1. `buildanagent` is the canonical shared security core (Accepted, ADR 0063)

`buildanagent`, audited at `v0.1.0-alpha.51`, the release of 30 November 2026, already ships most of the required host boundary (`PermissionPipeline`, `SignedPendingRequest`, `signPlan()`, `sticky.ts`, `startEgressProxy()`, `scrubSecrets()`, `escalation.ts`, `guardedWrite()`). We estimate that share at ~75%; no document measures it, and the [research](../research/security-boundary/unified-security-boundary-and-handoffs.md#what-buildanagent-already-guarantees-today) lists the five controls that exist and the six gaps. Extending these packages in place avoids fragmenting security audits across Harmattan, the Job Agent app, and future agents.

### SB2. Tier 3 Bounded Capability Leases are off by default (Accepted, ADR 0063)

All external writes default to **Tier 4 Effect-Bound Approval**. Multi-step workflows use `buildanagent`'s existing `signPlan()` + `verifyPlanBeforeStep()` for single-click Saga approval. Autonomous writes in **Tier 3** execute only when the owner explicitly signs a revocable, time-bounded `SignedCapabilityLease` specifying host allowlists, spend/count caps, and mandatory `check.ts` verifiers. A lease is checked again right before each call it covers, because an earlier call of the same step can change the price; when it no longer covers the call, the remaining rules and the mode decide (owner, 2026-12-26, `Z13`).

### SB3. `@buildanagent/browser-boundary` is shell-agnostic with CEF 156 Hybrid Views as primary shell (Accepted, ADR 0064)

A live macOS ARM64 spike verified **CEF 156 (`Chromium 156.0.8078.149`)** loading Harmattan (`HTTP 200`) alongside live H&M, Zara, ASOS, Lyst, and Craigslist (`HTTP 200`, zero spoofing, zero Akamai `Access Denied`). To support genuine Chromium browsing across macOS, Windows, and Linux without duplicating native code, `@buildanagent/browser-boundary` isolates browser transport behind `BrowserShellAdapter` (including `setDrawerState`, host-pushed `onVerifiedOriginChanged`, blind CDP `Input.insertText`, and SHA-256-verified `blindUploadApprovedFile`) and a token-authenticated local IPC bridge:
1. **CEF 156 Hybrid Views TypeScript adapter (`Z6`) + reusable C++ host shell (`Z6b`) — Primary:** Single-window split-pane desktop app hosting one `CEF_RUNTIME_STYLE_CHROME` drawer (`CEF_CTT_NONE`, global `CefRequestContext`) plus one `CEF_RUNTIME_STYLE_ALLOY` chromeless Trusted App overlay (`AddOverlayView`, isolated in-memory `CefRequestContext`) using pre-built Spotify CEF binaries.
2. **Electron compatibility adapter (`Z6`):** Thin structural delegate wrapper (zero `electron` runtime dependency) for legacy spikes and offline tests, using `openExternal` where a named obstacle needs the person's own browser.
3. **Real Chrome / Chromium Side Panel + Native Messaging (`Z5`) — Optional / Secondary:** Zero-bundle shell inside the user's installed Chrome browser for users who prefer an extension over a standalone desktop window.

Since 2026-12-28, fills don't use `Input.insertText`. The shell sets the value of the field it checked ([ADR 0064](../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md)).

The owner settled these choices for the core on 2026-12-26:
- **Handoff.** It is a third signed kind of pause. The person says finished or cancelled, the broker verifies a login, and a payment stays unknown until the shop confirms it. Only an obstacle that the shell names hands over.
- **Passwords.** A new, small `SecretStore` binds each password to its exact site. `@napi-rs/keyring` is an optional peer dependency, and Linux needs Secret Service.
- **Sites.** The broker has its own list for both partitions, and the permission rules must allow the call as well.
- **Uploads.** A file must match the fingerprint on the approved card, and the broker uploads the private copy it checked.

On 2026-12-27 the owner settled the contract for shells:
- **Publishing.** The package goes to npm right away, not only after `Z6`, and in two pull requests: `Z4b1` adds it as private, and `Z4b5` publishes it ([ADR 0066](../decisions/0066-publish-browser-boundary-as-seventh-package.md)).
- **Obstacles.** A shell names each `login`, `oauth`, `mfa`, `captcha` and `payment` of a page, when it opens the page and with each snapshot.
- **Fills and uploads.** The broker sends the password itself with its expected site, and the private copy's path with its site. If the page's site has changed, the shell types nothing. It also refuses to type a password into a page that isn't https, or into a field that isn't a password field.
- **Snapshots.** A shell passes on page content unchanged and marks password fields. Our code removes the passwords.
- **Stopping.** Every call that can hang takes a `signal`. After a stopped fill or upload, nobody knows whether it reached the page.
- **Sign-in.** The shell returns cookie names, and the app says which name means signed in.
- **Profiles.** Every shell offers both, and an address change says which one it came from.
- **Clicks.** Clicking, scrolling and typing ordinary text have todos of their own: `Z4b4` for the shells, and `Z4b8` for the broker and a person's yes.

On 2026-12-28 the owner settled the broker:
- **Addresses.** `auth` opens `https` only, and `public` opens `http` too. After a page off the list, the agent goes on once a listed site is back.
- **Outside the app.** `openExternal()` opens a listed `https` site, and a listed address on the person's own computer over `http` too. Each step that a page asks for, such as a sign-in elsewhere, gets a short number, and `openStep()` opens its `https` address by that number. The step keeps the number while the page stays, and an old number opens nothing. `openStep()` looks at the page once more before it opens the address. A secret in the address stays hidden. An address with a user name or a password in it never opens.
- **Reports.** A shell reports every load, a reload included, before the call that caused it resolves or rejects.
- **Secrets.** The scrubber moves from the harness to agent-safety, and finds more spellings of a secret, also for the session log. The broker asks the app for the secrets before every snapshot, and shows nothing of a page it can't clean. It cleans the addresses from `navigate()` too. When the app can't give the secrets within 5 seconds, a limit it can change, `navigate()` still opens the page, and the agent learns only that it opened.
- **Closing.** Every running call ends with an error, and nothing reaches the agent afterwards.
- **A 403.** `navigate()` fails, and the agent may still read the page's text.
- **Errors.** Codes are lower case. When a shell fails, the agent reads a fixed sentence, and the app gets the original error. The error for a blocked page names its host, cleaned of known secrets, and says that the page chose the name.
- **Passwords.** The site of a password is `https`, the full host name and the port together, with no wildcard. A form in a frame gets a password only if the form's own site is the password's site, and the page and every frame around it are on the `auth` list. Waiting for the password store has a limit of 60 seconds, which an app can change, and after it nothing is typed. Two fills at once run one after the other, and a stopped one holds up nothing. Each look at the page and the typing have a limit of 30 seconds, which an app can change too. A password store must stop when it is told to. If a page changes the password as it is typed, the shell empties the field and reports an error. A stored password with a line break is refused, and a very short one is allowed with a warning in the docs. Known secrets are removed from the names of cookies too.
- **Handing over.** A profile is locked from the moment the agent hands its page over until the person answers, and again after a restart. The other profile stays open. Our code reports a cancel by itself. The agent may then open another page or hand over again. A sign-in is confirmed when the page no longer asks and the app's cookie is new. A secret in the address stays out of the signed request, and after a restart, the window doesn't show that address either (owner, 2026-12-31). An `http` page is never handed over. The shell reports whether a page was loaded anew, was brought back or only changed its address, and a page that comes back has its old restriction again. Each answer of the window has a limit of 30 seconds, which an app can change. A sign-in or a human check that ends on another site is `unknown`, unless the cookie proves the sign-in.
- **Tools.** Ready-made browser tools for the agent are a todo of their own, `Z4b6`.

### SB4. Deterministic semantic verification and fail-closed abstention (Accepted, ADR 0065)

Every proposed Tier 3–4 action can run `check.ts` verifiers in a restricted Node process (`--permission --allow-fs-read`, network and database modules switched off, 5s timeout) via a `PermissionHook`. The wall stops accidents and not hostile code, so an app runs only checks it trusts. The app lists the checks and supplies their evidence. `NO` or a broken check denies the call; `CANNOT_ASSESS` asks a person for an approval that names the check and the reason, even under a lease; `YES` lets the other rules decide (owner, 2026-12-26).

### SB5. Closed canonical approval cards and 3-denial flood lockout (Accepted, ADR 0065)

Approval cards reject Unicode bidi, control and invisible characters and any extra space, allow joiners only where a script or a listed emoji needs them, and hold only closed host-extracted fields (zero untrusted agent prose). In an app that names its lockout owners, three denials in a row by a person lock that tool in the session: `createApprovals()` refuses every answer to its requests (`APPROVAL_DENIAL_FLOOD`) until an owner unlocks it, and a further request can still appear. The owner decided the spaces, joiners, emoji and per-tool lockout on 2026-12-24, and the need for owners on 2026-12-26. The card also gets a signed list of warnings, at most 10; a missing warning or a wrong amount is refused (owner, 2026-12-26, `Z3c`).

### SB6. Live Say-Do gate, Ed25519 7-hop receipts, and adaptive Offense/Taste loops (Accepted, ADR 0065)

Plain code compares the claims in an assistant's reply with the outcomes in the session log (`D1`–`D4` and `D12`, with `finagent`'s meanings, an unknown result under `D2`, and a new code for a hidden policy block). The app supplies the claims, also one that names no action, such as "All done" (`D12`), which is no mismatch (owner, 2026-12-28). A reply that doesn't match gets a correction below it, or is held back when the app chooses that. The app can show a list of what really happened beside the reply. Receipts are Ed25519-signed (Web Crypto `crypto.subtle`), seven steps chained by SHA-256, hold the full text, and are kept apart from the log in a place the app gives. Approvals keep their HMAC keys (owner, 2026-12-26). A turn with an outside action or a refusal gets one receipt, and so does each call by the app's own code. Each names the session's receipt before it by its hash (owner, 2026-12-27, `Z7b1`). A session observer routes agent faults to an Offense Board (revoking Tier 3 leases / benching at `benchThreshold = 5`) and human denials to read-only `draft_approve` Taste Loop proposals.

## 3. Execution phases and todos (Round Z)

Run `node scripts/check-todos.mjs --plan security-and-browser-boundary` to print live state and file paths for Round Z.

### Phase 1: Core permission, lease, card hygiene, and semantic verifier upgrades

| ID | Summary | Depends on | Size |
| --- | --- | --- | --- |
| `Z1` | HTTP/browser `Rule` matching (`hosts`, `urlPatterns`, `methods`, `partition`) and owner-signed `signLease()` Tier 3 Bounded Capability Leases (off by default) | None | L |
| `Z2` | Approval card bidi/control hygiene, closed canonical host-only card descriptors, and 3-denial flood lockout in `createApprovals()` | None | M |
| `Z13` | Check a lease again right before each call it covers | `Z1`, `Z2` | M |
| `Z3a` | Runner for a check program in a restricted Node process, with a module guard and escape tests | `Z1` | M |
| `Z3b` | Checks in the permission pipeline: the app's list, one run for hook and lease, `CANNOT_ASSESS` asks for an approval | `Z1`, `Z2`, `Z3a`, `Z13` | M |
| `Z3c` | Signed warnings on the approval card, and a comparison of the card with its source | `Z2` | M |
| `Z14` | Decide a call again after an answer to `blockingApprovals()` | `Z13`, `Z3b` | M |
| `Z15` | End an aborted run whose gate never answers | `Z14` | S |
| `Z16` | Give every tool call of a session its own id | `Z7b2` | L |
| `Z17` | Send each provider call ids that it accepts | `Z16` | M |
| `Z18` | Split calls that a server sends without an index | `Z16` | S |
| `Z19` | Protect a write with an unknown outcome (crash, timeout or other failure after sending, abort) from going out twice; next in line | `Z16` | M |
| `Z9` | Lease store in a Cloudflare Durable Object | `Z1` | M |
| `Z10` | Lease store in a DynamoDB table | `Z1` | M |
| `Z11` | Lease store in Postgres | `Z1` | M |

### Phase 2: Shell-agnostic browser boundary (CEF 156 Hybrid primary, Chrome Side Panel optional)

| ID | Summary | Depends on | Size |
| --- | --- | --- | --- |
| `Z4a1` | Signed handoff request in agent-safety and the log's schema | `Z2` | M |
| `Z4a2` | Pause and resume a run for a handoff in the SDK | `Z4a1` | M |
| `Z4a3` | The handoff pause in the harness, the server and the CLI | `Z4a2` | M |
| `Z4a4` | A function of the app that hears how each handoff ended | `Z4a3` | M |
| `Z4b1` | `@buildanagent/browser-boundary`: the `BrowserShellAdapter` contract, a fake shell and the conformance suite | `Z1` | M |
| `Z4b2` | The broker with its list of sites, and the snapshot scrubber | `Z4b1` | M |
| `Z4b3` | `SecretStore`, password fills bound to the exact site, and forms inside frames | `Z4b2` | M |
| `Z4b4` | Clicking, scrolling and typing ordinary text in the contract, the fake shell and the suite | `Z4b1`, `Z4b2`, `Z4b7` | L |
| `Z4b5` | Publish `@buildanagent/browser-boundary` to npm as the seventh package | `Z4b1` | S |
| `Z4b6` | Ready-made browser tools for the agent, such as "open page" and "look at page" | `Z4b3`, `Z4b7`, `Z4b8`, `Z4b9` | M |
| `Z4b7` | The handoff at a named obstacle, its lock, and the login check | `Z4a4`, `Z4b2`, `Z4b3` | M |
| `Z4b8` | The broker's checks before a click, a scroll or a text, and a person's yes for a step or a site | `Z4b4` | L |
| `Z4b9` | Tell a tool whether a person's yes covers one call, the run or the session | None | M |
| `Z4c1` | Keychain store for site passwords (`@napi-rs/keyring`, optional) | `Z4b3` | S |
| `Z4c2` | Uploads that match the approved card, from a private copy | `Z2`, `Z4b2` | M |
| `Z4c3` | List the handles and sites in the keychain store, never the passwords | `Z4c1` | S |
| `Z4c4` | A keychain store that asks for a fingerprint every time, with native code of our own | `Z4c1` | L (split before it starts) |
| `Z6` | `CefHybridViewsAdapter` (`kind: "cef-hybrid-views"`), the TypeScript `BrowserShellAdapter` for the primary CEF 156 Hybrid Views shell (`storePaneRuntimeStyle: "chrome"`, `appPaneRuntimeStyle: "alloy" \| "chrome"`) over authenticated local IPC/CDP, plus the Electron compatibility adapter | `Z4b7`, `Z4b8`, `Z4c2` | M |
| `Z6b` | Reusable cross-platform C++ CEF 156 Hybrid Views host shell (`hybrid_shell.cc`, `CMakeLists.txt`, `main_mac.mm`, `main_win.cc`, `main_linux.cc`, Unix socket / named pipe IPC, fail-closed `OnBeforeResourceLoad`, CI & packaging) | `Z6` | L (split before it starts) |
| `Z5` | Optional / secondary Real Chrome / Chromium MV3 Side Panel + Native Messaging `BrowserShellAdapter` and reference extension bridge | `Z4b7`, `Z4b8`, `Z4c2` | M |

### Phase 3: Live Say-Do truthfulness and tamper-evident receipts

| ID | Summary | Depends on | Size |
| --- | --- | --- | --- |
| `Z7a` | Ed25519 signer and check-only half, for leases and receipts | `Z1` | M |
| `Z7b1` | Seven-step receipt format, builder and offline verifier | `Z7a` | M |
| `Z7b2` | Receipts for what a session did, in a store the app gives | `Z3b`, `Z7b1`, `Z7c1` | M |
| `Z7c1` | Optional outcome on the logged `tool_result` | `Z2` | S |
| `Z7c2` | Compare typed claims with the logs of a session and its helpers, as a pure function | `Z7c1` | L |
| `Z7c3` | Correction below a reply that doesn't match, with its event, log entry and CLI output | `Z7c2` | M |
| `Z7c4` | Setting that holds a reply, allows one rewrite, then shows a fixed notice | `Z7c3` | M |
| `Z7c5` | A way for a client that runs a tool to report its outcome | `Z7c1` | S |

### Phase 4: Adaptive Offense Board and read-only Taste Loop

| ID | Summary | Depends on | Size |
| --- | --- | --- | --- |
| `Z8` | Session observer wiring policy denials, Say-Do discrepancies, and AB10 attempts to Offense Board auto-revocation (`benchThreshold = 5`) and human denials to read-only `draft_approve` Taste Loop proposals | `Z1`, `Z3b`, `Z7c3` | M |
| `Z12` | Denial lockout for sandbox escalations, which `escalation()` answers outside `createApprovals()`'s lockout | `Z2` | S |

## 4. Dependency graph

```text
Z1 ────────────► Z3a, Z4b1, Z7a, Z9, Z10, Z11
Z2 ────────────► Z3c, Z4a1, Z7c1, Z12
Z1, Z2 ────────► Z13
Z1, Z2, Z3a, Z13 ► Z3b
Z13, Z3b ──────► Z14
Z14 ───────────► Z15
Z7b2 ──────────► Z16 ──► Z17, Z18, Z19
Z4a1 ──────────► Z4a2 ──► Z4a3 ──► Z4a4
Z4b1 ──────────► Z4b2, Z4b5
Z4b2 ──────────► Z4b3 ──► Z4c1 ──► Z4c3, Z4c4
Z4a4, Z4b3 ────► Z4b7 ──► Z4b4 ──► Z4b8
Z4b8, Z4b9 ────► Z4b6
Z2, Z4b2 ──────► Z4c2
Z4b8, Z4c2 ────► Z5, Z6
Z6 ────────────► Z6b
Z7a ───────────► Z7b1
Z7c1 ──────────► Z7c2 ──► Z7c3 ──► Z7c4
Z7c1 ──────────► Z7c5
Z3b, Z7b1, Z7c1 ► Z7b2
Z1, Z3b, Z7c3 ─► Z8
```

## 5. Verification standard

Every Round Z todo requires offline deterministic tests (zero real network calls, zero live provider keys), `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm check:deps`, `pnpm check:ids`, `pnpm typecheck`, `pnpm test`, and a changeset (`pnpm changeset`) when package public exports or runtime behavior change.
