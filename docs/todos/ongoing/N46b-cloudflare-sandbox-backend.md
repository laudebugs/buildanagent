# N46b: Cloudflare Sandbox backend and per-host outbound interception egress

> **Ready (owner, 2026-11-28): build option 1 of the N50 findings, as recorded in [ADR 0061](../../decisions/0061-cloudflare-backend-intercepts-allowed-tls.md).** Our Worker terminates TLS for each allowed host behind a host check, and every sandbox runs a trust step that fails closed. Build `EgressPolicy` to the six compile steps in the [N50 findings](../../research/deployment/cloudflare-sandbox-egress.md#n46b-should-compile-egresspolicy-to-per-host-https-intercepts-with-checking-handlers): per-host HTTPS intercepts (`*` when HTTPS-only hostnames plus two for each both-protocol hostname exceed 64; the weight of two is an inference the live run must measure), a handler that checks the host, the fail-closed trust step, and `NODE_EXTRA_CA_CERTS` on every `exec()`. `@cloudflare/sandbox` 1.0 removed `allowedHosts` and `outboundByHost`, and [N50](../done/N50-cloudflare-sandbox-egress.md) tested the replacement on a real sandbox. The owner declined the checked plain-HTTP route; a move to it needs a new owner ruling and a record that supersedes ADR 0061. *History:* plan review 2 (2026-11-19) held this todo for the owner's ruling; [ADR 0060](../../decisions/0060-sandboxes-hold-no-credentials-by-default.md) narrowed it on 2026-11-25 and N50 widened it on 2026-11-28 to the default as well as the opt-in.

| Field | Value |
| --- | --- |
| ID | `N46b` |
| Status | `ongoing` |
| Plan | [Build coding agent §5](../../plans/build-coding-agent.md#51-portability-todos-extend-round-n-with-a-stage-8) |
| Round / milestone | Round N (build harness, stage 8: portability), M6 |
| Depends on | [N45](../done/N45-portability-conformance-suite.md), [N50](../done/N50-cloudflare-sandbox-egress.md) |
| Size | M |

## Goal

Implement the Cloudflare side of the portable seams and pass the N45 conformance suite, so our harness runs on Cloudflare as ADR 0033 requires.

## Context

- [Portable agents report, sandboxes](../../research/deployment/portable-agents.md#four-hosted-sandboxes-meet-our-three-hard-rules-and-e2b-should-come-first): Cloudflare Sandbox's egress model.
- [ADR 0033](../../decisions/0033-three-deployment-targets.md): the target table.
- [N50](../done/N50-cloudflare-sandbox-egress.md): the measured egress behaviour of Sandbox SDK 1.0 and the owner's decision on interception ([ADR 0061](../../decisions/0061-cloudflare-backend-intercepts-allowed-tls.md)).
- [Cloudflare Containers, outbound traffic](https://developers.cloudflare.com/containers/configuration/outbound-traffic/) and [Sandbox SDK 0.x migration, outbound rules](https://developers.cloudflare.com/sandbox/sdk/migrate/outbound-traffic/): the 1.0 API, as of November 2026.

## Scope

**In scope**

- A `SandboxClient` on `@cloudflare/sandbox` 1.0.3 and the Durable Object Container API
- `EgressPolicy` compiled to internet off plus exactly the policy's hosts, with no credential route unless the caller adds one ([ADR 0060](../../decisions/0060-sandboxes-hold-no-credentials-by-default.md)), following [ADR 0061](../../decisions/0061-cloudflare-backend-intercepts-allowed-tls.md):
  - Per-host `interceptOutboundHttps()` handlers, and `interceptOutboundHttp()` only where the policy allows plain HTTP. Each handler checks protocol and host, refuses IP literals and internal names, and never follows redirects.
  - `*` (with `interceptAllOutboundHttp()` for HTTP) and the host list in the handler when HTTPS-only hostnames plus two for each both-protocol hostname exceed 64. HTTP and HTTPS targets share one budget.
  - The weight of two is an inference from the API page's entry counts (an HTTPS-only name uses two of 128 entries, a both-protocol name four), and the live run must measure it.
- The per-container CA trust step at every start and resume, failing provisioning (and destroying the container) if it fails, and the CA variables (`NODE_EXTRA_CA_CERTS`) on every `exec()`
- For an opt-in credential route, a handler on its own host, registered first, that also checks method and path and adds the credential from a Worker secret
- A mixed-policy test: 50 HTTPS-only and 20 both-protocol hostnames weigh 90 and use 180 entries, so the backend must compile to `*`, not to 70 per-host targets
- Tests that send a wrong `Host` header to an allowed name and expect a refusal
- N45's egress cases (non-allowlisted host, loopback, metadata addresses) on this backend

**Out of scope**

- The coding agent's deployment (W4, W9, W10)

## Tasks

- [x] Implement each item behind the existing interfaces
- [x] Run N45 against an emulator or recorded HTTP exchanges offline (an in-process fake of the container that plays N50's measured egress)
- [x] Add an opt-in live run that uses the owner's account and is never part of CI (written, not yet run)
- [x] Pin every new dependency exactly, at least a week old

## Acceptance criteria

- [x] N45 passes offline for every new implementation
- [ ] The opt-in live run is documented and passes once on the owner's account (documented; waits for the owner's go-ahead)

## Tests

N45 offline; live mode opt-in.

## Docs to update

Harness plan §4 stage 8 table; README of the new adapter.

## Risks and open questions

Cloudflare Sandbox can be driven only from Workers; its cold start is unmeasured until N49.

History: the owner accepted interception on 2026-11-28 ([ADR 0061](../../decisions/0061-cloudflare-backend-intercepts-allowed-tls.md)), which lifted the hold; plan review 2 (2026-11-19) retargeted this todo from the removed `allowedHosts` and `outboundByHost` to the Durable Object Container API and added N50 to **Depends on** (owner: "Research it first").

## Outcome so far

Built and tested offline on 2026-11-28; this todo stays in `ongoing/` until the live run passes.

- **Built.** `cloudflareSandbox()`, `compileCloudflareEgress()` and `cloudflareEgressFetch()` in `@buildanagent/harness/sandbox/cloudflare`, following ADR 0061: per-host intercepts, or `*` past 64 hostname targets, registered before `start()` with credential routes first; a handler that checks the protocol and the URL host and refuses addresses, internal names, other ports and redirects; a fail-closed trust step; and the CA variables on every `exec()`. The harness README's Cloudflare section and the plan's §3.1, §3.4 and stage 8 table are updated.
- **Tested offline.** The portability suite's sandbox and egress seams pass against an in-process fake of the container, with only the process-tree case skipped. The tests cover the mixed policy (50 HTTPS-only and 20 both-protocol hosts compile to `*`), wrong `Host` headers on an allowed name per host and under `*`, the credential route and its redaction, and the trust step's failure. A type-fit file checks the backend's shapes against `@cloudflare/workers-types` 5.20261116.1 and `@cloudflare/sandbox` 1.0.3, and a test bundles the live run's Worker.
- **Left for the live run** (`HARNESS_CLOUDFLARE_SANDBOX_LIVE=1 pnpm --filter @buildanagent/harness live:cloudflare-sandbox`, never in CI):
  - Measure the both-protocol weight ADR 0061 infers: how many names fit with both an HTTPS and an HTTP target, alone and after 50 HTTPS-only names.
  - Check whether intercepts registered on a container object survive `destroy()` and a Durable Object restart. The backend assumes they do and refuses another policy on the same container object; if they don't, that guard can be relaxed.
  - Run the egress, mixed-policy and credential-route cases and both conformance suites on a real container, each in its own Durable Object.
  - Check that the Wrangler flags the runner uses, such as `containers list --json`, exist in the pinned Wrangler.
- **Writing and code review** follow once the live run is in, before the pull request merges.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing` and reviewed with `/anthropic-skills:writing-review`, with the fixes applied and changed claims re-checked
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`), and the plan's todo table updated
