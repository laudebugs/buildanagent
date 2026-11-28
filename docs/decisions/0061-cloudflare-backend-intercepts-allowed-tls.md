# 0061. On the Cloudflare backend, our own Worker terminates TLS for each allowed host behind a host check

- **Status:** Accepted (owner, 2026-11-28); makes the Cloudflare backend an exception to [0020](0020-default-sandbox-backend.md)'s no-interception rule and settles what [0060](0060-sandboxes-hold-no-credentials-by-default.md) left open
- **Date:** 2026-11-28
- **Plan:** [build-harness.md, HD15](../plans/build-harness.md#hd15-the-credential-proxy-injects-on-reverse-proxy-routes-not-by-intercepting-tls), as extended by ADR 0060; the backend is todo [N46b](../todos/ongoing/N46b-cloudflare-sandbox-backend.md)

## Context

[ADR 0020](0020-default-sandbox-backend.md) and HD15 rule out TLS interception. [ADR 0060](0060-sandboxes-hold-no-credentials-by-default.md) keeps that rule for `srt` and Docker, lets E2B and Vercel use their providers' interception for an opt-in credential route, and leaves Cloudflare to todo [N50](../todos/done/N50-cloudflare-sandbox-egress.md). N50's live run on `@cloudflare/sandbox` 1.0.3 answered the question on 2026-11-28 ([findings note](../research/deployment/cloudflare-sandbox-egress.md#five-results-answer-n50s-five-cases)). With internet off, no HTTPS leaves a container unless a Worker handler terminates its TLS, so the default needs a ruling as well as the opt-in.

On Cloudflare, the party that decrypts is our own `WorkerEntrypoint` handler, which runs in our account beside the container ([Handle outbound traffic](https://developers.cloudflare.com/containers/configuration/outbound-traffic/)). It is not a provider's proxy. The run measured three options:

1. **Intercept TLS per allowed host.** Every client works once it trusts a per-container CA: curl and Git through the system bundle, and Node and npm with `NODE_EXTRA_CA_CERTS` as well.
2. **Route each client over plain HTTP to the Worker.** No CA is needed, but only a client configured to use a route reaches its host. Code that opens an `https://` URL itself fails.
3. **Allow no HTTPS on Cloudflare.** Nothing that needs a registry or a Git host works.

In the coordinating session on 2026-11-28, options 1 and 2 and their trade-offs were set out to the owner before the ruling; option 3 was not: the Worker sees allowed traffic in plaintext, the host check is the whole safety, every sandbox needs a trust step that fails closed, and the choice reverses ADR 0020's rule for Cloudflare.

## Decision

**On the Cloudflare backend only, our Worker terminates TLS for each allowed host (option 1), under four rules.**

**What the owner decided.** The owner accepted option 1 on 2026-11-28 with the words "let's do 1". The owner declined option 2 on 2026-11-28, a checked plain-HTTP route in our Worker. The harness would configure each client (npm's `registry`, Git's `insteadOf`, a variable or file for other tools), and the route needs no CA and matches HD15's local routes. It breaks any code that opens an `https://` URL, and a coding agent's arbitrary build steps do. Moving to it later needs a new owner ruling and a record that supersedes this one. The owner did not choose option 3 either.

**What we derived.** The four rules below implement option 1. The `*` threshold, the weighting and the host list in the handler were set after the ruling, from N50's measurements, and they are not the owner's wording.

- **Rule 1, per-host targets behind a host check.** N46b compiles the policy's hosts to per-host `interceptOutboundHttps()` targets, each served by our own handler.
  - **The test.** The backend counts the policy's hostnames as HTTPS-only hostnames plus two for each hostname that needs both protocols. When that count exceeds 64, the policy compiles to `interceptOutboundHttps("*")` and `interceptAllOutboundHttp()` instead, and the handler then carries the host list.
  - **What is measured.** A container holds 64 HTTPS hostname targets, and HTTP and HTTPS targets share that budget.
  - **What is inferred.** The weight of two comes from the API page's entry counts: a hostname on both protocols uses four of the 128 entries, and an HTTPS-only one uses two. N46b's live run must measure it.
  - **Example.** A policy with 50 HTTPS-only and 20 both-protocol hostnames counts 90 and uses 180 entries, so it compiles to `*`, though neither group alone passes a separate test.
  - **The host check.** The handler forwards only when the request's protocol and `new URL(request.url).hostname` match the policy, refuses IP literals and internal names, and never follows redirects. The check is the whole safety, because the sandbox controls the `Host` header, so the TLS server name that selects a handler is not the host the sandbox asks for.
- **Rule 2, a trusted CA, failing closed.** At every start and resume, the backend runs the migration page's trust step so the container trusts that container's CA. If the step exits non-zero, the backend destroys the container and fails provisioning. Every `exec()` carries `NODE_EXTRA_CA_CERTS`, because an `exec()` inherits only `PATH`.
- **Rule 3, no credential by default.** With no credential route, the handlers forward requests unchanged, so the default still puts no credential anywhere, as ADR 0060 requires.
- **Rule 4, a checked credential route.** A credential route stays ADR 0060's narrow opt-in, and that record's limits apply unchanged. The route's host gets its own handler, registered before any broad rule. That handler also checks the method and the path the route names, adds a credential read from a Worker secret, and fetches with `redirect: "manual"`.

The six steps that compile `EgressPolicy` to these rules are in the [findings note](../research/deployment/cloudflare-sandbox-egress.md#n46b-should-compile-egresspolicy-to-per-host-https-intercepts-with-checking-handlers). Authenticated actions stay host-side tools by default.

**Nothing else changes.** `srt`, Docker, E2B and Vercel keep the rules of ADR 0020 and ADR 0060. Our own proxy and the local backends still never intercept TLS.

## Consequences

- **Every Cloudflare sandbox carries a per-container CA, and the cost differs by client.** curl, Git and other clients that read the system bundle need only the trust step, which took 17 to 396 ms in the run. Node and npm also need `NODE_EXTRA_CA_CERTS` in each process, Python's `requests` needs `REQUESTS_CA_BUNDLE` (untested), and a runtime with its own store, such as Java's, needs an import that nobody has measured. The CA changes with each container, so the step reruns at every start and resume.
- **Our Worker, and the Cloudflare runtime that runs it, sees every allowed request in plaintext, credential or not.**
- **The handler's host check is the boundary.** A handler that forwards on the `Host` header is a server-side request forgery. N46b's tests must send a wrong `Host` header to an allowed name and expect a refusal, and must cover IP literals and internal names, because the run did not test what a Worker's own `fetch()` to a metadata address returns.
- **A host that echoes request headers hands the credential back into the sandbox**, as ADR 0060 warns. The run saw it happen on Cloudflare.
- **The hostname limit shapes the compile.** Past a weighted count of 64 (HTTPS-only hostnames plus two for each both-protocol hostname), the policy compiles to `*`, which is safe only because the handler checks the host. The run did not measure the weight.
- **ADR 0020 and ADR 0060 stay as written.** Each gets a status-line note, as earlier amendments did: 0020's says this record adds a Cloudflare exception to its no-interception rule, and 0060's says this record settles the Cloudflare question it left open. HD15 gains a revision line that its "no TLS interception" covers our own proxy and the local backends, and that on Cloudflare the interception happens inside our own Worker.
- **N46b is no longer on hold.** It builds the six steps, the host check, the fail-closed trust step and the per-client CA variables, and its opt-in live run on the owner's account checks them end to end.
- **The harness README's Cloudflare section** must state the default, the opt-in, the trust step's per-client cost and the five costs ADR 0060 lists, as it does for E2B and Vercel. N46b writes it.
