# Unifying `buildanagent`, Jaxon, and Blind Browser Brokers into One Zero-Trust Security Boundary

Agents that read untrusted web pages, job descriptions, or marketplace listings operate as confused deputies whenever untrusted content enters the same token stream as user instructions. Prompt instructions cannot hold a security boundary under indirect prompt injection, so safety requires moving all credential access, policy evaluation, and side-effect authority into deterministic host code outside the model. Auditing `buildanagent` at `v0.1.0-alpha.51` (tagged 30 November 2026; the packages are at `0.1.0-alpha.53` as of December 2026, with the cited `src/` files unchanged) alongside Harmattan's blind Electron broker, `finagent`'s approval hygiene, and Jaxon's deterministic verification engine shows that `buildanagent` already implements roughly three-quarters of that host boundary, by our estimate. In this report, we trace the existing `buildanagent` primitives, isolate the six concrete gaps that block safe browser and desktop autonomy, and propose a shared six-tier capability model with four deterministic handoff modes.

Every claim below is logged in the [fact-check log](fact-check-security-boundary.md). Claims about `buildanagent` cite paths in this repository at tag `v0.1.0-alpha.51`. Claims about Jaxon, Harmattan and `finagent` cite the owner's local repositories at the commits the log records, because those repositories have no public address.

## What `buildanagent` already guarantees today

`buildanagent` already enforces five production-hardened runtime controls across `@buildanagent/agent-safety`, `@buildanagent/harness`, and `@buildanagent/sdk`. Because those modules already pass offline conformance suites, building a separate boundary repository would duplicate tested code and split maintenance. The table summarizes each existing control and the guarantee it enforces; each module path is relative to this repository.

| Security layer | Existing `buildanagent` module | Structural guarantee |
| --- | --- | --- |
| Deny-first permission pipeline | `packages/harness/src/permissions/pipeline.ts`, `types.ts` | Evaluates `hooks` (which can only `deny` or `ask`, never `allow`), `deny[]`, `read_only`, `ask[]`, mode, `allow[]`, and `hostCallback` in strict order; logs every decision with `policyVersion` and an `inputHash` from `canonicalInputHash()` ([RFC 8785](https://www.rfc-editor.org/rfc/rfc8785) canonical JSON), and fails closed if logging fails |
| Signed single-call and plan approvals | `packages/agent-safety/src/pending.ts`, `plan-approval.ts`, `packages/harness/src/session/approvals.ts` | Binds `callId`, `tool`, `inputHash`, `policyVersion`, and `appHash` under HMAC; refuses self-approval (`approver_is_requester`); supports quorum and multi-step Saga approvals (`signPlan()` and `verifyPlanBeforeStep()`) |
| Hardened sticky allowances | `packages/harness/src/session/sticky.ts` | Scopes reuse to `"run"` or `"session"`, invalidates on `policyVersion` drift, blocks inheritance across forks, honors per-tool `approvalReuse: "none"`, blocks shells and interpreters, and refuses sticky grants when inputs contain a known secret |
| Host credential egress proxy and scrubber | `packages/harness/src/credentials/egress-proxy.ts`, `scrub.ts` | Swaps per-route `sentinel_*` tokens on the host behind public-IP SSRF checks (`isPublicAddress`), and scrubs raw, URL-encoded, JSON-escaped, three-offset base64, and truncated secret prefixes |
| Typed escalation and crash-safe writes | `packages/harness/src/sandbox/escalation.ts`, `packages/agent-safety/src/index.ts`, `packages/agent-safety/src/cost/index.ts` | Blocks LLM classifiers from approving escalations (`by: "classifier:..."`), settles interrupted writes as `unknown` without blind retries (`guardedWrite()` and `EffectStore`), and enforces pre-call `costGuard()` and `egressGuard()` |

These primitives cover process sandboxes, cloud workers, and single-tool CLI agents well. However, desktop and browser agents that interact with live retail, banking, and job-application sites expose six gaps that the current packages leave open.

## Six concrete gaps block safe desktop and browser autonomy

Closing six specific gaps turns `buildanagent` into a complete zero-trust boundary for Harmattan, a job-search agent, and future browser-backed applications. Each gap maps directly to a structural failure mode observed in real browser workflows.

### 1. Permission rules lack HTTP/browser matching and bounded Tier 3 leases

`Rule` in `packages/harness/src/permissions/rules.ts` matches `tool`, filesystem `paths`, and shell `commandPrefix` words, while `sticky.ts` reuses exact `inputHash` or prefix grants for a run or session. Browser workflows need host, URL pattern, HTTP method, and session-partition matching so the broker can allow public catalog reads while gating authenticated mutations on the same domain. Furthermore, removing approval fatigue without weakening safety requires **Tier 3 Bounded Capability Leases** (`signLease()`): owner-signed, time-bounded, revocable envelopes carrying explicit spend caps (`maxUnitPriceUsd`), daily operation limits (`maxDailyOps`), allowed hosts, mandatory semantic checks (`requireCheckPass[]`), and explicit deny lists. **Tier 3 leases remain off by default**; all external writes default to Tier 4 Effect-Bound Approval unless the owner explicitly signs a bounded lease.

### 2. Policy rules check URLs and tools, not action semantics

Static host allowlists block exfiltration to unknown domains, yet they cannot stop an agent from violating a semantic rule on an allowed host. For example, an agent operating on an allowed retailer host could add a marked-up "sale" item priced above its 30-day low, or submit a tailored resume bullet containing an unverified metric. Jaxon solves this class of failure with deterministic `check.ts` verifiers in a restricted Node process (Node's [`--permission --allow-fs-read=<skillDir>`](https://nodejs.org/api/permissions.html#permission-model), `globalThis.fetch` disabled, a 5-second default timeout; `packages/core/src/skills/check-runner.ts` in the `jaxon` repository) that return a fail-closed tri-state verdict: `YES`, `NO`, or `CANNOT_ASSESS`. On Node 22 and 24 those settings stop neither `node:http` nor `node:sqlite`, so our runner must also switch those modules off, and the wall stops accidents rather than hostile code. Wiring a Jaxon verifier adapter as a `PermissionHook` lets `NO` hard-deny the call before dispatch while `CANNOT_ASSESS` asks a person for an approval that names the check and the reason. The SDK's `clarification_pause_v1` doesn't fit, because its answer becomes the tool's result and the call never runs. Running Jaxon's Zero-Distortion Fidelity check before rendering an approval card likewise ensures prices, units, and caveats stay verbatim.

### 3. The harness has no shell-agnostic browser boundary or Tier 5 live takeover pause

`@buildanagent/harness` provides sandbox backends for local processes, Docker, E2B, Cloudflare, and Vercel, but no local browser boundary package. Desktop agents require dual isolated browser partitions (public read-only versus authenticated), macOS Keychain or OS-vault credential storage behind a new store that binds each password to its site (`KeyStore` holds only approval signing keys), blind CDP [`Input.insertText`](https://chromedevtools.github.io/devtools-protocol/tot/Input/#method-insertText) fills (an experimental method as of December 2026) so plaintext passwords never enter the model or renderer, redacted accessibility snapshots built on the harness's text scrubber (`scrubSecrets()` itself accepts only session log entries), and a new **`interactive_handoff_v1`** pause kind for login, 2FA/OTP, passkeys, payment entry, and anti-bot challenges (Cloudflare Turnstile, Akamai, hCaptcha). As detailed in [chromium-browser-shells-and-cef.md](chromium-browser-shells-and-cef.md), this boundary must sit behind a shell-agnostic `BrowserShellAdapter` contract so Real Chrome Side Panel, CEF (`CEF_RUNTIME_STYLE_CHROME`), and Electron shells share one broker.

### 4. Approval cards lack bidi hygiene, closed descriptors, and flood lockouts

In `packages/agent-safety/src/pending.ts`, `SignedPendingRequest.reason` is unsigned and callers can accidentally render untrusted agent prose inside an approval prompt. Malicious web content can abuse hidden Unicode bidirectional overrides, control glyphs, or approval-nagging loops to trick a human into clicking approve. Hardening approval cards requires three deterministic guards. `finagent`'s effect-bound approval gateway proposal specifies all three, and Harmattan's ledger (`electron-spike/security/ledger.mjs`) implements the closed descriptor and the lockout, with its bidi check still a todo (`S7`). The guards: reject Unicode bidi and control characters across all card fields, construct signed approval descriptors exclusively from closed host-extracted fields (merchant, item, amount, URL, SHA-256 digest) with zero LLM prose, and enforce a **3-denial flood lockout** inside `createApprovals()` so an agent cannot nag past repeated denials.

### 5. Say-Do checking runs offline, and session logs lack Ed25519 7-hop receipts

`@buildanagent/evals` works only on finished runs: it reports pass rates with cost, exports trajectories and counts the paired trials that two runs grade differently (`discordance()`). It holds no Say-Do check, and an offline package cannot stop an agent from making a false claim ("I placed your order" or "I submitted the application") in live chat. A lightweight outbound **Say-Do Gate** (rules `D1`–`D4` and `D12` of `finagent`'s Say-Do ledger proposal, which Harmattan's ledger already runs with `D6`) compares outbound assistant claims with the `tool_result` records in the log. Those records aren't signed and hold no outcome field yet, and streamed text reaches the user before it can be checked, so a false claim gets a correction below it unless the app holds replies back. Pairing that gate with a `node:crypto` Ed25519 `ApprovalSigner` and an optional SHA-256 hash-chained 7-hop receipt wrapper (`goal -> policy -> evidence -> check -> approval -> effect -> reply`) gives every sensitive run a tamper-evident forensic trail modelled on Jaxon's seven-hop receipt chain. Jaxon names its hops differently (`goal`, `skills`, `counter_rules`, `raw_output`, `tamed_output`, `verdicts`, `human_decision`), so compatibility with its verifier is a design aim that this report has not tested.

### 6. Denials and discrepancies stay passive instead of updating trust

Today, `permission_decision` and `approval_resolved` entries sit passively in `SessionStore`. Subscribing a lightweight observer connects runtime events to two adaptive Jaxon mechanisms:

1. **Offense Board auto-revocation:** Repeated policy blocks, Say-Do ghost claims, or post-approval swap attempts record immutable offenses and automatically revoke Tier 3 standing leases (or bench a drifting model) once offenses hit `benchThreshold = 5`, Jaxon's default (`DEFAULT_BENCH_THRESHOLD` in `packages/core/src/offense/guardrails.ts`).
2. **Read-only Taste Loop:** When a human denies a handoff with a brief reason, the observer emits a `draft_approve` policy diff proposal against read-only policy or skill files. Agents hold zero write access to policy, verifier, or offense files; only the owner can commit a proposed rule.

## Six capability tiers balance safety and liveness

Separating actions into six explicit capability tiers keeps routine discovery fast while locking irreversible mutations behind deterministic gates. By our estimate, which no run has measured, roughly 90% of shopping and job-search work runs autonomously in Tiers 0–2 with zero external side effects.

| Tier | Name | Execution boundary | Agent autonomy |
| --- | --- | --- | --- |
| Tier 0 | Public read and search | Public partition or allowlisted host `fetch` | Autonomous |
| Tier 1 | Scoped authenticated read | Typed host connector on read-only allowlist | Autonomous inside lease |
| Tier 2 | Reversible local draft and prefill-to-edge | Local files or DOM prefill stopping before submit | Autonomous (zero external effect) |
| Tier 3 | Bounded standing lease | Owner-signed lease + `check.ts` `YES` + budget cap | Opt-in autonomous (off by default) |
| Tier 4 | Effect-bound approval | Closed canonical card + pre-dispatch digest/state recheck | 1-click human approval (default for writes) |
| Tier 5 | Live interactive takeover | Visible authenticated browser pane; agent paused blind | Human completes auth, CAPTCHA, or payment |

Four deterministic handoff modes move control cleanly across this boundary: **Effect-Bound Approval** (Tier 4), **Live Interactive Takeover** (`interactive_handoff_v1`, Tier 5), **Ambiguity Escalation** (`CANNOT_ASSESS` -> an approval that names the check), and **Circuit-Breaker / Say-Do Freeze** (halting immediately on `HTTP 403`/`429`, `unknown` crash writes, ghost claims, or Offense Board benching).

## Recommendation

Upgrade `buildanagent` directly as the canonical shared security core rather than maintaining per-app security forks. Extend `@buildanagent/agent-safety`, `@buildanagent/harness`, and `@buildanagent/sdk`, add a shell-agnostic `@buildanagent/browser-boundary` package, keep Tier 3 standing leases off by default, and deliver the work in four incremental phases tracked in [security-and-browser-boundary.md](../../plans/security-and-browser-boundary.md).
