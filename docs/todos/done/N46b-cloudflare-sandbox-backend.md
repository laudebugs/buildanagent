# N46b: Cloudflare Sandbox backend and per-host outbound interception egress

> **Ready (owner, 2026-11-28): build option 1 of the N50 findings, as recorded in [ADR 0061](../../decisions/0061-cloudflare-backend-intercepts-allowed-tls.md).** Our Worker terminates TLS for each allowed host behind a host check, and every sandbox runs a trust step that fails closed. Build `EgressPolicy` to the six compile steps in the [N50 findings](../../research/deployment/cloudflare-sandbox-egress.md#n46b-should-compile-egresspolicy-to-per-host-https-intercepts-with-checking-handlers): per-host HTTPS intercepts (`*` when HTTPS-only hostnames plus two for each both-protocol hostname exceed 64; the weight of two is an inference the live run must measure), a handler that checks the host, the fail-closed trust step, and `NODE_EXTRA_CA_CERTS` on every `exec()`. `@cloudflare/sandbox` 1.0 removed `allowedHosts` and `outboundByHost`, and [N50](../done/N50-cloudflare-sandbox-egress.md) tested the replacement on a real sandbox. The owner declined the checked plain-HTTP route; a move to it needs a new owner ruling and a record that supersedes ADR 0061. *History:* plan review 2 (2026-11-19) held this todo for the owner's ruling; [ADR 0060](../../decisions/0060-sandboxes-hold-no-credentials-by-default.md) narrowed it on 2026-11-25 and N50 widened it on 2026-11-28 to the default as well as the opt-in.

| Field | Value |
| --- | --- |
| ID | `N46b` |
| Status | `done` |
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
- [x] Add an opt-in live run that uses the owner's account and is never part of CI (ran on 2026-11-28)
- [x] Pin every new dependency exactly, at least a week old

## Acceptance criteria

- [x] N45 passes offline for every new implementation
- [x] The opt-in live run is documented and passes once on the owner's account (run `ad42c6`, 2026-11-28)

## Tests

N45 offline; live mode opt-in.

## Docs to update

Harness plan §4 stage 8 table; README of the new adapter.

## Risks and open questions

Cloudflare Sandbox can be driven only from Workers; its cold start is unmeasured until N49.

History: the owner accepted interception on 2026-11-28 ([ADR 0061](../../decisions/0061-cloudflare-backend-intercepts-allowed-tls.md)), which lifted the hold; plan review 2 (2026-11-19) retargeted this todo from the removed `allowedHosts` and `outboundByHost` to the Durable Object Container API and added N50 to **Depends on** (owner: "Research it first").

## Outcome

Built and tested offline on 2026-11-28, then run live on the owner's account the same day. Every case ran, and the second run passed every one.

- **Built.** `cloudflareSandbox()`, `compileCloudflareEgress()` and `cloudflareEgressFetch()` in `@buildanagent/harness/sandbox/cloudflare`, following ADR 0061: per-host intercepts, or `*` past 64 hostname targets, registered before `start()` with credential routes first; a handler that checks the protocol and the URL host and refuses addresses, internal names, other ports and redirects; a fail-closed trust step; and the CA variables on every `exec()`. The harness README's Cloudflare section and the plan's §3.1, §3.4 and stage 8 table are updated.
- **Tested offline.** The portability suite's sandbox and egress seams pass against an in-process fake of the container, with only the process-tree case skipped. The tests cover the mixed policy (50 HTTPS-only and 20 both-protocol hosts compile to `*`), wrong `Host` headers on an allowed name per host and under `*`, the credential route and its redaction, and the trust step's failure. A type-fit file checks the backend's shapes against `@cloudflare/workers-types` 5.20261116.1 and `@cloudflare/sandbox` 1.0.3, and a test bundles the live run's Worker.
- **Run live twice, on 2026-11-28** (`HARNESS_CLOUDFLARE_SANDBOX_LIVE=1 pnpm --filter @buildanagent/harness live:cloudflare-sandbox`, Wrangler 4.160.1). The records and the deploy and teardown logs are in [`packages/harness/test/cloudflare/sandbox-live/results/`](../../../packages/harness/test/cloudflare/sandbox-live/results/). Each run waited until a Durable Object reported the run's own id before it recorded anything (353 ms and 538 ms). Run `8f97ff` failed one sandbox conformance case, because the container gives every command a `HOME` as well as a `PATH`; the backend's docs and the fake now say so, and run `ad42c6` passed every case:
  - **Egress** (`registry.npmjs.org` and `github.com` allowed): curl got 200, Node `fetch` 200, `npm view is-number version` printed `7.0.0` and `git ls-remote` returned `HEAD`. A wrong `Host` header (`example.com` or `169.254.169.254`) on an allowed name got our handler's 403 with `X-Buildanagent-Egress: refused`. A denied host and the metadata name timed out resolving, the IP literal `1.1.1.1` was reset, `169.254.169.254` timed out connecting and `127.0.0.1:443` was refused.
  - **Mixed policy** (50 HTTPS-only and 20 both-protocol names, so `*`): the allowed host got 200, and a denied host, a wrong `Host` and HTTP to the metadata address each got the handler's 403.
  - **Credential route:** a GET reached the echo route with the canary added outside the container (`tokenOk: true`), and the echoed `authorization` header came back redacted. A POST got the handler's 403, the canary was not in the container's environment, and no command's output held it.
  - **Both-protocol weight:** 32 names fit with an HTTPS and an HTTP target each, and after 50 HTTPS-only names, 7 more fit; the next registration threw `You can't configure more than 128 egress interceptors`. Both counts were the same whether the intercepts were registered before `start()`, as the backend does, or after it, as N50 did. The last name that registered answered on both protocols. So a both-protocol name weighs 2 against 64, as ADR 0061 infers. The refused name was reset when the intercepts came before `start()` and did not resolve when they came after it; it failed closed either way.
  - **Conformance:** all 19 sandbox cases ran and passed except two skips: the process-tree case, as offline, and the symlink case, because the live Worker passes no symlink helper. All 11 egress cases passed.
- **Intercepts and restarts.** `destroy()` clears a container's intercepts: after a sandbox was disposed, the same container object started again with no CA, no name resolved, and the trust step timed out. A Durable Object restart (`ctx.abort()`) keeps them: an intercept registered before the restart, on a container that never started, still served `registry.npmjs.org` once the restarted object started it. Neither result contradicts ADR 0061 or N50's note, but the second broke the backend's guard, which kept its claim on a container in memory; the code review's fix is below.
- **Code review (PR #467, high round, 8 findings, all fixed).** The backend now takes the Durable Object's `storage` and writes the policy's claim there before it registers any intercept, so a restarted object refuses another policy, and a failed registration destroys the container. A credential route's handler now checks the path too, as ADR 0061's rule 4 asks: the sandbox asks for `https://<host>/<route>/<path>`, the handler sends `https://<host>/<path>` with the credential, and any other path gets none. The fake now clears intercepts when a started container is destroyed, keeps them over a restart, and fails unmatched requests the way the live run saw. Neither fix needed another live run: both rest on the measurements above.
- **Code review (medium round, 7 findings, all fixed).** The stored claim is now a versioned SHA-256 digest of what the policy reaches, so it stays small, ignores the order of `allow` and doesn't depend on the backend's internal shapes. A policy with no host stores no claim, an egress handler that throws destroys the container, and the fake lists every behaviour it plays without a measurement.
- **Local tests.** `pnpm check`, `pnpm typecheck` and the Cloudflare, Vercel and E2B backend tests pass. The whole harness suite fails a few tests on the owner's Mac that this todo doesn't touch: five see macOS's `__CF_USER_TEXT_ENCODING` variable in a child process, a skills symlink-trust case and a WebSocket fake-clock case fail alone too, and the rest pass when run alone. CI on Linux is the check for those.
- **Wrangler flags.** Wrangler 4.160.1 has every flag the runner uses: `containers list --json`, `containers images list --json` (an array of `{ name, tags }`), `containers delete <ID>`, `containers images delete <image:tag> -y`, `deployments list --name` and `delete --force`. The `durable_object` scheduling policy takes no `max_instances` ([Scheduling policy](https://developers.cloudflare.com/containers/configuration/scheduling-policy/)). The runner therefore runs the cases one at a time, and each case destroys its `lite` container.
- **Environment.** Wrangler ran with an allowlisted environment (`PATH`, `LANG`, `TMPDIR`, `CLOUDFLARE_ACCOUNT_ID`, `HOME`, `DOCKER_CONFIG`, `WRANGLER_SEND_METRICS=false`). `DOCKER_CONFIG` pointed at a temporary copy that held only the Docker context and the buildx plugin, with no registry login. The run's key and the canary were random values made for each run, set as Worker secrets on standard input and redacted from every record. **`HOME` exception:** the run used the owner's own Wrangler OAuth login, not a scoped API token, by the owner's approval of 2026-11-28: "46b can use my wrangler login". That login lives under the real `HOME`, so Wrangler got the real `HOME`. This is the same exception to AGENTS.md's temp-`HOME` rule that N50 recorded. `live.ts` accepts the login only when no `CLOUDFLARE_API_TOKEN` is set, and it still refuses to run in CI.
- **Resources, created and deleted.** Each run first checked that its name was free (`deployments list --name` returned code 10007, and the container and image listings held nothing of the name). It then created only the Worker `n46b-sandbox-live-<run>` on workers.dev, with no route, custom domain or zone binding, the Durable Object class `N46bSandboxLive_<run>` (class names take no hyphens), the container application `n46b-sandbox-live-<run>` and the image `n46b-sandbox-live-<run>-n46bsandboxlive_<run>-sandbox`. The runs were `8f97ff` and `ad42c6`. Teardown deleted the Worker, the container application and the image. Afterwards `deployments list --name` returned `This Worker does not exist on your account. [code: 10007]`, both listings held no entry of the name (and no other entry), and the workers.dev address returned 404.
- **Code review (low round, 1 finding, fixed).** A doc comment said a policy that differs only in `deny` is safe because its read-back compares `deny` with the request. The read-back builds `deny` from the request, so it only echoes it; `deny` creates no intercepts and has no effect on what the container reaches. The comment now says so.
- **Writing review** ran once on the pull request's copy after the code review rounds; its scores are in the pull request description.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing` and reviewed with `/anthropic-skills:writing-review`, with the fixes applied and changed claims re-checked
- [x] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step (see the Outcome's local-test note)
- [x] This file moved `ongoing/` → `done/` (Status `done`), and the plan's todo table updated
